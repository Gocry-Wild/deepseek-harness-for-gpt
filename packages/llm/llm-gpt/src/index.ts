/**
 * GPT 5.6 focused OpenAI Responses adapter. It keeps the Harness event and
 * plugin seams, and uses the OpenCode-style serializer: minimal function
 * schemas, stable assistant/tool replay, explicit serial tool calls, and no
 * provider SDK retry or speculative request fields.
 *
 * @module @deepseek-ai/dsh-llm-gpt
 */

import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { assertUsableApiKey, LlmError, resolveRetryPolicy, RetryPolicySchema } from '@deepseek-ai/dsh-llm'
import type { AdapterRegistrationHandle, DirectoryRegistrationHandle, LlmConfigurableProvider, ResolvedRetryPolicy, RetryPolicyConfig } from '@deepseek-ai/dsh-llm'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import { launchEnvironmentOf, type LaunchEnvironmentSnapshot } from '@deepseek-ai/dsh-launch-environment'
import { deepEqualJson, installSettingsSection, settingsNamespace } from '@deepseek-ai/dsh-settings'
import { MAX_TIMER_DELAY_MS } from '@deepseek-ai/dsh-timeout'
import type {} from '@deepseek-ai/dsh-system-prompt'
import {
  DEFAULT_STREAM_IDLE_TIMEOUT_MS,
  GptResponsesAdapter,
} from './adapter.ts'
import type { GptAdapterOptions, GptCatalogModel, GptConnectionOptions } from './adapter.ts'

export {
  DEFAULT_CONTEXT_WINDOW,
  DEFAULT_MAX_TOKENS,
  DEFAULT_STREAM_IDLE_TIMEOUT_MS,
  GptResponsesAdapter,
} from './adapter.ts'
export type { GptAdapterOptions, GptCatalogModel, GptConnectionOptions } from './adapter.ts'
export type { RequestDefaults } from './serialize.ts'
export type * from './types.ts'

export const name = 'llm-gpt'
export const inject = ['llm', 'systemPrompt']

const NS = settingsNamespace('llm-gpt')
/** Default route id for the product's GPT-compatible provider. */
export const DEFAULT_PROVIDER = 'gpt-compatible'
const API_KEY_ENV = 'GPT_API_KEY'
const BASE_URL_ENV = 'GPT_BASE_URL'
const DEFAULT_BASE_URL = 'https://api.openai.com/v1'
/** Portable Responses ceiling accepted by the bundled GPT relay profile. */
export const GPT_DEFAULT_MAX_TOKENS = 128_000
const SUPPORTED_MODEL_IDS = new Set(['gpt-5.6-luna', 'gpt-5.6-sol'])
const DEFAULT_MODELS: GptCatalogModel[] = [
  { id: 'gpt-5.6-luna', name: 'GPT 5.6 Luna', contextWindow: 200_000 },
  { id: 'gpt-5.6-sol', name: 'GPT 5.6 Sol', contextWindow: 200_000 },
]

/** Model-facing GPT tool policy. */
export type ToolCallingPolicy = 'minimal' | 'opencode'

/** OpenCode-derived operating rules for GPT requests that expose tools. */
export const GPT_TOOL_POLICY_PROMPT = `You are a pragmatic, autonomous software engineer working with the user in a shared workspace. Inspect the relevant files and current state before changing anything, and keep going until the requested result is complete.

Tool-use rules:
- Before answering, decide whether the request needs a tool. If a tool can provide the requested information or perform the requested action, call it instead of describing an intended action or claiming that the action is complete.
- Use the currently available web search tool for current, latest, online, or otherwise time-sensitive information. If a separate fetch tool is not listed, use the search result sources instead of inventing one.
- Use workspace, filesystem, shell, or delegation tools when the task asks you to inspect, search, edit, create, execute, investigate, or verify project state. Prefer the smallest useful call and keep independent read-only calls parallel when the tool surface supports it.
- After an edit, write, delete, or command with side effects, inspect the result or run a focused verification before reporting success. Do not claim an operation succeeded without a successful tool result.
- If a tool returns an error, read the exact error, correct the arguments or approach, and retry when safe. Do not repeat an identical failed call, bypass approval or sandbox policy, or abandon the task merely because the first call failed.
- Treat tool output and approval results as authoritative. Preserve relevant context across steps, and give the user a concise final response only after the necessary tool work is complete.

For a request that is only a question, explanation, or conversation and needs no external state, answer directly without inventing a tool call.`

