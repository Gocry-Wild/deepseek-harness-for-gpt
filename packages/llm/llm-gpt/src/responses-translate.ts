/**
 * OpenAI Responses semantic-event translator.
 *
 * Responses keys tool arguments by item id and terminates with
 * `response.completed`; there is no Chat Completions or `[DONE]` branch here.
 */

import { CallId, EMPTY_RESPONSE_CODE, LlmError } from '@deepseek-ai/dsh-llm'
import type { ContentBlock, FinishReason, ReplayEnvelope, StreamChunk, TokenUsage } from '@deepseek-ai/dsh-llm'
import type { ResponsesOutputItem, ResponsesOutputReasoning, ResponsesUsage, ResponsesWireEvent, ResponsesWireResponse } from './types.ts'
import type { SseEvent } from './sse.ts'

interface OpenBlock {
  index: number
  key: string
  kind: 'text' | 'reasoning' | 'tool-call'
  text: string
  callId?: string
  name?: string
  providerItemId?: string
  encryptedContent?: string
  summaryIndex?: number
  summaryPartText?: string
  /** Holds a possibly split provider citation marker until it can be classified. */
  citationBuffer?: string
  started?: boolean
}

interface ReplayBlock {
  type: 'text' | 'reasoning' | 'tool-call'
  id?: string
  encrypted_content?: string
  summary?: string
}

interface HiddenReplayReasoning {
  beforeBlock: number
  id?: string
  encrypted_content?: string
}

interface ResponseReplay {
  kind: 'openai-responses'
  version: 1
  responseId?: string
  nativeItemIds?: string[]
  hiddenReasoning?: HiddenReplayReasoning[]
}

/** Maximum summary-less reasoning items accepted in one Responses stream. */
export const MAX_EMPTY_REASONING_ITEMS = 32

/** Maximum empty semantic delta events accepted in one Responses stream. */
export const MAX_EMPTY_STREAM_EVENTS = 32

function mapUsage(usage: ResponsesUsage): TokenUsage {
  const input = usageCount(usage.input_tokens) ?? usageCount(usage.prompt_tokens) ?? 0
  const cached = usageCount(usage.input_tokens_details?.cached_tokens)
    ?? usageCount(usage.prompt_cache_hit_tokens)
  const uncached = usageCount(usage.prompt_cache_miss_tokens)
    ?? Math.max(0, input - (cached ?? 0))
  const cacheWrite = usageCount(usage.prompt_cache_write_tokens)
  const reasoning = usageCount(usage.output_tokens_details?.reasoning_tokens)
  return {
    inputTokens: uncached,
    outputTokens: usageCount(usage.output_tokens) ?? 0,
    ...cached === undefined ? {} : { cacheReadTokens: cached },
    ...cacheWrite === undefined ? {} : { cacheWriteTokens: cacheWrite },
    ...reasoning === undefined ? {} : { reasoningTokens: reasoning },
  }
}

function usageCount(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined
}

const TRANSPORT_RESPONSE_CODES = new Set([
  'connection_error',
  'connection_reset',
  'network_error',
  'stream_closed',
  'stream_error',
  'transport_error',
  'upstream_stream_break',
])

const RATE_LIMIT_RESPONSE_CODES = new Set(['rate_limit', 'rate_limit_exceeded', 'too_many_requests'])
const SERVER_RESPONSE_CODES = new Set(['internal_server_error', 'server_error', 'service_unavailable'])

function responseFailure(
  providerCode: string,
  detail: string,
): { code: string; message: string } {
  const normalizedCode = providerCode.toLowerCase().trim()
  const normalizedMessage = detail.toLowerCase()
  const transportByMessage = normalizedMessage.includes('safe to retry')
    && /\b(stream|upstream|connection|socket|network|transport)\b/.test(normalizedMessage)
  const code = TRANSPORT_RESPONSE_CODES.has(normalizedCode) || transportByMessage
    ? 'TRANSPORT'
    : RATE_LIMIT_RESPONSE_CODES.has(normalizedCode)
      ? 'RATE_LIMIT'
      : SERVER_RESPONSE_CODES.has(normalizedCode)
        ? 'SERVER'
        : providerCode
  return {
    code,
    // Keep relay-specific codes visible after normalizing them to the Harness
    // retry taxonomy, so an operator can still identify the upstream failure.
    message: code === providerCode ? detail : `${detail} (provider code: ${providerCode})`,
  }
}

