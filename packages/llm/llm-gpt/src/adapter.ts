/**
 * Direct-fetch OpenAI Responses adapter for GPT-focused DeepSeek Harness.
 *
 * The transport is intentionally Responses-only. Provider ids, endpoint
 * prefixes, credentials, and retry policy remain configurable while model ids
 * stay fixed to GPT 5.6 Luna and Sol.
 *
 * @module @deepseek-ai/dsh-llm-gpt/adapter
 */

import { attributionHeaders, CONTEXT_WINDOW_EXCEEDED_CODE, isContextWindowExceededError, isQuotaExceededError, LlmAdapter, LlmError, ProviderRequestId, QUOTA_EXCEEDED_CODE, ReasoningEffortId } from '@deepseek-ai/dsh-llm'
import type {
  GenerateOptions,
  LlmModelInfo,
  LlmProviderInfo,
  LlmResolvedModelInfo,
  ResolvedRetryPolicy,
  StreamChunk,
} from '@deepseek-ai/dsh-llm'
import type { CredentialRef } from '@deepseek-ai/dsh-credentials'
import { idleWatchdog, timeoutOf } from '@deepseek-ai/dsh-timeout'
import { serializeResponsesRequest, type RequestDefaults } from './serialize.ts'
import { parseSseEvents } from './sse.ts'
import { translateResponses, translateResponsesPayload } from './responses-translate.ts'
import type { ResponsesWireError, ResponsesWireResponse } from './types.ts'

/** One optional model entry advertised by the direct-fetch adapter. */
export interface GptCatalogModel {
  /** Wire model id accepted by the configured Responses endpoint. */
  id: string
  /** Selector label; defaults to {@link id}. */
  name?: string
  /** Optional selector detail for deployments with similar model variants. */
  description?: string
  /** Known combined request/response context capacity. */
  contextWindow?: number
  /** Per-request output cap; omission falls back to the profile default. */
  maxTokens?: number
}

/** Validated connection facts for one operation. */
export interface GptConnectionOptions {
  /** Provider route id that owns this connection snapshot. */
  provider: string
  /** Endpoint base; the Responses path is appended. */
  baseURL: string
  /** Human-readable service label used in transport diagnostics. */
  apiLabel?: string
  /** Credential reference resolved for this request. */
  apiKeyEnv: CredentialRef
  /** Request defaults applied to every Responses call. */
  defaults: RequestDefaults
  /** Provider label used in the model picker and diagnostics. */
  displayName?: string
  /** Default per-request output cap; explicit request values win. */
  maxTokens: number
  /** Context capacity used when the selected model has no exact value. */
  defaultContextWindow: number
  /** Advisory models exposed to discovery consumers. */
  models: readonly GptCatalogModel[]
  /** Relative Responses path, usually `responses`. */
  responsesPath: string
  /** Maximum provider idle time while one stream read is outstanding. */
  streamIdleTimeoutMs: number
  /** Provider-owned model-request retry policy, already resolved. */
  retryPolicy: ResolvedRetryPolicy
}

/** Constructor options owned by the registering GPT plugin. */
export interface GptAdapterOptions {
  /** Current validated connection facts; called once per operation. */
  options: () => GptConnectionOptions
  /** Resolve the bearer token for the same connection snapshot. */
  resolveApiKey: (connection: GptConnectionOptions) => Promise<string>
}

/** Default maximum idle interval while an adapter stream read is outstanding. */
export const DEFAULT_STREAM_IDLE_TIMEOUT_MS = 300_000
/** Default combined request/response context capacity for GPT 5.6 profiles. */
export const DEFAULT_CONTEXT_WINDOW = 200_000
/** Default per-request output-token cap for GPT 5.6 profiles. */
export const DEFAULT_MAX_TOKENS = 128_000
const STREAM_IDLE_TIMEOUT_CODE = 'LLM_STREAM_IDLE_TIMEOUT'
const OFF_REASONING_EFFORT = ReasoningEffortId('off')
const LOW_REASONING_EFFORT = ReasoningEffortId('low')
const MEDIUM_REASONING_EFFORT = ReasoningEffortId('medium')
const HIGH_REASONING_EFFORT = ReasoningEffortId('high')
const XHIGH_REASONING_EFFORT = ReasoningEffortId('xhigh')
const MAX_REASONING_EFFORT = ReasoningEffortId('max')
const GPT_REASONING_EFFORTS = [
  { id: OFF_REASONING_EFFORT, name: 'Off' },
  { id: LOW_REASONING_EFFORT, name: 'Low' },
  { id: MEDIUM_REASONING_EFFORT, name: 'Medium' },
  { id: HIGH_REASONING_EFFORT, name: 'High' },
  { id: XHIGH_REASONING_EFFORT, name: 'XHigh' },
  { id: MAX_REASONING_EFFORT, name: 'Max' },
] as const