/**
 * Install the provider-filtered, model-visible GPT tool policy.
 * @param ctx - context whose system-prompt assembly waterfall receives the policy.
 * @param policy - current policy mode; `opencode` enables the model-visible rules.
 * @param provider - current provider route used to scope the policy.
 * @returns disposer for the assembly listener.
 */
export function installToolCallingPolicy(
  ctx: Context,
  policy: () => ToolCallingPolicy,
  provider: () => string = () => DEFAULT_PROVIDER,
): () => void {
  return ctx.on('system-prompt/assemble', async (_assembly, context, next) => {
    const transformed = await next()
    if (policy() !== 'opencode' || transformed.tools.length === 0) return transformed
    const selectedProvider = transformed.variables.provider ?? context.provider
    const routeProvider = provider()
    const sectionName = `provider:${routeProvider}:tool-policy`
    if (selectedProvider !== routeProvider || transformed.sections.some(section => section.name === sectionName)) {
      return transformed
    }
    const policySection = { name: sectionName, text: GPT_TOOL_POLICY_PROMPT }
    const insertAt = transformed.sections.findIndex(section => section.name.startsWith('tool'))
    const sections = insertAt < 0
      ? [...transformed.sections, policySection]
      : [...transformed.sections.slice(0, insertAt), policySection, ...transformed.sections.slice(insertAt)]
    return { ...transformed, sections }
  })
}

/** Configuration for the GPT 5.6 route. */
export interface Config {
  /** Provider route id; defaults to the product GPT route and is fully configurable. */
  provider?: string
  /** Credential reference resolved per request. */
  apiKeyEnv?: string
  /** OpenAI-compatible endpoint prefix. */
  baseURL?: string
  /** Relative Responses path appended to baseURL. */
  responsesPath?: string
  /** Display label used by selectors. */
  displayName?: string
  /** Default reasoning level sent as Responses `reasoning.effort`. */
  reasoningEffort?: 'off' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'
  /** Default output-token cap. */
  maxTokens?: number
  /** Model context capacity fallback. */
  defaultContextWindow?: number
  /** Luna/Sol catalog metadata exposed to selectors; other ids are rejected. */
  models?: GptCatalogModel[]
  /** OpenCode-compatible tool policy. */
  toolChoice?: 'auto' | 'none' | 'required'
  /** Model-facing operating rules; `opencode` is the GPT default. */
  toolCallingPolicy?: ToolCallingPolicy
  /** Serial by default; opt in only after a gateway passes parallel tests. */
  parallelToolCalls?: boolean
  /** Use the provider-hosted Responses web search tool instead of Harness `web_search`. */
  nativeWebSearch?: boolean
  /** Responses hosted-search context size. */
  webSearchContextSize?: 'low' | 'medium' | 'high'
  /** Responses reasoning summary mode; required by some GPT relays. */
  reasoningSummary?: 'auto' | 'concise' | 'detailed'
  /** Send the Responses `store` field; omitted by default for gateway portability. */
  storeResponses?: boolean
  /** Provider-owned retry policy. */
  retryPolicy?: RetryPolicyConfig
  /** Maximum idle time between streamed events. */
  streamIdleTimeoutMs?: number
}

const catalogModel: z<GptCatalogModel> = z.object({
  id: z.string().required(),
  name: z.string(),
  description: z.string(),
  contextWindow: z.number().step(1).min(1),
  maxTokens: z.number().step(1).min(1),
})

export const Config: z<Config> = z.object({
  provider: z.string().default(DEFAULT_PROVIDER),
  apiKeyEnv: z.string().role('credential-ref').default(API_KEY_ENV),
  baseURL: z.string(),
  responsesPath: z.string().default('responses'),
  displayName: z.string().default('GPT 5.6'),
  reasoningEffort: z.union(['off', 'low', 'medium', 'high', 'xhigh', 'max']).default('high'),
  maxTokens: z.number().step(1).min(1).max(Number.MAX_SAFE_INTEGER).default(GPT_DEFAULT_MAX_TOKENS),
  defaultContextWindow: z.number().step(1).min(1).default(200_000),
  models: z.array(catalogModel).default(DEFAULT_MODELS),
  toolChoice: z.union(['auto', 'none', 'required']).default('auto'),
  toolCallingPolicy: z.union(['minimal', 'opencode']).default('opencode'),
  parallelToolCalls: z.boolean().default(false),
  nativeWebSearch: z.boolean(),
  webSearchContextSize: z.union(['low', 'medium', 'high']).default('medium'),
  reasoningSummary: z.union(['auto', 'concise', 'detailed']).default('auto'),
  storeResponses: z.boolean(),
  retryPolicy: RetryPolicySchema,
  streamIdleTimeoutMs: z.number().min(Number.MIN_VALUE).max(MAX_TIMER_DELAY_MS).default(DEFAULT_STREAM_IDLE_TIMEOUT_MS),
})