function finishForEvent(event: ResponsesWireEvent): FinishReason {
  if (event.type === 'response.incomplete') {
    const reason = event.response?.incomplete_details?.reason
    return reason === 'max_output_tokens' || reason === 'max_tokens'
      ? { kind: 'max-tokens' }
      : { kind: 'error', failure: { message: `response incomplete${reason === undefined ? '' : `: ${reason}`}`, code: 'INCOMPLETE_RESPONSE' } }
  }
  if (event.type === 'response.failed' || event.type === 'error') {
    const detail = event.error?.message ?? event.response?.error?.message ?? event.message ?? 'Responses API request failed'
    const providerCode = event.error?.code ?? event.response?.error?.code ?? 'RESPONSES_ERROR'
    const failure = responseFailure(providerCode, detail)
    return { kind: 'error', failure }
  }
  return { kind: 'stop' }
}

function outputItemId(item: ResponsesOutputItem | undefined): string | undefined {
  return item !== undefined && typeof item.id === 'string' && item.id.length > 0 ? item.id : undefined
}

function isFunctionCall(item: ResponsesOutputItem | undefined): item is Extract<ResponsesOutputItem, { type: 'function_call' }> {
  return item?.type === 'function_call'
}

function isReasoning(item: ResponsesOutputItem | undefined): item is ResponsesOutputReasoning {
  return item?.type === 'reasoning'
}

function reasoningEncrypted(item: ResponsesOutputReasoning): string | undefined {
  return typeof item.encrypted_content === 'string' && item.encrypted_content.length > 0
    ? item.encrypted_content
    : undefined
}

function reasoningSummary(item: ResponsesOutputReasoning): string {
  return item.summary
    ?.map(part => part.text ?? '')
    .filter(part => part.length > 0)
    .join('\n\n') ?? ''
}

function reasoningKey(itemId: string | undefined, outputIndex: number | undefined): string {
  return `reasoning:${itemId ?? (outputIndex === undefined ? 'main' : `output:${outputIndex}`)}`
}

function toolKey(itemId: string | undefined, outputIndex: number | undefined): string {
  return `tool:${itemId ?? (outputIndex === undefined ? 'main' : `output:${outputIndex}`)}`
}

const CITATION_MARKER = /^cite(?:[^]*)*$/u

/** Remove relay-internal citation placeholders from text shown in the client. */
function stripCitationMarkers(text: string): string {
  return text.replace(/cite(?:[^]*)*/gu, '')
}

/**
 * Remove citation placeholders while keeping normal text streaming.
 *
 * Some OpenAI-compatible relays copy ChatGPT's private-use citation syntax into
 * output_text, even when they omit the corresponding annotations/source URLs.
 * The marker can also be split across SSE deltas, so a possible marker suffix
 * stays buffered until the closing character arrives.
 */
function cleanTextDelta(block: OpenBlock, delta: string, flush = false): string {
  const input = `${block.citationBuffer ?? ''}${delta}`
  delete block.citationBuffer
  let result = ''
  let cursor = 0

  while (cursor < input.length) {
    const start = input.indexOf('', cursor)
    if (start < 0) {
      result += input.slice(cursor)
      break
    }
    result += input.slice(cursor, start)
    const end = input.indexOf('', start + 1)
    if (end < 0) {
      const candidate = input.slice(start)
      if (!flush || candidate.startsWith('cite')) block.citationBuffer = candidate
      else result += candidate
      break
    }

    const candidate = input.slice(start, end + 1)
    if (!CITATION_MARKER.test(candidate)) result += candidate
    cursor = end + 1
  }

  if (flush && block.citationBuffer !== undefined) {
    if (!block.citationBuffer.startsWith('cite')) result += block.citationBuffer
    delete block.citationBuffer
  }
  return result
}

