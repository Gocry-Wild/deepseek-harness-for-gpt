import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import SystemPrompt, { renderPrompt } from '@deepseek-ai/dsh-system-prompt'
import LlmRuntime from '@deepseek-ai/dsh-llm'
import { SettingsProvider, settingsNamespace, type SettingsNamespace } from '@deepseek-ai/dsh-settings'
import { DEFAULT_PROVIDER, GPT_DEFAULT_MAX_TOKENS, GPT_TOOL_POLICY_PROMPT, installToolCallingPolicy, resolveAdapterOptions, type ToolCallingPolicy } from '../src/index.ts'
import * as Gpt from '../src/index.ts'

/** Writable in-memory settings for live GPT profile updates. */
class MemorySettings extends SettingsProvider {
  private doc: Record<string, unknown> = {}

  get writable(): boolean {
    return true
  }

  protected load(): Promise<Record<string, unknown>> {
    return Promise.resolve(structuredClone(this.doc))
  }

  protected persist(ns: SettingsNamespace, section: Record<string, unknown>): Promise<void> {
    this.doc = { ...this.doc, [ns]: structuredClone(section) }
    return Promise.resolve()
  }
}

async function contextFor(provider: string, policy: ToolCallingPolicy = 'opencode'): Promise<{ ctx: Context; setPolicy: (policy: ToolCallingPolicy) => void; setProvider: (provider: string) => void }> {
  const ctx = new Context()
  await ctx.plugin(SystemPrompt)
  let selectedPolicy = policy
  let selectedProvider = provider
  installToolCallingPolicy(ctx, () => selectedPolicy, () => selectedProvider)
  ctx.systemPrompt.tools(() => ({
    schemas: [{ name: 'read', description: 'Read a file.', parameters: { type: 'object' } }],
  }))
  ctx.on('system-prompt/assemble', async (_assembly, context, next) => {
    context.provider = selectedProvider
    return next()
  })
  return {
    ctx,
    setPolicy: (next) => { selectedPolicy = next },
    setProvider: (next) => { selectedProvider = next },
  }
}

describe('GPT tool calling policy', () => {
  it('adds OpenCode-style behavior rules only to a GPT tool request', async () => {
    const { ctx } = await contextFor(DEFAULT_PROVIDER)
    const assembly = await ctx.systemPrompt.assemble()
    const prompt = renderPrompt(assembly)

    expect(prompt).toContain(GPT_TOOL_POLICY_PROMPT)
    expect(assembly.sections.map(section => section.name)).toContain(`provider:${DEFAULT_PROVIDER}:tool-policy`)
    expect(prompt.indexOf(GPT_TOOL_POLICY_PROMPT)).toBeGreaterThan(prompt.indexOf('harness:identity'))
  })

  it('does not add the GPT policy to another provider', async () => {
    const { ctx } = await contextFor('relay-other-gpt')
    const assembly = await ctx.systemPrompt.assemble()

    expect(assembly.sections.map(section => section.name)).not.toContain(`provider:${DEFAULT_PROVIDER}:tool-policy`)
  })

  it('can disable and re-enable the policy without rebuilding the prompt registry', async () => {
    const { ctx, setPolicy } = await contextFor(DEFAULT_PROVIDER)

    setPolicy('minimal')
    expect((await ctx.systemPrompt.assemble()).sections.map(section => section.name))
      .not.toContain(`provider:${DEFAULT_PROVIDER}:tool-policy`)

    setPolicy('opencode')
    expect((await ctx.systemPrompt.assemble()).sections.map(section => section.name))
      .toContain(`provider:${DEFAULT_PROVIDER}:tool-policy`)
  })

  it('uses a custom provider route for the same policy', async () => {
    const { ctx } = await contextFor('relay-gpt')
    const assembly = await ctx.systemPrompt.assemble()

    expect(assembly.sections.map(section => section.name)).toContain('provider:relay-gpt:tool-policy')
    expect(assembly.sections.map(section => section.name)).not.toContain(`provider:${DEFAULT_PROVIDER}:tool-policy`)
  })

  it('tracks a provider profile change without reinstalling the prompt registry', async () => {
    const { ctx, setProvider } = await contextFor('relay-gpt')
    setProvider('another-relay')

    const assembly = await ctx.systemPrompt.assemble()
    expect(assembly.sections.map(section => section.name)).toContain('provider:another-relay:tool-policy')
  })
})

