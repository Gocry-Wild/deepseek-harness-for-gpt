import { describe, expect, it } from 'vitest'
import { BlockAssembler, CallId, createMessage, createUserMessage, ReasoningEffortId } from '@deepseek-ai/dsh-llm'
import type { Message, StreamChunk } from '@deepseek-ai/dsh-llm'
import { serializeResponsesRequest } from '../src/serialize.ts'
import {
  MAX_EMPTY_REASONING_ITEMS, MAX_EMPTY_STREAM_EVENTS, translateResponses, translateResponsesPayload,
} from '../src/responses-translate.ts'
import type { ResponsesWireResponse } from '../src/types.ts'

async function* events(...items: Array<{ type?: unknown } & Record<string, unknown>>): AsyncGenerator<{ event: string; data: string }> {
  for (const item of items) yield { event: String(item.type), data: JSON.stringify(item) }
}

async function collect(stream: AsyncIterable<StreamChunk>): Promise<StreamChunk[]> {
  const chunks: StreamChunk[] = []
  for await (const chunk of stream) chunks.push(chunk)
  return chunks
}

function history(): Message[] {
  return [createUserMessage({
    content: [{ type: 'text', text: 'check the weather' }],
    source: { kind: 'plugin', plugin: 'test' },
  })]
}

describe('Responses serialization', () => {
  it('uses flat function tools and function_call_output items', () => {
    const wire = serializeResponsesRequest({
      provider: 'relay-gpt', model: 'gpt-5.6-luna', messages: [
        createMessage({
          role: 'assistant',
          content: [{ type: 'tool-call', id: CallId('call-1'), name: 'weather', arguments: '{"city":"Paris"}' }],
          source: { kind: 'plugin', plugin: 'test' },
        }),
        createUserMessage({
          content: [{ type: 'tool-result', toolCallId: CallId('call-1'), content: [{ type: 'text', text: 'sunny' }] }],
          source: { kind: 'plugin', plugin: 'test' },
        }),
      ],
      tools: [{ name: 'weather', description: 'Get weather', parameters: { type: 'object', properties: {} } }],
    }, { nativeWebSearch: false })
    expect(wire.input).toEqual([
      { type: 'function_call', call_id: 'call-1', name: 'weather', arguments: '{"city":"Paris"}' },
      { type: 'function_call_output', call_id: 'call-1', output: 'sunny' },
    ])
    expect(wire.tools).toEqual([{ type: 'function', name: 'weather', description: 'Get weather', parameters: { type: 'object', properties: {} }, strict: false }])
    expect(wire.max_output_tokens).toBeUndefined()
    expect(wire.tool_choice).toBe('auto')
    expect(wire.parallel_tool_calls).toBe(false)
  })

  it('keeps unconstrained JSON tool properties unconstrained', () => {
    const wire = serializeResponsesRequest({
      provider: 'relay-gpt', model: 'gpt-5.6-luna', messages: history(),
      tools: [{
        name: 'inspect',
        description: 'Inspect a provider.',
        parameters: {
          type: 'object',
          properties: {
            input: { description: 'Optional JSON query input.' },
          },
        },
      }],
    })

    expect(wire.tools).toEqual([{
      type: 'function',
      name: 'inspect',
      description: 'Inspect a provider.',
      parameters: {
        type: 'object',
        properties: {
          input: { description: 'Optional JSON query input.' },
        },
      },
      strict: false,
    }])
  })

  it('flattens a discriminated object union without hiding later branches', () => {
    const wire = serializeResponsesRequest({
      provider: 'relay-gpt', model: 'gpt-5.6-luna', messages: history(),
      tools: [{
        name: 'define',
        description: 'Define a plugin.',
        parameters: {
          type: 'object',
          properties: {
            plugin: {
              oneOf: [
                {
                  type: 'object',
                  additionalProperties: false,
                  properties: {
                    kind: { type: 'string', const: 'new' },
                    idPrefix: { type: 'string' },
                  },
                  required: ['kind', 'idPrefix'],
                },
                {
                  type: 'object',
                  additionalProperties: false,
                  properties: {
                    kind: { type: 'string', const: 'existing' },
                    pluginId: { type: 'string' },
                  },
                  required: ['kind', 'pluginId'],
                },
              ],
            },
          },
          required: ['plugin'],
        },
      }],
    })

    expect(wire.tools?.[0]).toMatchObject({
      strict: false,
      parameters: {
        properties: {
          plugin: {
            type: 'object',
            additionalProperties: false,
            properties: {
              kind: { type: 'string', enum: ['new', 'existing'] },
              idPrefix: { type: 'string' },
              pluginId: { type: 'string' },
            },
            required: ['kind'],
          },
        },
      },
    })
  })

  it('includes a configured reasoning summary mode for strict Responses relays', () => {
    const wire = serializeResponsesRequest({
      provider: 'relay-gpt', model: 'gpt-5.6-luna', messages: history(),
      reasoningEffort: ReasoningEffortId('high'),
    }, { reasoningSummary: 'auto' })
    expect(wire.reasoning).toEqual({ effort: 'high', summary: 'auto' })
  })

  it('replaces the local web_search function with the hosted Responses tool only when enabled', () => {
    const wire = serializeResponsesRequest({
      provider: 'relay-gpt', model: 'gpt-5.6-luna', messages: history(),
      tools: [
        { name: 'web_search', description: 'local fallback', parameters: { type: 'object', properties: {} } },
        { name: 'web_fetch', description: 'fetch', parameters: { type: 'object', properties: {} } },
      ],
    }, { nativeWebSearch: true })
    expect(wire.tools).toEqual([
      { type: 'function', name: 'web_fetch', description: 'fetch', parameters: { type: 'object', properties: {} }, strict: false },
      { type: 'web_search', search_context_size: 'medium' },
    ])
  })

  it('adds hosted web search beside run_code for PTC without a local search function', () => {
    const wire = serializeResponsesRequest({
      provider: 'relay-gpt', model: 'gpt-5.6-luna', messages: history(),
      tools: [
        { name: 'run_code', description: 'Execute a TypeScript program', parameters: { type: 'object', properties: {} } },
      ],
    }, { nativeWebSearch: true, webSearchContextSize: 'high' })
    expect(wire.tools).toEqual([
      { type: 'function', name: 'run_code', description: 'Execute a TypeScript program', parameters: { type: 'object', properties: {} }, strict: false },
      { type: 'web_search', search_context_size: 'high' },
    ])
    expect(wire.include).toEqual(['web_search_call.action.sources'])
  })

  it('does not add hosted web search to PTC when the route disables the capability', () => {
    const wire = serializeResponsesRequest({
      provider: 'relay-gpt', model: 'gpt-5.6-luna', messages: history(),
      tools: [
        { name: 'run_code', description: 'Execute a TypeScript program', parameters: { type: 'object', properties: {} } },
      ],
    }, { nativeWebSearch: false })
    expect(wire.tools).toEqual([
      { type: 'function', name: 'run_code', description: 'Execute a TypeScript program', parameters: { type: 'object', properties: {} }, strict: false },
    ])
    expect(wire.include).toBeUndefined()
  })

  it('does not emit item references unless response storage is explicitly enabled', () => {
    const assistant = createMessage({
      role: 'assistant',
      content: [{ type: 'tool-call', id: CallId('call-1'), name: 'weather', arguments: '{}' }],
      source: {
        kind: 'model', provider: 'relay-gpt', model: 'gpt-5.6-luna',
        replayState: {
          response: { kind: 'openai-responses', version: 1, nativeItemIds: ['ws-1'] },
          blocks: [{ type: 'tool-call', id: 'fc-1' }],
        },
      },
    })
    const options = {
      provider: 'relay-gpt', model: 'gpt-5.6-luna', messages: [assistant],
    }
    expect(serializeResponsesRequest(options).input)
      .toEqual([{ type: 'function_call', call_id: 'call-1', name: 'weather', arguments: '{}' }])
    expect(serializeResponsesRequest(options, { storeResponses: true }).input)
      .toEqual([
        { type: 'item_reference', id: 'ws-1' },
        { type: 'function_call', call_id: 'call-1', name: 'weather', arguments: '{}', id: 'fc-1' },
      ])
  })

  it('replays a reasoning summary for strict Responses input validation', () => {
    const assistant = createMessage({
      role: 'assistant',
      content: [
        { type: 'reasoning', text: 'inspect the workspace first' },
        { type: 'tool-call', id: CallId('call-1'), name: 'ls', arguments: '{}' },
      ],
      source: {
        kind: 'model', provider: 'relay-gpt', model: 'gpt-5.6-luna',
        replayState: {
          response: { kind: 'openai-responses', version: 1 },
          blocks: [
            { type: 'reasoning', id: 'reason-1', summary: 'inspect the workspace first' },
            { type: 'tool-call', id: 'fc-1' },
          ],
        },
      },
    })
    expect(serializeResponsesRequest({
      provider: 'relay-gpt', model: 'gpt-5.6-luna', messages: [assistant],
    }).input).toEqual([
      { type: 'reasoning', id: 'reason-1', summary: [{ type: 'summary_text', text: 'inspect the workspace first' }] },
      { type: 'function_call', call_id: 'call-1', name: 'ls', arguments: '{}' },
    ])
  })

  it('replays hidden encrypted reasoning before its following content block', () => {
    const assistant = createMessage({
      role: 'assistant',
      content: [{ type: 'tool-call', id: CallId('call-1'), name: 'ls', arguments: '{}' }],
      source: {
        kind: 'model', provider: 'relay-gpt', model: 'gpt-5.6-luna',
        replayState: {
          response: {
            kind: 'openai-responses', version: 1,
            hiddenReasoning: [{
              beforeBlock: 0, id: 'reason-hidden', encrypted_content: 'encrypted-reasoning',
            }],
          },
          blocks: [{ type: 'tool-call', id: 'fc-1' }],
        },
      },
    })

    expect(serializeResponsesRequest({
      provider: 'relay-gpt', model: 'gpt-5.6-luna', messages: [assistant],
    }).input).toEqual([
      { type: 'reasoning', id: 'reason-hidden', encrypted_content: 'encrypted-reasoning', summary: [] },
      { type: 'function_call', call_id: 'call-1', name: 'ls', arguments: '{}' },
    ])
  })

  it('adds an empty summary when encrypted reasoning has no visible summary', () => {
    const assistant = createMessage({
      role: 'assistant',
      content: [
        { type: 'reasoning', text: '' },
        { type: 'tool-call', id: CallId('call-1'), name: 'ls', arguments: '{}' },
      ],
      source: {
        kind: 'model', provider: 'relay-gpt', model: 'gpt-5.6-luna',
        replayState: {
          response: { kind: 'openai-responses', version: 1 },
          blocks: [
            { type: 'reasoning', id: 'reason-encrypted', encrypted_content: 'encrypted-reasoning' },
            { type: 'tool-call', id: 'fc-1' },
          ],
        },
      },
    })

    expect(serializeResponsesRequest({
      provider: 'relay-gpt', model: 'gpt-5.6-luna', messages: [assistant],
    }).input).toEqual([
      { type: 'reasoning', id: 'reason-encrypted', encrypted_content: 'encrypted-reasoning', summary: [] },
      { type: 'function_call', call_id: 'call-1', name: 'ls', arguments: '{}' },
    ])
  })

  it('replays multiple hidden reasoning items at a nonzero visible-block position', () => {
    const assistant = createMessage({
      role: 'assistant',
      content: [
        { type: 'text', text: 'checking' },
        { type: 'tool-call', id: CallId('call-1'), name: 'ls', arguments: '{}' },
      ],
      source: {
        kind: 'model', provider: 'relay-gpt', model: 'gpt-5.6-luna',
        replayState: {
          response: {
            kind: 'openai-responses', version: 1,
            hiddenReasoning: [
              { beforeBlock: 1, id: 'reason-hidden-1', encrypted_content: 'encrypted-1' },
              { beforeBlock: 1, id: 'reason-hidden-2', encrypted_content: 'encrypted-2' },
            ],
          },
          blocks: [{ type: 'text' }, { type: 'tool-call', id: 'fc-1' }],
        },
      },
    })

    expect(serializeResponsesRequest({
      provider: 'relay-gpt', model: 'gpt-5.6-luna', messages: [assistant],
    }).input).toEqual([
      { role: 'assistant', content: 'checking' },
      { type: 'reasoning', id: 'reason-hidden-1', encrypted_content: 'encrypted-1', summary: [] },
      { type: 'reasoning', id: 'reason-hidden-2', encrypted_content: 'encrypted-2', summary: [] },
      { type: 'function_call', call_id: 'call-1', name: 'ls', arguments: '{}' },
    ])
  })
})