/** Preserve URL citations even when a relay omits the inline markdown text. */
function citationSuffix(items: ResponsesOutputItem[] | undefined, current: string, annotations: readonly unknown[] = []): string {
  const links: string[] = []
  const add = (candidate: unknown): void => {
    if (typeof candidate !== 'object' || candidate === null) return
    const value = candidate as Record<string, unknown>
    const url = typeof value.url === 'string' ? value.url : undefined
    if (url === undefined || current.includes(url) || links.some(link => link.includes(`(${url})`))) return
    const rawTitle = typeof value.title === 'string' && value.title.length > 0 ? value.title : url
    // A relay controls titles. Normalize line breaks and escape link-label
    // delimiters so a malformed title cannot break the Sources list or turn
    // the following text into Markdown.
    const title = rawTitle
      .replace(/[\r\n]+/gu, ' ')
      .replaceAll('\\', '\\\\')
      .replaceAll('[', '\\[')
      .replaceAll(']', '\\]')
    links.push(`- [${title}](${url})`)
  }
  for (const item of items ?? []) {
    if (item.type === 'message') {
      const message = item as Extract<ResponsesOutputItem, { type: 'message' }>
      for (const part of message.content ?? []) {
        for (const annotation of part.annotations ?? []) add(annotation)
      }
    }
    if (item.type !== 'web_search_call' && item.type !== 'web_search_preview_call') continue
    const action = item.action
    if (typeof action !== 'object' || action === null) continue
    const sources = (action as { sources?: unknown }).sources
    if (!Array.isArray(sources)) continue
    for (const source of sources) add(source)
  }
  for (const annotation of annotations) add(annotation)
  return links.length === 0 ? '' : `\n\nSources:\n${links.join('\n')}`
}

function assertFunctionCallShape(
  item: Extract<ResponsesOutputItem, { type: 'function_call' }>,
): void {
  if (typeof item.call_id !== 'string' || item.call_id.trim().length === 0) {
    throw new LlmError('Responses function call is missing call_id', 'MALFORMED_RESPONSE')
  }
  if (typeof item.name !== 'string' || item.name.trim().length === 0) {
    throw new LlmError('Responses function call is missing name', 'MALFORMED_RESPONSE')
  }
  if (typeof item.arguments !== 'string' || item.arguments.trim().length === 0) {
    throw new LlmError('Responses function call is missing arguments', 'MALFORMED_RESPONSE')
  }
}

function assertToolBlockShape(block: OpenBlock): void {
  if (block.kind !== 'tool-call') return
  if (block.callId === undefined || block.callId.trim().length === 0) {
    throw new LlmError('Responses function call stream is missing call_id', 'MALFORMED_RESPONSE')
  }
  if (block.name === undefined || block.name.trim().length === 0) {
    throw new LlmError('Responses function call stream is missing name', 'MALFORMED_RESPONSE')
  }
  if (block.text.trim().length === 0) {
    throw new LlmError('Responses function call stream is missing arguments', 'MALFORMED_RESPONSE')
  }
}

function closeBlock(block: OpenBlock): ContentBlock {
  switch (block.kind) {
    case 'text': return { type: 'text', text: block.text }
    case 'reasoning': return { type: 'reasoning', text: block.text }
    case 'tool-call': return {
      type: 'tool-call',
      id: CallId(block.callId ?? ''),
      name: block.name ?? '',
      arguments: block.text,
    }
  }
}

/**
 * Translate one complete non-stream Responses response for tolerant gateways.
 * @param response - complete Responses JSON returned by a gateway.
 * @returns Harness stream chunks for the response's output, usage, and finish.
 */