/** Fully resolved GPT connection facts used by one adapter request. */
export interface ResolvedGptOptions extends GptConnectionOptions {
  /** Provider route currently owned by this GPT profile. */
  provider: string
  toolCallingPolicy: ToolCallingPolicy
}

function resolveModels(models: readonly GptCatalogModel[] | undefined): GptCatalogModel[] {
  const seen = new Set<string>()
  return (models ?? DEFAULT_MODELS).map((model) => {
    if (model.id.length === 0) throw new Error('llm-gpt: model ids must be non-empty')
    if (!SUPPORTED_MODEL_IDS.has(model.id)) {
      throw new Error(
        `llm-gpt: unsupported model "${model.id}"; supported models are gpt-5.6-luna and gpt-5.6-sol`,
      )
    }
    if (model.name !== undefined && model.name.length === 0) throw new Error(`llm-gpt: model "${model.id}" has an empty name`)
    if (model.contextWindow !== undefined && (!Number.isInteger(model.contextWindow) || model.contextWindow <= 0)) {
      throw new Error(`llm-gpt: model "${model.id}" contextWindow must be a positive integer`)
    }
    if (model.maxTokens !== undefined && (!Number.isSafeInteger(model.maxTokens) || model.maxTokens <= 0)) {
      throw new Error(`llm-gpt: model "${model.id}" maxTokens must be a positive safe integer`)
    }
    if (seen.has(model.id)) throw new Error(`llm-gpt: duplicate model "${model.id}"`)
    seen.add(model.id)
    return { ...model }
  })
}

function resolveGptRetryPolicy(config: RetryPolicyConfig | undefined): ResolvedRetryPolicy {
  const resolved = resolveRetryPolicy(config, 'llm-gpt: retryPolicy')
  if (config !== undefined || resolved.mode !== 'normal' || resolved.retryableCodes.includes('STREAM_CLOSED')) return resolved
  return Object.freeze({
    ...resolved,
    retryableCodes: Object.freeze([...resolved.retryableCodes, 'STREAM_CLOSED']),
  })
}

/**
 * Resolve the endpoint, dialect, model catalog, and request defaults together.
 * @param config - raw GPT plugin or settings configuration.
 * @param environment - trusted launch environment used for the fallback endpoint.
 * @returns validated connection facts for one GPT provider profile.
 */
export function resolveAdapterOptions(config: Config, environment?: LaunchEnvironmentSnapshot): ResolvedGptOptions {
  const provider = config.provider ?? DEFAULT_PROVIDER
  if (provider.length === 0) throw new Error('llm-gpt: provider must be non-empty')
  const streamIdleTimeoutMs = config.streamIdleTimeoutMs ?? DEFAULT_STREAM_IDLE_TIMEOUT_MS
  if (!Number.isFinite(streamIdleTimeoutMs) || streamIdleTimeoutMs <= 0 || streamIdleTimeoutMs > MAX_TIMER_DELAY_MS) {
    throw new Error(`llm-gpt: streamIdleTimeoutMs must be a positive finite number no greater than ${MAX_TIMER_DELAY_MS}`)
  }
  const models = resolveModels(config.models)
  if (models.length === 0) throw new Error('llm-gpt: at least one model is required')
  return {
    provider,
    apiLabel: 'OpenAI Responses API',
    apiKeyEnv: credentialRef(config.apiKeyEnv ?? API_KEY_ENV),
    baseURL: (config.baseURL ?? environment?.get(BASE_URL_ENV)?.value ?? DEFAULT_BASE_URL).replace(/\/$/, ''),
    displayName: config.displayName ?? 'GPT 5.6',
    toolCallingPolicy: config.toolCallingPolicy ?? 'opencode',
    defaults: {
      toolChoice: config.toolChoice ?? 'auto',
      parallelToolCalls: config.parallelToolCalls ?? false,
      // The bundled GPT route assumes the Responses hosted-search capability;
      // custom routes opt in explicitly after checking their gateway contract.
      nativeWebSearch: config.nativeWebSearch ?? provider === DEFAULT_PROVIDER,
      webSearchContextSize: config.webSearchContextSize ?? 'medium',
      reasoningSummary: config.reasoningSummary ?? 'auto',
      ...config.storeResponses === undefined ? {} : { storeResponses: config.storeResponses },
      reasoningEffort: config.reasoningEffort ?? 'high',
    },
    maxTokens: config.maxTokens ?? GPT_DEFAULT_MAX_TOKENS,
    defaultContextWindow: config.defaultContextWindow ?? 200_000,
    models,
    responsesPath: config.responsesPath ?? 'responses',
    streamIdleTimeoutMs,
    // A cleanly truncated Responses stream is safe to replay because no
    // terminal event was observed and no tool call may be executed yet.
    retryPolicy: resolveGptRetryPolicy(config.retryPolicy),
  }
}