describe('Responses translation', () => {
  it('hides empty reasoning items while retaining their replay metadata', async () => {
    const chunks = await collect(translateResponses(events(
      {
        type: 'response.output_item.added', output_index: 0,
        item: { type: 'reasoning', id: 'reason-empty', encrypted_content: 'encrypted-reasoning' },
      },
      {
        type: 'response.output_item.done', output_index: 0,
        item: { type: 'reasoning', id: 'reason-empty', encrypted_content: 'encrypted-reasoning' },
      },
      { type: 'response.completed', response: { id: 'resp-empty-reasoning' } },
    )))

    expect(chunks.filter(chunk => chunk.type === 'block-start' || chunk.type === 'block-end')).toEqual([])
    expect(chunks.at(-1)).toMatchObject({
      type: 'finish',
      reason: { kind: 'error', failure: { code: 'EMPTY_RESPONSE' } },
      replayState: {
        response: {
          kind: 'openai-responses', responseId: 'resp-empty-reasoning',
          hiddenReasoning: [{ beforeBlock: 0, id: 'reason-empty', encrypted_content: 'encrypted-reasoning' }],
        },
        blocks: [],
      },
    })
    const assembler = new BlockAssembler()
    for (const chunk of chunks) assembler.push(chunk)
    expect(assembler.replayState).toMatchObject({
      response: { hiddenReasoning: [{ id: 'reason-empty', encrypted_content: 'encrypted-reasoning' }] },
      blocks: [],
    })

    const payload = await collect(translateResponsesPayload({
      id: 'resp-empty-payload',
      output: [
        { type: 'reasoning', id: 'reason-payload', encrypted_content: 'payload-encrypted' },
        { type: 'message', content: [{ type: 'output_text', text: 'done' }] },
      ],
    }))
    expect(payload.filter(chunk => chunk.type === 'reasoning-delta')).toEqual([])
    expect(payload.at(-1)).toMatchObject({
      replayState: {
        response: {
          hiddenReasoning: [{ beforeBlock: 0, id: 'reason-payload', encrypted_content: 'payload-encrypted' }],
        },
        blocks: [{ type: 'text' }],
      },
    })
  })

  it('opens streamed reasoning once and closes it with the completed summary', async () => {
    const chunks = await collect(translateResponses(events(
      { type: 'response.output_item.added', output_index: 0, item: { type: 'reasoning', id: 'reason-stream' } },
      { type: 'response.reasoning_summary_text.delta', output_index: 0, item_id: 'reason-stream', summary_index: 0, delta: 'Inspect' },
      { type: 'response.reasoning_summary_text.done', output_index: 0, item_id: 'reason-stream', summary_index: 0, text: 'Inspect the workspace' },
      { type: 'response.output_item.done', output_index: 0, item: { type: 'reasoning', id: 'reason-stream' } },
      { type: 'response.completed', response: { id: 'resp-stream-reasoning' } },
    )))

    expect(chunks.filter(chunk => chunk.type === 'block-start')).toEqual([{
      type: 'block-start', index: 0, blockType: 'reasoning',
    }])
    expect(chunks.filter(chunk => chunk.type === 'reasoning-delta').map(chunk => chunk.text)).toEqual([
      'Inspect', ' the workspace',
    ])
    expect(chunks.filter(chunk => chunk.type === 'block-end')).toEqual([{
      type: 'block-end', index: 0,
      block: { type: 'reasoning', text: 'Inspect the workspace' },
    }])
  })

  it('fails fast after too many unresolved reasoning items', async () => {
    let consumed = 0
    async function* emptyReasoningItems(): AsyncGenerator<{ event: string; data: string }> {
      for (let index = 0; index <= MAX_EMPTY_REASONING_ITEMS; index++) {
        consumed++
        yield {
          event: 'response.output_item.added',
          data: JSON.stringify({ type: 'response.output_item.added', output_index: index, item: { type: 'reasoning' } }),
        }
      }
      consumed++
      yield { event: 'response.completed', data: JSON.stringify({ type: 'response.completed', response: { id: 'resp-too-many-empty-reasoning' } }) }
    }

    await expect(collect(translateResponses(emptyReasoningItems()))).rejects.toMatchObject({ code: 'MALFORMED_RESPONSE' })
    expect(consumed).toBe(MAX_EMPTY_REASONING_ITEMS + 1)
  })

  it('fails fast after too many completed summary-less reasoning items', async () => {
    let consumed = 0
    async function* emptyReasoningItems(): AsyncGenerator<{ event: string; data: string }> {
      for (let index = 0; index <= MAX_EMPTY_REASONING_ITEMS; index++) {
        const item = { type: 'reasoning', id: `reason-${index}` }
        consumed++
        yield {
          event: 'response.output_item.added',
          data: JSON.stringify({ type: 'response.output_item.added', output_index: index, item }),
        }
        consumed++
        yield {
          event: 'response.output_item.done',
          data: JSON.stringify({ type: 'response.output_item.done', output_index: index, item }),
        }
      }
    }

    await expect(collect(translateResponses(emptyReasoningItems()))).rejects.toMatchObject({ code: 'MALFORMED_RESPONSE' })
    expect(consumed).toBe((MAX_EMPTY_REASONING_ITEMS + 1) * 2)
  })

  it('fails fast when a complete payload contains too many summary-less reasoning items', async () => {
    const output = Array.from({ length: MAX_EMPTY_REASONING_ITEMS + 1 }, (_, index) => ({
      type: 'reasoning' as const,
      id: `reason-payload-${index}`,
      encrypted_content: `encrypted-${index}`,
    }))

    await expect(collect(translateResponsesPayload({
      id: 'resp-too-many-empty-payload-items',
      output,
    }))).rejects.toMatchObject({ code: 'MALFORMED_RESPONSE' })
  })

  it('does not emit empty delta blocks and rejects an empty semantic-event flood', async () => {
    const chunks = await collect(translateResponses(events(
      { type: 'response.output_text.delta', output_index: 0, delta: '' },
      { type: 'response.function_call_arguments.delta', output_index: 1, delta: '' },
      { type: 'response.reasoning_summary_text.delta', output_index: 2, delta: '' },
      { type: 'response.output_text.delta', output_index: 0, delta: 'answer' },
      { type: 'response.completed', response: { id: 'resp-after-empty-deltas' } },
    )))
    expect(chunks.filter(chunk => chunk.type === 'block-start')).toEqual([{
      type: 'block-start', index: 0, blockType: 'text',
    }])
    expect(chunks.filter(chunk => chunk.type === 'text-delta')).toEqual([{
      type: 'text-delta', index: 0, text: 'answer',
    }])

    let consumed = 0
    async function* emptyDeltas(): AsyncGenerator<{ event: string; data: string }> {
      for (let index = 0; index <= MAX_EMPTY_STREAM_EVENTS; index++) {
        consumed++
        yield {
          event: 'response.function_call_arguments.delta',
          data: JSON.stringify({ type: 'response.function_call_arguments.delta', output_index: index, delta: '' }),
        }
      }
    }
    await expect(collect(translateResponses(emptyDeltas()))).rejects.toMatchObject({ code: 'MALFORMED_RESPONSE' })
    expect(consumed).toBe(MAX_EMPTY_STREAM_EVENTS + 1)
  })

  it('keeps hidden reasoning when a terminal response carries the complete visible output', async () => {
    const chunks = await collect(translateResponses(events(
      {
        type: 'response.output_item.added', output_index: 0,
        item: { type: 'reasoning', id: 'reason-prefix', encrypted_content: 'encrypted-prefix' },
      },
      {
        type: 'response.output_item.done', output_index: 0,
        item: { type: 'reasoning', id: 'reason-prefix', encrypted_content: 'encrypted-prefix' },
      },
      {
        type: 'response.completed',
        response: {
          id: 'resp-terminal-output',
          output: [{ type: 'message', id: 'message-terminal', content: [{ type: 'output_text', text: 'answer' }] }],
        },
      },
    )))

    expect(chunks.filter(chunk => chunk.type === 'text-delta')).toEqual([{
      type: 'text-delta', index: 0, text: 'answer',
    }])
    expect(chunks.at(-1)).toMatchObject({
      type: 'finish', reason: { kind: 'stop' },
      replayState: {
        response: {
          hiddenReasoning: [{ beforeBlock: 0, id: 'reason-prefix', encrypted_content: 'encrypted-prefix' }],
        },
        blocks: [{ type: 'text', id: 'message-terminal' }],
      },
    })
  })

  it('preserves reasoning summary parts as separate Markdown paragraphs', async () => {
    const payload = await collect(translateResponsesPayload({
      id: 'resp-reasoning',
      output: [{
        type: 'reasoning', id: 'reason-1',
        summary: [
          { type: 'summary_text', text: '**Inspecting the workspace**' },
          { type: 'summary_text', text: '**Planning the repair**' },
        ],
      }],
    }))
    expect(payload.filter(chunk => chunk.type === 'reasoning-delta')).toEqual([{
      type: 'reasoning-delta', index: 0,
      text: '**Inspecting the workspace**\n\n**Planning the repair**',
    }])

    const streamed = await collect(translateResponses(events(
      { type: 'response.output_item.added', output_index: 0, item: { type: 'reasoning', id: 'reason-1' } },
      { type: 'response.reasoning_summary_text.delta', output_index: 0, item_id: 'reason-1', summary_index: 0, delta: '**Inspecting' },
      { type: 'response.reasoning_summary_text.done', output_index: 0, item_id: 'reason-1', summary_index: 0, text: '**Inspecting the workspace**' },
      { type: 'response.reasoning_summary_text.delta', output_index: 0, item_id: 'reason-1', summary_index: 1, delta: '**Planning the repair**' },
      { type: 'response.output_item.done', output_index: 0, item: { type: 'reasoning', id: 'reason-1' } },
      { type: 'response.completed', response: { id: 'resp-reasoning' } },
    )))
    const reasoning = streamed
      .filter(chunk => chunk.type === 'reasoning-delta')
      .map(chunk => chunk.text)
      .join('')
    expect(reasoning).toBe('**Inspecting the workspace**\n\n**Planning the repair**')
  })

  it('aggregates item-id keyed function arguments and closes the call once', async () => {
    const chunks = await collect(translateResponses(events(
      { type: 'response.created', response: { id: 'resp-1' } },
      { type: 'response.output_item.added', output_index: 0, item: { type: 'function_call', id: 'fc-1', call_id: 'call-1', name: 'weather', arguments: '' } },
      { type: 'response.function_call_arguments.delta', output_index: 0, item_id: 'fc-1', delta: '{"city"' },
      { type: 'response.function_call_arguments.delta', output_index: 0, item_id: 'fc-1', delta: ':"Paris"}' },
      { type: 'response.function_call_arguments.done', output_index: 0, item_id: 'fc-1', arguments: '{"city":"Paris"}' },
      { type: 'response.output_item.done', output_index: 0, item: { type: 'function_call', id: 'fc-1', call_id: 'call-1', name: 'weather', arguments: '{"city":"Paris"}' } },
      { type: 'response.completed', response: { id: 'resp-1', usage: { input_tokens: 10, output_tokens: 4, input_tokens_details: { cached_tokens: 3 } } } },
    )))
    expect(chunks.filter(chunk => chunk.type === 'block-end')).toEqual([{
      type: 'block-end', index: 0,
      block: { type: 'tool-call', id: 'call-1', name: 'weather', arguments: '{"city":"Paris"}' },
    }])
    expect(chunks.at(-2)).toEqual({ type: 'usage', usage: { inputTokens: 7, outputTokens: 4, cacheReadTokens: 3 } })
    expect(chunks.at(-1)).toMatchObject({ type: 'finish', reason: { kind: 'tool-calls' } })
    const assembler = new BlockAssembler()
    for (const chunk of chunks) assembler.push(chunk)
    expect(assembler.blocks()).toEqual([{ type: 'tool-call', id: 'call-1', name: 'weather', arguments: '{"city":"Paris"}' }])
    expect(assembler.replayState).toMatchObject({ response: { kind: 'openai-responses', responseId: 'resp-1' } })
  })

  it('maps relay prompt-cache aliases to disjoint token buckets', async () => {
    const chunks = await collect(translateResponsesPayload({
      id: 'resp-cache-alias',
      output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'cached' }] }],
      usage: {
        prompt_tokens: 100,
        prompt_cache_hit_tokens: 72,
        prompt_cache_miss_tokens: 28,
        prompt_cache_write_tokens: 4,
        output_tokens: 3,
      },
    }))

    expect(chunks).toContainEqual({
      type: 'usage',
      usage: { inputTokens: 28, outputTokens: 3, cacheReadTokens: 72, cacheWriteTokens: 4 },
    })
  })

  it('ignores provider-executed web search items and returns the cited answer text', async () => {
    const response: ResponsesWireResponse = {
      id: 'resp-search',
      output: [
        {
          type: 'web_search_call', id: 'ws-1', status: 'completed',
          action: { type: 'search', sources: [{ type: 'url', url: 'https://example.org/source', title: 'Search source' }] },
        },
        { type: 'message', id: 'msg-1', role: 'assistant', content: [{ type: 'output_text', text: '答案 [source](https://example.com)' }] },
      ],
    }
    const chunks = await collect(translateResponsesPayload(response))
    expect(chunks.filter(chunk => chunk.type === 'text-delta')).toEqual([{
      type: 'text-delta', index: 0,
      text: '答案 [source](https://example.com)\n\nSources:\n- [Search source](https://example.org/source)',
    }])
    expect(chunks.at(-1)).toMatchObject({ type: 'finish', reason: { kind: 'stop' } })
  })

  it('keeps ordinary URLs without misclassifying them as hosted search sources', async () => {
    const chunks = await collect(translateResponsesPayload({
      id: 'resp-ordinary-url-only',
      output: [{
        type: 'message', role: 'assistant',
        content: [{ type: 'output_text', text: '参考资料：https://example.org/real-page' }],
      }],
    }))
    const text = chunks.filter(chunk => chunk.type === 'text-delta').map(chunk => chunk.text).join('')
    expect(text).toBe('参考资料：https://example.org/real-page')
    expect(text).not.toContain('Sources:')
    expect(chunks.at(-1)).toMatchObject({ type: 'finish', reason: { kind: 'stop' } })
  })

  it('keeps streamed ordinary URLs without inventing search evidence', async () => {
    const chunks = await collect(translateResponses(events(
      { type: 'response.output_text.delta', output_index: 0, item_id: 'msg-ordinary-url', delta: '参考资料：https://example.org/real-page' },
      { type: 'response.completed', response: { id: 'resp-ordinary-url-stream' } },
    )))
    const text = chunks.filter(chunk => chunk.type === 'text-delta').map(chunk => chunk.text).join('')
    expect(text).toBe('参考资料：https://example.org/real-page')
    expect(text).not.toContain('Sources:')
  })

  it('appends hosted sources once for multiple response messages and escapes titles', async () => {
    const chunks = await collect(translateResponsesPayload({
      id: 'resp-multiple-messages',
      output: [
        {
          type: 'web_search_call', id: 'ws-multiple', status: 'completed',
          action: { type: 'search', sources: [{ type: 'url', url: 'https://example.org/source', title: 'bad [title]\nnext' }] },
        },
        { type: 'message', id: 'msg-1', role: 'assistant', content: [{ type: 'output_text', text: 'first' }] },
        { type: 'message', id: 'msg-2', role: 'assistant', content: [{ type: 'output_text', text: 'second' }] },
      ],
    }))

    expect(chunks.filter(chunk => chunk.type === 'text-delta').map(chunk => chunk.text)).toEqual([
      'first\n\nSources:\n- [bad \\[title\\] next](https://example.org/source)',
      'second',
    ])
  })

  it('removes relay-private citation placeholders from complete text', async () => {
    const chunks = await collect(translateResponsesPayload({
      id: 'resp-private-cite',
      output: [{
        type: 'message', role: 'assistant',
        content: [{ type: 'output_text', text: '答案 citeturn0search0turn0search1。' }],
      }],
    }))
    expect(chunks.filter(chunk => chunk.type === 'text-delta')).toEqual([{
      type: 'text-delta', index: 0, text: '答案 。',
    }])
  })

  it('preserves assistant URL annotations without leaking relay-private citations', async () => {
    const chunks = await collect(translateResponsesPayload({
      id: 'resp-annotated-cite',
      output: [{
        type: 'message', role: 'assistant',
        content: [{
          type: 'output_text',
          text: '答案 citeturn0search0。',
          annotations: [{
            type: 'url_citation', start_index: 0, end_index: 2,
            url: 'https://example.org/article', title: '真实来源',
          }],
        }],
      }],
    }))

    expect(chunks.filter(chunk => chunk.type === 'text-delta')).toEqual([{
      type: 'text-delta', index: 0,
      text: '答案 。\n\nSources:\n- [真实来源](https://example.org/article)',
    }])
    expect(chunks.some(chunk => chunk.type === 'text-delta' && chunk.text.includes('cite'))).toBe(false)
  })

  it('removes citation placeholders split across streamed deltas', async () => {
    const chunks = await collect(translateResponses(events(
      { type: 'response.created', response: { id: 'resp-private-cite-stream' } },
      { type: 'response.output_text.delta', output_index: 0, item_id: 'msg-stream', delta: '答案 citeturn0search' },
      { type: 'response.output_text.delta', output_index: 0, item_id: 'msg-stream', delta: '0。' },
      { type: 'response.completed', response: { id: 'resp-private-cite-stream' } },
    )))
    expect(chunks.filter(chunk => chunk.type === 'text-delta').map(chunk => chunk.text).join('')).toBe('答案 。')
    expect(chunks.some(chunk => chunk.type === 'text-delta' && chunk.text.includes('cite'))).toBe(false)
  })

  it('retains streamed hosted-search sources when the terminal event omits output', async () => {
    const chunks = await collect(translateResponses(events(
      { type: 'response.created', response: { id: 'resp-search-stream' } },
      {
        type: 'response.output_item.added', output_index: 0,
        item: { type: 'web_search_call', id: 'ws-stream', status: 'in_progress' },
      },
      {
        type: 'response.output_item.done', output_index: 0,
        item: {
          type: 'web_search_call', id: 'ws-stream', status: 'completed',
          action: { type: 'search', sources: [{ type: 'url', url: 'https://example.org/live', title: 'Live source' }] },
        },
      },
      { type: 'response.output_text.delta', output_index: 1, item_id: 'msg-stream', delta: 'streamed answer' },
      { type: 'response.completed', response: { id: 'resp-search-stream' } },
    )))

    expect(chunks.filter(chunk => chunk.type === 'text-delta').map(chunk => chunk.text).join('')).toBe(
      'streamed answer\n\nSources:\n- [Live source](https://example.org/live)',
    )
    expect(chunks.at(-1)).toMatchObject({
      type: 'finish', reason: { kind: 'stop' },
      replayState: { response: { nativeItemIds: ['ws-stream'] } },
    })
  })

  it('retains streamed URL annotations when the terminal event omits output and hosted calls', async () => {
    const chunks = await collect(translateResponses(events(
      { type: 'response.created', response: { id: 'resp-annotation-stream' } },
      { type: 'response.output_text.delta', output_index: 0, item_id: 'msg-annotation', delta: 'annotated answer' },
      {
        type: 'response.output_text.annotation.added', output_index: 0, item_id: 'msg-annotation',
        annotation: { type: 'url_citation', start_index: 0, end_index: 9, title: 'Stream source', url: 'https://example.org/annotated' },
      },
      { type: 'response.completed', response: { id: 'resp-annotation-stream' } },
    )))

    expect(chunks.filter(chunk => chunk.type === 'text-delta').map(chunk => chunk.text).join('')).toBe(
      'annotated answer\n\nSources:\n- [Stream source](https://example.org/annotated)',
    )
  })

  it('preserves incomplete and failed status in JSON Responses', async () => {
    const incomplete = await collect(translateResponsesPayload({
      id: 'resp-incomplete', status: 'incomplete',
      incomplete_details: { reason: 'max_output_tokens' }, usage: { input_tokens: 3, output_tokens: 1 },
      output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'partial' }] }],
    }))
    expect(incomplete.at(-1)).toMatchObject({ type: 'finish', reason: { kind: 'max-tokens' } })

    const failed = await collect(translateResponsesPayload({
      id: 'resp-failed', status: 'failed', error: { code: 'UPSTREAM_FAILED', message: 'gateway failed' }, output: [],
    }))
    expect(failed.at(-1)).toMatchObject({
      type: 'finish', reason: { kind: 'error', failure: { code: 'UPSTREAM_FAILED', message: 'gateway failed' } },
    })

    const failedStream = await collect(translateResponses(events({
      type: 'response.failed',
      error: { code: 'upstream_stream_break', message: 'Upstream stream ended prematurely; safe to retry' },
    })))
    expect(failedStream.at(-1)).toMatchObject({
      type: 'finish',
      reason: {
        kind: 'error',
        failure: {
          code: 'TRANSPORT',
          message: 'Upstream stream ended prematurely; safe to retry (provider code: upstream_stream_break)',
        },
      },
    })

    const unknownSafeRetry = await collect(translateResponses(events({
      type: 'error',
      error: { code: 'relay_failure', message: 'stream connection interrupted; safe to retry' },
    })))
    expect(unknownSafeRetry.at(-1)).toMatchObject({
      type: 'finish', reason: { kind: 'error', failure: { code: 'TRANSPORT' } },
    })
  })

  it('rejects incomplete function-call metadata instead of emitting an empty tool call', async () => {
    await expect(collect(translateResponsesPayload({
      id: 'resp-bad-tool', output: [{ type: 'function_call', id: 'fc-1', arguments: '{}' }],
    }))).rejects.toMatchObject({ code: 'MALFORMED_RESPONSE' })
  })

  it('tolerates a gateway sending usage: null on response.completed', async () => {
    const chunks = await collect(translateResponses(events(
      { type: 'response.output_text.delta', output_index: 0, delta: 'ok' },
      { type: 'response.completed', response: { id: 'resp-null', usage: null } },
    )))
    expect(chunks.at(-1)).toMatchObject({ type: 'finish', reason: { kind: 'stop' } })
    expect(chunks.some(chunk => chunk.type === 'usage')).toBe(false)
  })
})