describe('GPT route defaults', () => {
  it('uses Responses as the GPT default while retaining a configurable provider id', () => {
    const options = resolveAdapterOptions({ models: [{ id: 'gpt-5.6-luna' }] })

    expect(options.provider).toBe(DEFAULT_PROVIDER)
    expect(options.responsesPath).toBe('responses')
    expect(options.defaults.nativeWebSearch).toBe(true)
    expect(options.maxTokens).toBe(GPT_DEFAULT_MAX_TOKENS)
    expect(options.defaults.reasoningSummary).toBe('auto')
    expect(options.retryPolicy?.mode).toBe('normal')
    if (options.retryPolicy?.mode !== 'normal') throw new Error('expected the default normal retry policy')
    expect(options.retryPolicy.retryableCodes).toContain('STREAM_CLOSED')

    const custom = resolveAdapterOptions({
      provider: 'custom-relay',
      models: [{ id: 'gpt-5.6-sol' }],
    })
    expect(custom.defaults.nativeWebSearch).toBe(false)
  })

  it('rejects model identities outside GPT 5.6 Luna and Sol', () => {
    expect(() => resolveAdapterOptions({ models: [{ id: 'gpt-5.6-max' }] }))
      .toThrow('supported models are gpt-5.6-luna and gpt-5.6-sol')
    expect(() => resolveAdapterOptions({ models: [{ id: 'private-preview' }] }))
      .toThrow('supported models are gpt-5.6-luna and gpt-5.6-sol')
  })

  it('accepts a non-default provider route', () => {
    const options = resolveAdapterOptions({
      provider: 'self-hosted-gpt',
      baseURL: 'https://gateway.example/v1',
      models: [{ id: 'gpt-5.6-luna' }],
    })

    expect(options.provider).toBe('self-hosted-gpt')
    expect(options.baseURL).toBe('https://gateway.example/v1')
  })

  it('rejects an empty provider route', () => {
    expect(() => resolveAdapterOptions({ provider: '', models: [{ id: 'gpt-5.6-luna' }] })).toThrow('provider must be non-empty')
  })
})

describe('GPT provider registration', () => {
  it('registers a custom provider in both route and configuration directories', async () => {
    const ctx = new Context()
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(LlmRuntime)
    const fiber = await ctx.plugin(Gpt, {
      provider: 'self-hosted-gpt',
      baseURL: 'https://gateway.example/v1',
      models: [{ id: 'gpt-5.6-luna' }],
    })

    expect(ctx.llm.listProviders()).toEqual([{ id: 'self-hosted-gpt', name: 'GPT 5.6' }])
    expect(ctx.llm.listConfigurableProviders()).toEqual([{
      provider: 'self-hosted-gpt',
      displayName: 'GPT 5.6',
      settingsNs: 'llm-gpt',
      settingsPath: [],
    }])

    await fiber.dispose()
    expect(ctx.llm.listProviders()).toEqual([])
    expect(ctx.llm.listConfigurableProviders()).toEqual([])
  })

  it('rejects an unconfigured model before request serialization', async () => {
    const ctx = new Context()
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(LlmRuntime)
    await ctx.plugin(Gpt)

    await expect(ctx.llm.resolveModelInfo(DEFAULT_PROVIDER, 'gpt-5.6-max'))
      .rejects.toMatchObject({ code: 'UNSUPPORTED_MODEL' })
    await ctx.fiber.dispose()
  })

  it('publishes model-catalog changes from the live settings section', async () => {
    const ctx = new Context()
    await ctx.plugin(MemorySettings)
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(LlmRuntime)
    await ctx.plugin(Gpt, {
      models: [{ id: 'gpt-5.6-luna', name: 'GPT 5.6 Luna' }],
      reasoningEffort: 'high',
    })
    let updates = 0
    ctx.on('llm/adapters-updated', () => { updates++ })

    await ctx.settings.update(settingsNamespace('llm-gpt'), {
      models: [{ id: 'gpt-5.6-sol', name: 'GPT 5.6 Sol' }],
      reasoningEffort: 'max',
    })

    await expect.poll(() => updates).toBeGreaterThan(0)
    expect(await ctx.llm.listModels(DEFAULT_PROVIDER)).toEqual([{
      provider: DEFAULT_PROVIDER,
      id: 'gpt-5.6-sol',
      name: 'GPT 5.6 Sol',
      inputModalities: ['text'],
    }])
    expect(await ctx.llm.resolveModelInfo(DEFAULT_PROVIDER, 'gpt-5.6-sol'))
      .toMatchObject({ reasoning: { defaultEffort: 'max' } })
    await ctx.fiber.dispose()
  })
})
