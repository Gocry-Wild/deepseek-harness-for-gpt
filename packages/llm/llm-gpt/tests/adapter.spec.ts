import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import LlmRuntime, { createUserMessage } from '@deepseek-ai/dsh-llm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as Gpt from '../src/index.ts'

let testHome: string

beforeEach(() => {
  testHome = mkdtempSync(join(tmpdir(), 'dsh-llm-gpt-'))
  vi.stubEnv('DSH_HOME', testHome)
  vi.stubEnv('TEST_GPT_API_KEY', 'test-key')
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  rmSync(testHome, { recursive: true, force: true })
})

describe('GPT Responses transport', () => {
  it('uses the Responses wire shape and omits upstream-specific headers', async () => {
    const response = {
      id: 'resp_test',
      output: [{
        id: 'msg_test',
        type: 'message',
        role: 'assistant',
        content: [{ type: 'output_text', text: 'done', annotations: [] }],
      }],
      usage: { input_tokens: 12, output_tokens: 2 },
    }
    let request: Request | undefined
    vi.stubGlobal('fetch', vi.fn(async (input: URL | RequestInfo, init?: RequestInit) => {
      request = new Request(input, init)
      return new Response(JSON.stringify(response), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }))

    const ctx = new Context()
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(LlmRuntime)
    await ctx.plugin(Gpt, {
      baseURL: 'https://relay.example/v1',
      apiKeyEnv: 'TEST_GPT_API_KEY',
      models: [{ id: 'gpt-5.6-luna' }],
    })

    const chunks = []
    for await (const chunk of ctx.llm.stream({
      provider: 'gpt-compatible',
      model: 'gpt-5.6-luna',
      system: 'Be concise.',
      messages: [createUserMessage({
        content: [{ type: 'text', text: 'Say done.' }],
        source: { kind: 'plugin', plugin: 'test' },
      })],
      tools: [{
        name: 'web_search',
        description: 'Search the web.',
        parameters: { type: 'object', properties: { query: { type: 'string' } } },
      }],
    })) chunks.push(chunk)

    expect(chunks.at(-1)).toMatchObject({ type: 'finish', reason: { kind: 'stop' } })
    expect(request?.url).toBe('https://relay.example/v1/responses')
    expect(request?.headers.get('authorization')).toBe('Bearer test-key')
    expect(request?.headers.get('x-deepseek-harness-user-id')).toBeNull()
    expect(request?.headers.get('x-deepseek-harness-session-id')).toBeNull()
    expect(request?.headers.get('x-deepseek-harness-compact')).toBeNull()

    const body = JSON.parse(await request!.text()) as {
      instructions: string
      input: unknown[]
      tools: Array<{ type: string; name?: string }>
      reasoning: { effort: string; summary?: string }
    }
    expect(body.instructions).toBe('Be concise.')
    expect(body.input).toEqual([{ role: 'user', content: 'Say done.' }])
    expect(body.tools).toEqual([{ type: 'web_search', search_context_size: 'medium' }])
    expect(body.reasoning).toEqual({ effort: 'high', summary: 'auto' })
  })
})