function modelInfo(provider: string, model: GptCatalogModel): LlmModelInfo {
  return {
    provider,
    id: model.id,
    name: model.name ?? model.id,
    ...model.description === undefined ? {} : { description: model.description },
    inputModalities: ['text'],
  }
}

function providerRetryAfterMs(value: string | null): number | undefined {
  if (value === null) return undefined
  if (/^\d+$/.test(value)) {
    const delay = Number(value) * 1_000
    return Number.isFinite(delay) && delay > 0 ? delay : undefined
  }
  const delay = Date.parse(value) - Date.now()
  return Number.isFinite(delay) && delay > 0 ? delay : undefined
}

function requestId(headers: Headers): ReturnType<typeof ProviderRequestId> | undefined {
  const value = headers.get('x-request-id') ?? headers.get('request-id')
  return value === null || value.length === 0 ? undefined : ProviderRequestId(value)
}

/** Map an HTTP status to a stable LlmError code. */
export function httpErrorCode(status: number, error?: ResponsesWireError['error']): string {
  if (status === 401 || status === 403) return 'AUTH'
  const detail = [error?.code, error?.type, error?.message].filter(Boolean).join(' ')
  if (isQuotaExceededError(detail)) return QUOTA_EXCEEDED_CODE
  if (status === 429) return 'RATE_LIMIT'
  if (status === 400) {
    if (isContextWindowExceededError(detail)) return CONTEXT_WINDOW_EXCEEDED_CODE
    return 'INVALID_REQUEST'
  }
  if (status >= 500) return 'SERVER'
  return `HTTP_${status}`
}

/** One Responses API adapter instance serves the configured Luna and Sol entries. */
export class GptResponsesAdapter extends LlmAdapter {
  constructor(private readonly config: GptAdapterOptions) {
    super()
  }

  override providerInfo(provider: string): LlmProviderInfo {
    return { id: provider, name: this.config.options().displayName ?? 'GPT 5.6' }
  }

  override providerRetryPolicy(_provider: string): ResolvedRetryPolicy {
    return this.config.options().retryPolicy
  }

  override listModels(provider: string): Promise<readonly LlmModelInfo[]> {
    return Promise.resolve(this.config.options().models.map(model => modelInfo(provider, model)))
  }

  override resolveModel(provider: string, model: string, _signal?: AbortSignal): Promise<LlmResolvedModelInfo> {
    const connection = this.config.options()
    const configured = connection.models.find(entry => entry.id === model)
    if (configured === undefined) {
      return Promise.reject(new LlmError(
        `GPT 5.6 route "${provider}" does not support model "${model}"; choose gpt-5.6-luna or gpt-5.6-sol`,
        'UNSUPPORTED_MODEL',
      ))
    }
    const contextWindow = configured.contextWindow ?? connection.defaultContextWindow
    const configuredEffort = connection.defaults.reasoningEffort ?? 'high'
    const defaultEffort = configuredEffort === 'off' ? OFF_REASONING_EFFORT : ReasoningEffortId(configuredEffort)
    return Promise.resolve({
      ...modelInfo(provider, configured),
      context: { contextWindow },
      defaultMaxTokens: configured.maxTokens ?? connection.maxTokens,
      reasoning: { efforts: GPT_REASONING_EFFORTS, defaultEffort },
    })
  }