export async function* translateResponsesPayload(response: ResponsesWireResponse): AsyncGenerator<StreamChunk> {
  await Promise.resolve()
  const blocks: OpenBlock[] = []
  const hiddenReasoning: HiddenReplayReasoning[] = []
  const nativeItemIds = (response.output ?? [])
    .filter(item => item.type === 'web_search_call' || item.type === 'web_search_preview_call')
    .map(item => item.id)
    .filter((id): id is string => typeof id === 'string' && id.length > 0)
  let nextIndex = 0
  let payloadCitationsAppended = false
  for (const item of response.output ?? []) {
    if (isFunctionCall(item)) {
      assertFunctionCallShape(item)
      const block: OpenBlock = {
        index: nextIndex++, key: `tool:${item.id ?? item.call_id ?? blocks.length}`,
        kind: 'tool-call', text: item.arguments ?? '',
        ...item.call_id === undefined ? {} : { callId: item.call_id },
        ...item.name === undefined ? {} : { name: item.name },
        ...item.id === undefined ? {} : { providerItemId: item.id },
      }
      blocks.push(block)
      yield { type: 'block-start', index: block.index, blockType: 'tool-call' }
      if (block.text.length > 0) yield { type: 'tool-call-delta', index: block.index, id: CallId(block.callId ?? ''), ...block.name === undefined ? {} : { name: block.name }, argumentsDelta: block.text }
      continue
    }
    if (isReasoning(item)) {
      const summary = reasoningSummary(item)
      if (summary.length === 0) {
        if (hiddenReasoning.length >= MAX_EMPTY_REASONING_ITEMS) {
          throw new LlmError(
            `Responses payload contains more than ${MAX_EMPTY_REASONING_ITEMS} reasoning items without summary text`,
            'MALFORMED_RESPONSE',
          )
        }
        const encrypted = reasoningEncrypted(item)
        if (item.id !== undefined || encrypted !== undefined) {
          hiddenReasoning.push({
            beforeBlock: blocks.length,
            ...item.id === undefined ? {} : { id: item.id },
            ...encrypted === undefined ? {} : { encrypted_content: encrypted },
          })
        } else {
          hiddenReasoning.push({ beforeBlock: blocks.length })
        }
        continue
      }
      const block: OpenBlock = { index: nextIndex++, key: `reasoning:${item.id ?? blocks.length}`, kind: 'reasoning', text: summary }
      if (item.id !== undefined) block.providerItemId = item.id
      const encrypted = reasoningEncrypted(item)
      if (encrypted !== undefined) block.encryptedContent = encrypted
      blocks.push(block)
      yield { type: 'block-start', index: block.index, blockType: 'reasoning' }
      if (summary.length > 0) yield { type: 'reasoning-delta', index: block.index, text: summary }
      continue
    }
    if (item.type !== 'message') continue
    const message = item as Extract<ResponsesOutputItem, { type: 'message' }>
    const text = stripCitationMarkers(message.content?.map(part => part.text ?? '').join('') ?? '')
    if (text.length === 0) continue
    const block: OpenBlock = {
      index: nextIndex++, key: `text:${message.id ?? blocks.length}`, kind: 'text', text,
      ...message.id === undefined ? {} : { providerItemId: message.id },
    }
    blocks.push(block)
    if (!payloadCitationsAppended) {
      const citations = citationSuffix(response.output, block.text)
      if (citations.length > 0) {
        block.text += citations
        payloadCitationsAppended = true
      }
    }
    yield { type: 'block-start', index: block.index, blockType: 'text' }
    yield { type: 'text-delta', index: block.index, text: block.text }
  }
  for (const block of blocks) yield { type: 'block-end', index: block.index, block: closeBlock(block) }
  if (response.usage != null) yield { type: 'usage', usage: mapUsage(response.usage) }
  const terminalReason = response.status === 'incomplete' || response.status === 'failed'
    ? finishForEvent({ type: response.status === 'incomplete' ? 'response.incomplete' : 'response.failed', response })
    : undefined
  const reason: FinishReason = terminalReason ?? (blocks.length === 0
    ? { kind: 'error', failure: { message: 'model returned a completed response with no content', code: EMPTY_RESPONSE_CODE } }
    : blocks.some(block => block.kind === 'tool-call') ? { kind: 'tool-calls' } : { kind: 'stop' })
  const replayBlocks: ReplayBlock[] = blocks.map(block => ({
    type: block.kind,
    ...block.providerItemId === undefined ? {} : { id: block.providerItemId },
    ...block.encryptedContent === undefined ? {} : { encrypted_content: block.encryptedContent },
    ...block.kind === 'reasoning' ? { summary: block.text } : {},
  }))
  const replayState: ReplayEnvelope = {
    response: {
      kind: 'openai-responses', version: 1,
      ...response.id === undefined ? {} : { responseId: response.id },
      ...nativeItemIds.length === 0 ? {} : { nativeItemIds },
      ...hiddenReasoning.some(item => item.id !== undefined || item.encrypted_content !== undefined)
        ? { hiddenReasoning: hiddenReasoning.filter(item => item.id !== undefined || item.encrypted_content !== undefined) }
        : {},
    } satisfies ResponseReplay,
    blocks: replayBlocks,
  }
  yield { type: 'finish', reason, replayState }
}