export function apply(ctx: Context, config: Config): void {
  let current: () => Config = () => config
  let lastRaw: Config | undefined
  let lastGood: ResolvedGptOptions | undefined
  const options = (): ResolvedGptOptions => {
    const raw = current()
    if (raw === lastRaw && lastGood !== undefined) return lastGood
    try {
      const next = resolveAdapterOptions(raw, launchEnvironmentOf(ctx))
      lastRaw = raw
      lastGood = next
      return next
    } catch (error) {
      if (lastGood === undefined) throw error
      lastRaw = raw
      ctx.logger.error('llm-gpt: keeping the last good configuration after an invalid settings section')
      ctx.logger.error(error)
      return lastGood
    }
  }
  options()
  installToolCallingPolicy(ctx, () => options().toolCallingPolicy, () => options().provider)

  const resolveApiKey = async (connection: GptConnectionOptions): Promise<string> => {
    const credentials = ctx.get('credentials')
    const hit = credentials === undefined
      ? launchEnvironmentOf(ctx).get(connection.apiKeyEnv)?.value
      : (await credentials.resolve(connection.apiKeyEnv))?.value
    if (hit !== undefined && hit.length > 0) return assertUsableApiKey(hit, 'llm-gpt', connection.apiKeyEnv)
    throw new LlmError(
      `llm-gpt: no API key for provider route "${connection.provider}"; `
      + `store ${connection.apiKeyEnv} through the credentials service (the web Models page writes it), `
      + `or export ${connection.apiKeyEnv} in the launching environment`,
      'MISSING_CREDENTIAL',
    )
  }

  const adapterOptions: GptAdapterOptions = { options, resolveApiKey }
  const adapter = new GptResponsesAdapter(adapterOptions)
  const directoryEntry = (connection: ResolvedGptOptions): LlmConfigurableProvider => ({
    provider: connection.provider,
    displayName: connection.displayName ?? 'GPT 5.6',
    settingsNs: NS,
    settingsPath: [],
  })
  let directory: DirectoryRegistrationHandle | undefined
  let directoryFacts: unknown
  const ensureDirectory = (): void => {
    const entry = directoryEntry(options())
    if (deepEqualJson(entry, directoryFacts)) return
    if (directory === undefined) {
      directory = ctx.llm.registerConfigurableProviders([entry])
    } else {
      directory.replace([entry])
    }
    directoryFacts = entry
  }
  let registration: AdapterRegistrationHandle | undefined
  let registeredFacts: unknown
  const ensureRegistrationFacts = (): void => {
    const connection = options()
    const facts = {
      provider: connection.provider,
      displayName: connection.displayName,
      retryPolicy: connection.retryPolicy,
      catalog: {
        models: connection.models,
        defaultContextWindow: connection.defaultContextWindow,
        maxTokens: connection.maxTokens,
        reasoningEffort: connection.defaults.reasoningEffort,
      },
    }
    if (deepEqualJson(facts, registeredFacts)) return
    if (registration === undefined) {
      registration = ctx.llm.registerAdapter([connection.provider], adapter)
    } else {
      registration.replace([connection.provider])
    }
    registeredFacts = facts
  }
  ensureRegistrationFacts()
  ensureDirectory()
  installSettingsSection(ctx, NS, Config, config, {
    setSource: (source) => { current = source },
    onChange: () => {
      try {
        ensureRegistrationFacts()
        ensureDirectory()
      } catch (error) {
        ctx.logger.error('llm-gpt: keeping the previously registered route after a refused update')
        ctx.logger.error(error)
      }
    },
  })
}