  async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    // Freeze endpoint and credential resolution for this request. A settings
    // update can affect the next call without changing an in-flight stream.
    const connection = this.config.options()
    const apiKey = await this.config.resolveApiKey(connection)
    const consumer = new AbortController()
    const upstream = options.signal === undefined
      ? consumer.signal
      : AbortSignal.any([options.signal, consumer.signal])
    using watchdog = idleWatchdog(upstream, connection.streamIdleTimeoutMs, STREAM_IDLE_TIMEOUT_CODE)
    const iterator = this.request(
      options,
      watchdog.signal,
      connection,
      apiKey,
      () => { watchdog.pulse() },
    )[Symbol.asyncIterator]()
    let exhausted = false
    try {
      while (true) {
        const result = await watchdog.next(iterator)
        if (result.done) {
          exhausted = true
          return
        }
        yield result.value
      }
    } catch (error: unknown) {
      if (timeoutOf(watchdog.signal, STREAM_IDLE_TIMEOUT_CODE) !== undefined) {
        throw new LlmError(
          `${connection.apiLabel ?? 'GPT Responses API'} stream idle timeout after ${connection.streamIdleTimeoutMs}ms`,
          'TIMEOUT',
          { cause: error },
        )
      }
      if (options.signal?.aborted) {
        throw new LlmError(`${connection.apiLabel ?? 'GPT Responses API'} request aborted by caller`, 'ABORTED', { cause: error })
      }
      if (error instanceof LlmError) throw error
      throw new LlmError(`${connection.apiLabel ?? 'GPT Responses API'} stream from ${connection.baseURL} failed`, 'TRANSPORT', { cause: error })
    } finally {
      consumer.abort('GPT Responses stream consumer stopped')
      if (!exhausted && iterator.return !== undefined) {
        try {
          await iterator.return()
        } catch (_abortedTransportTeardown) {
          // The consumer controller already owns termination.
        }
      }
    }
  }

  private async *request(
    options: GenerateOptions,
    signal: AbortSignal,
    connection: GptConnectionOptions,
    apiKey: string,
    onComment: () => void,
  ): AsyncIterable<StreamChunk> {
    const payload = JSON.stringify(serializeResponsesRequest(options, connection.defaults))
    const headers = {
      authorization: `Bearer ${apiKey}`,
      'content-type': 'application/json',
      accept: 'text/event-stream, application/json',
      ...attributionHeaders(),
    }

    let response: Response
    const apiLabel = connection.apiLabel ?? 'GPT Responses API'
    try {
      response = await fetch(`${connection.baseURL.replace(/\/$/, '')}/${connection.responsesPath.replace(/^\/+/, '')}`, {
        method: 'POST',
        headers,
        body: payload,
        signal,
      })
    } catch (error: unknown) {
      if (signal.aborted) throw error
      throw new LlmError(`${apiLabel} request to ${connection.baseURL} failed`, 'TRANSPORT', { cause: error })
    }

    if (!response.ok) {
      let message = `${apiLabel} error (HTTP ${response.status})`
      let providerError: ResponsesWireError['error']
      try {
        const parsed = await response.json() as ResponsesWireError
        providerError = parsed.error
        if (providerError?.message) message = providerError.message
      } catch {
        // The HTTP status still identifies the failure when the body is not JSON.
      }
      const delay = providerRetryAfterMs(response.headers.get('retry-after'))
      const id = requestId(response.headers)
      throw new LlmError(message, httpErrorCode(response.status, providerError), {
        status: response.status,
        ...delay === undefined ? {} : { providerRetryAfterMs: delay },
        ...id === undefined ? {} : { requestId: id },
      })
    }
    if (!response.body) throw new LlmError(`${apiLabel} returned no response body`, 'EMPTY_RESPONSE')

    const contentType = response.headers.get('content-type') ?? ''
    if (contentType.includes('application/json')) {
      let parsed: ResponsesWireResponse
      try {
        parsed = await response.json() as ResponsesWireResponse
      } catch (error: unknown) {
        throw new LlmError(`${apiLabel} returned malformed JSON: ${String(error)}`, 'MALFORMED_RESPONSE', { cause: error })
      }
      yield* translateResponsesPayload(parsed)
      return
    }
    yield* translateResponses(parseSseEvents(response.body, onComment))
  }
}