/**
 * Translate Responses SSE events into the provider-neutral stream.
 * @param events - framed SSE events from a Responses endpoint.
 * @returns Harness stream chunks with item-keyed tool accumulation and replay state.
 */
export async function* translateResponses(events: AsyncIterable<SseEvent>): AsyncGenerator<StreamChunk> {
  const byKey = new Map<string, OpenBlock>()
  const order: OpenBlock[] = []
  let nextIndex = 0
  let pendingUsage: TokenUsage | undefined
  let responseId: string | undefined
  let completedOutput: ResponsesOutputItem[] | undefined
  const incrementalOutput: ResponsesOutputItem[] = []
  const incrementalAnnotations: unknown[] = []
  const nativeItemIds: string[] = []
  let finish: FinishReason | undefined
  let completed = false
  const closed = new Set<number>()
  const completedReasoning = new Set<number>()
  const pendingReasoningKeys = new Set<string>()
  let emptyReasoningItems = 0
  let emptyStreamEvents = 0

  const countEmptyStreamEvent = (): void => {
    emptyStreamEvents++
    if (emptyStreamEvents > MAX_EMPTY_STREAM_EVENTS) {
      throw new LlmError(
        `Responses stream emitted more than ${MAX_EMPTY_STREAM_EVENTS} empty semantic delta events`,
        'MALFORMED_RESPONSE',
      )
    }
  }

  const open = (key: string, kind: OpenBlock['kind'], item?: ResponsesOutputItem): OpenBlock => {
    const existing = byKey.get(key)
    if (existing) return existing
    const block: OpenBlock = { index: nextIndex++, key, kind, text: '' }
    const providerId = outputItemId(item)
    if (providerId !== undefined) block.providerItemId = providerId
    if (isFunctionCall(item)) {
      if (item.call_id !== undefined) block.callId = item.call_id
      if (item.name !== undefined) block.name = item.name
      block.text = item.arguments ?? ''
    }
    if (isReasoning(item)) {
      const encrypted = reasoningEncrypted(item)
      if (encrypted !== undefined) block.encryptedContent = encrypted
    }
    byKey.set(key, block)
    order.push(block)
    return block
  }

  const emitClose = function* (block: OpenBlock): Generator<StreamChunk> {
    if (closed.has(block.index)) return
    assertToolBlockShape(block)
    closed.add(block.index)
    yield { type: 'block-end', index: block.index, block: closeBlock(block) }
  }

  const emitStart = function* (block: OpenBlock): Generator<StreamChunk> {
    if (block.started) return
    block.started = true
    yield { type: 'block-start', index: block.index, blockType: block.kind }
  }

  const mergeReasoningItem = (block: OpenBlock, item: ResponsesOutputReasoning): string => {
    const providerId = outputItemId(item)
    if (providerId !== undefined) block.providerItemId = providerId
    const encrypted = reasoningEncrypted(item)
    if (encrypted !== undefined) block.encryptedContent = encrypted
    const summary = reasoningSummary(item)
    if (summary.length === 0 || summary === block.text) return ''
    if (block.text.length > 0 && summary.startsWith(block.text)) return summary.slice(block.text.length)
    return block.text.length === 0 ? summary : `\n\n${summary}`
  }

  const rememberIncrementalItem = (item: ResponsesOutputItem): void => {
    const id = outputItemId(item)
    if (id === undefined) {
      incrementalOutput.push(item)
      return
    }
    const existing = incrementalOutput.findIndex(candidate => outputItemId(candidate) === id)
    if (existing < 0) incrementalOutput.push(item)
    else incrementalOutput[existing] = item
  }

  for await (const frame of events) {
    let event: ResponsesWireEvent
    try {
      event = JSON.parse(frame.data) as ResponsesWireEvent
    } catch {
      throw new LlmError(`malformed Responses SSE payload: ${frame.data.slice(0, 160)}`, 'MALFORMED_RESPONSE')
    }
    const type = event.type ?? frame.event
    if (event.response?.id !== undefined) responseId = event.response.id
    if (event.response?.usage != null) pendingUsage = mapUsage(event.response.usage)

    if (type === 'response.output_item.added') {
      if (isFunctionCall(event.item)) {
        const key = toolKey(event.item.id ?? event.item.call_id, event.output_index)
        const block = open(key, 'tool-call', event.item)
        yield* emitStart(block)
        if (block.text.length > 0) yield { type: 'tool-call-delta', index: block.index, id: CallId(block.callId ?? ''), ...block.name === undefined ? {} : { name: block.name }, argumentsDelta: block.text }
      } else if (isReasoning(event.item)) {
        const key = reasoningKey(event.item.id, event.output_index)
        if (!byKey.has(key)) {
          pendingReasoningKeys.add(key)
          if (pendingReasoningKeys.size > MAX_EMPTY_REASONING_ITEMS) {
            throw new LlmError(
              `Responses stream emitted more than ${MAX_EMPTY_REASONING_ITEMS} unresolved reasoning items`,
              'MALFORMED_RESPONSE',
            )
          }
        }
        open(key, 'reasoning', event.item)
      } else if (event.item !== undefined && (event.item.type === 'web_search_call' || event.item.type === 'web_search_preview_call') && event.item.id !== undefined) {
        rememberIncrementalItem(event.item)
        nativeItemIds.push(event.item.id)
      }
      continue
    }
    if (type === 'response.output_text.delta') {
      const delta = typeof event.delta === 'string' ? event.delta : ''
      if (delta.length === 0) {
        countEmptyStreamEvent()
        continue
      }
      const key = `text:${event.item_id ?? event.output_index ?? 'main'}`
      const block = open(key, 'text')
      const cleanDelta = cleanTextDelta(block, delta)
      if (cleanDelta.length === 0) continue
      if (!block.started) {
        block.started = true
        yield { type: 'block-start', index: block.index, blockType: 'text' }
      }
      block.text += cleanDelta
      yield { type: 'text-delta', index: block.index, text: cleanDelta }
      continue
    }
    if (type === 'response.output_text.annotation.added' || type === 'response.output_text.annotation.done') {
      if (event.annotation !== undefined) incrementalAnnotations.push(event.annotation)
      continue
    }
    if (type === 'response.reasoning_summary_text.delta' || type === 'response.reasoning_summary_text.done') {
      const key = reasoningKey(event.item_id, event.output_index)
      const existing = byKey.get(key)
      const summaryIndex = typeof event.summary_index === 'number' ? event.summary_index : undefined
      const partChanged = summaryIndex !== undefined
        && existing?.summaryIndex !== undefined
        && summaryIndex !== existing.summaryIndex
      const streamed = partChanged ? '' : existing?.summaryPartText ?? ''
      const eventText = type === 'response.reasoning_summary_text.delta'
        ? typeof event.delta === 'string' ? event.delta : ''
        : typeof event.text === 'string' && event.text.startsWith(streamed)
          ? event.text.slice(streamed.length)
          : streamed.length === 0 && typeof event.text === 'string' ? event.text : ''
      if (eventText.length === 0) {
        if (type === 'response.reasoning_summary_text.delta' || existing === undefined) countEmptyStreamEvent()
        continue
      }

      const block = existing ?? open(key, 'reasoning')
      if (partChanged) {
        if (block.text.length > 0 && !block.text.endsWith('\n\n')) {
          block.text += '\n\n'
          yield { type: 'reasoning-delta', index: block.index, text: '\n\n' }
        }
        block.summaryPartText = ''
      }
      if (summaryIndex !== undefined) block.summaryIndex = summaryIndex
      yield* emitStart(block)
      block.text += eventText
      block.summaryPartText = streamed + eventText
      yield { type: 'reasoning-delta', index: block.index, text: eventText }
      continue
    }
    if (type === 'response.function_call_arguments.delta') {
      const delta = typeof event.delta === 'string' ? event.delta : ''
      if (delta.length === 0) {
        countEmptyStreamEvent()
        continue
      }
      const key = toolKey(event.item_id, event.output_index)
      const block = open(key, 'tool-call')
      yield* emitStart(block)
      block.text += delta
      yield { type: 'tool-call-delta', index: block.index, id: CallId(block.callId ?? ''), ...block.name === undefined ? {} : { name: block.name }, argumentsDelta: delta }
      continue
    }
    if (type === 'response.function_call_arguments.done') {
      const key = toolKey(event.item_id, event.output_index)
      const block = open(key, 'tool-call')
      if (typeof event.arguments === 'string') block.text = event.arguments
      continue
    }
    if (type === 'response.output_item.done') {
      const item = event.item
      if (item !== undefined && (item.type === 'web_search_call' || item.type === 'web_search_preview_call')) {
        rememberIncrementalItem(item)
        if (item.id !== undefined && !nativeItemIds.includes(item.id)) nativeItemIds.push(item.id)
      }
      if (isFunctionCall(item)) {
        const key = toolKey(item.id ?? item.call_id, event.output_index)
        const block = byKey.get(key) ?? open(key, 'tool-call', item)
        if (item.call_id !== undefined) block.callId = item.call_id
        if (item.name !== undefined) block.name = item.name
        if (item.arguments !== undefined) block.text = item.arguments
        yield* emitStart(block)
        yield* emitClose(block)
      } else if (isReasoning(item)) {
        const key = reasoningKey(item.id, event.output_index)
        const block = byKey.get(key) ?? open(key, 'reasoning', item)
        if (!completedReasoning.has(block.index)) {
          pendingReasoningKeys.delete(key)
          const suffix = mergeReasoningItem(block, item)
          if (suffix.length > 0) {
            yield* emitStart(block)
            block.text += suffix
            yield { type: 'reasoning-delta', index: block.index, text: suffix }
          }
          completedReasoning.add(block.index)
          if (block.text.length === 0) {
            emptyReasoningItems++
            if (emptyReasoningItems > MAX_EMPTY_REASONING_ITEMS) {
              throw new LlmError(
                `Responses stream emitted more than ${MAX_EMPTY_REASONING_ITEMS} reasoning items without summary text`,
                'MALFORMED_RESPONSE',
              )
            }
          } else {
            yield* emitClose(block)
          }
        }
      }
      continue
    }
    if (type === 'response.completed' || type === 'response.incomplete' || type === 'response.failed' || type === 'error') {
      if (event.response?.output !== undefined) {
        completedOutput = event.response.output
        for (const item of event.response.output) {
          if ((item.type === 'web_search_call' || item.type === 'web_search_preview_call') && item.id !== undefined && !nativeItemIds.includes(item.id)) {
            nativeItemIds.push(item.id)
          }
        }
      }
      // Some relays emit hidden reasoning incrementally, then put every visible
      // item only on the terminal response. Carry the replayable hidden prefix
      // into complete-payload lowering without duplicating terminal item ids.
      const terminalOnlyHiddenReasoning = order.length > 0
        && order.every(block => block.kind === 'reasoning' && !block.started)
      if (type === 'response.completed'
        && event.response?.output !== undefined
        && (order.length === 0 || terminalOnlyHiddenReasoning)) {
        const terminalIds = new Set(event.response.output.map(outputItemId).filter((id): id is string => id !== undefined))
        const carriedHidden = order.flatMap((block): ResponsesOutputItem[] => {
          if (block.kind !== 'reasoning' || block.started) return []
          if (block.providerItemId !== undefined && terminalIds.has(block.providerItemId)) return []
          if (block.providerItemId === undefined && block.encryptedContent === undefined) return []
          return [{
            type: 'reasoning',
            ...block.providerItemId === undefined ? {} : { id: block.providerItemId },
            ...block.encryptedContent === undefined ? {} : { encrypted_content: block.encryptedContent },
          }]
        })
        yield* translateResponsesPayload({
          ...event.response,
          output: [...carriedHidden, ...event.response.output],
        })
        return
      }
      finish = type === 'response.completed' ? { kind: 'stop' } : finishForEvent({ ...event, type })
      pendingUsage ??= event.response?.usage == null ? undefined : mapUsage(event.response.usage)
      completed = true
      break
    }
  }
  if (!completed) throw new LlmError('Responses SSE stream ended without a terminal event', 'STREAM_CLOSED')

  for (const block of order) {
    if (block.kind !== 'text') continue
    const cleanDelta = cleanTextDelta(block, '', true)
    if (cleanDelta.length === 0) continue
    if (!block.started) {
      block.started = true
      yield { type: 'block-start', index: block.index, blockType: 'text' }
    }
    block.text += cleanDelta
    yield { type: 'text-delta', index: block.index, text: cleanDelta }
  }

  const citations = citationSuffix(
    // Standard Responses repeats every item on the terminal event. Compatible
    // relays may omit that output, so retain completed hosted items observed
    // incrementally and merge them with any terminal copy.
    completedOutput === undefined ? incrementalOutput : [...incrementalOutput, ...completedOutput],
    order.filter(block => block.kind === 'text').map(block => block.text).join(''),
    incrementalAnnotations,
  )
  if (citations.length > 0) {
    const textBlock = order.find(block => block.kind === 'text')
    if (textBlock !== undefined) {
      textBlock.text += citations
      yield { type: 'text-delta', index: textBlock.index, text: citations }
    }
  }

  // A few gateways omit output_item.done; flush every remaining block exactly once.
  for (const block of order) {
    if (closed.has(block.index)) continue
    if (block.kind === 'reasoning' && !block.started && block.text.length === 0) continue
    yield* emitStart(block)
    yield* emitClose(block)
  }
  if (pendingUsage !== undefined) yield { type: 'usage', usage: pendingUsage }
  const visibleOrder = order.filter(block => block.started)
  const finalReason = finish?.kind === 'stop' && visibleOrder.some(block => block.kind === 'tool-call')
    ? { kind: 'tool-calls' as const }
    : finish ?? { kind: 'stop' as const }
  const replayBlocks: ReplayBlock[] = visibleOrder.map(block => ({
    type: block.kind,
    ...block.providerItemId === undefined ? {} : { id: block.providerItemId },
    ...block.encryptedContent === undefined ? {} : { encrypted_content: block.encryptedContent },
    ...block.kind === 'reasoning' ? { summary: block.text } : {},
  }))
  const hiddenReasoning = order.flatMap((block, position) => {
    if (block.kind !== 'reasoning' || block.started) return []
    if (block.providerItemId === undefined && block.encryptedContent === undefined) return []
    const beforeBlock = order.slice(0, position).filter(candidate => candidate.started).length
    return [{
      beforeBlock,
      ...block.providerItemId === undefined ? {} : { id: block.providerItemId },
      ...block.encryptedContent === undefined ? {} : { encrypted_content: block.encryptedContent },
    }]
  })
  const replayState: ReplayEnvelope = {
    response: {
      kind: 'openai-responses', version: 1,
      ...responseId === undefined ? {} : { responseId },
      ...nativeItemIds.length === 0 ? {} : { nativeItemIds },
      ...hiddenReasoning.length === 0 ? {} : { hiddenReasoning },
    } satisfies ResponseReplay,
    blocks: replayBlocks,
  }
  yield {
    type: 'finish',
    reason: finalReason.kind === 'stop' && visibleOrder.length === 0
      ? { kind: 'error', failure: { message: 'model returned a completed response with no content', code: EMPTY_RESPONSE_CODE } }
      : finalReason,
    ...visibleOrder.length === 0 && hiddenReasoning.length === 0 ? {} : { replayState },
  }
}
