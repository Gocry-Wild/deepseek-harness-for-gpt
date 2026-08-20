/**
 * OpenAI Responses wire types used by the GPT-focused adapter.
 *
 * Legacy Chat Completions and provider-specific fields intentionally do not
 * live in this package. Custom gateways can still be selected with a custom
 * provider and base URL as long as they implement this Responses contract.
 *
 * @module @deepseek-ai/dsh-llm-gpt/types
 */

/** Request body for `POST {baseURL}/responses`. */
export interface ResponsesWireRequest {
  model: string
  input: ResponsesInputItem[]
  stream: true
  instructions?: string
  tools?: ResponsesTool[]
  tool_choice?: 'auto' | 'none' | 'required'
  parallel_tool_calls?: boolean
  temperature?: number
  max_output_tokens?: number
  reasoning?: {
    effort: 'low' | 'medium' | 'high' | 'xhigh' | 'max'
    summary?: 'auto' | 'concise' | 'detailed'
  }
  /** OpenAI stores response items by default; gateways may reject this field. */
  store?: boolean
  /** Ask hosted tools to include source details when the gateway supports it. */
  include?: string[]
}

/** Responses input message or tool item. */
export type ResponsesInputItem =
  | ResponsesMessageItem
  | ResponsesFunctionCallItem
  | ResponsesFunctionCallOutputItem
  | ResponsesReasoningItem
  | ResponsesItemReference

/** A text message in Responses input. */
export interface ResponsesMessageItem {
  role: 'system' | 'user' | 'assistant'
  content: string
}

/** A completed assistant function call replayed into Responses input. */
export interface ResponsesFunctionCallItem {
  type: 'function_call'
  call_id: string
  name: string
  arguments: string
  id?: string
}

/** A function result returned to the Responses model. */
export interface ResponsesFunctionCallOutputItem {
  type: 'function_call_output'
  call_id: string
  output: string
}

/** A replayable Responses reasoning item or encrypted reasoning envelope. */
export interface ResponsesReasoningItem {
  type: 'reasoning'
  id?: string
  encrypted_content?: string
  summary?: Array<{ type: 'summary_text'; text: string }>
}

/** A reference to a provider-stored Responses item. */
export interface ResponsesItemReference {
  type: 'item_reference'
  id: string
}

/** Function or provider-hosted tool exposed on a Responses request. */
export type ResponsesTool = ResponsesFunctionTool | ResponsesWebSearchTool

/** A flat Responses function-tool definition. */
export interface ResponsesFunctionTool {
  type: 'function'
  name: string
  description: string
  parameters: Record<string, unknown>
  /** Preserve optional and union-shaped Harness parameters without Responses strict normalization. */
  strict: false
}

/** A provider-hosted Responses web-search tool definition. */
export interface ResponsesWebSearchTool {
  type: 'web_search'
  search_context_size?: 'low' | 'medium' | 'high'
}

/** Non-2xx error body returned by OpenAI-compatible Responses gateways. */
export interface ResponsesWireError {
  error?: { message?: string; type?: string; code?: string }
}

/** One semantic Responses SSE event. */
export interface ResponsesWireEvent {
  type?: string
  response?: ResponsesWireResponse
  output_index?: number
  summary_index?: number
  item_id?: string
  item?: ResponsesOutputItem
  delta?: string
  text?: string
  arguments?: string
  annotation?: unknown
  response_id?: string
  code?: string
  message?: string
  error?: { code?: string; message?: string }
}

/** Complete Responses JSON returned inline or inside a terminal SSE event. */
export interface ResponsesWireResponse {
  id?: string
  status?: string
  incomplete_details?: { reason?: string }
  output?: ResponsesOutputItem[]
  usage?: ResponsesUsage | null
  error?: { code?: string; message?: string }
}

/** One output item emitted by the Responses API. */
export type ResponsesOutputItem =
  | ResponsesOutputMessage
  | ResponsesOutputFunctionCall
  | ResponsesOutputReasoning
  | ResponsesOutputHostedTool

/** Assistant text output item. */
export interface ResponsesOutputMessage {
  type: 'message'
  id?: string
  role?: 'assistant'
  content?: Array<{ type?: string; text?: string; annotations?: unknown[] }>
}

/** Assistant function-call output item. */
export interface ResponsesOutputFunctionCall {
  type: 'function_call'
  id?: string
  call_id?: string
  name?: string
  arguments?: string
}

/** Assistant reasoning output item. */
export interface ResponsesOutputReasoning {
  type: 'reasoning'
  id?: string
  encrypted_content?: string
  summary?: Array<{ type?: string; text?: string }>
}

/** Provider-executed hosted-tool output item, including web search. */
export interface ResponsesOutputHostedTool {
  type: string
  id?: string
  status?: string
  action?: unknown
}

/** Token usage reported by a Responses response. */
export interface ResponsesUsage {
  input_tokens?: number
  /** Common relay alias for the total prompt token count. */
  prompt_tokens?: number
  /** Common relay alias for cached prompt tokens. */
  prompt_cache_hit_tokens?: number
  /** Explicit uncached prompt count supplied by some relays. */
  prompt_cache_miss_tokens?: number
  /** Prompt tokens written to a provider cache, when reported. */
  prompt_cache_write_tokens?: number
  output_tokens?: number
  input_tokens_details?: { cached_tokens?: number }
  output_tokens_details?: { reasoning_tokens?: number }
}
