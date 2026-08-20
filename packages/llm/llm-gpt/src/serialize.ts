/**
 * Serialize Harness messages and tools into the OpenAI Responses API.
 *
 * The adapter deliberately keeps this projection small and stable: provider
 * gateways receive flat input items, minimal JSON Schema, explicit function
 * call outputs, and no legacy protocol-specific fields.
 *
 * @module @deepseek-ai/dsh-llm-gpt/serialize
 */

import { contentHasImage, LlmError } from '@deepseek-ai/dsh-llm'
import type { ContentBlock, GenerateOptions, Message } from '@deepseek-ai/dsh-llm'
import type { ResponsesInputItem, ResponsesTool, ResponsesWireRequest } from './types.ts'

/** Adapter-level Responses defaults. */
export interface RequestDefaults {
  /** Responses tool selection policy. */
  toolChoice?: 'auto' | 'none' | 'required'
  /** Whether the endpoint may return multiple tool calls in one turn. */
  parallelToolCalls?: boolean
  /** Add Responses-hosted web search and hide the local fallback function when present. */
  nativeWebSearch?: boolean
  /** Optional Responses storage flag; omitted by default for gateway portability. */
  storeResponses?: boolean
  /** Responses hosted-search context size. */
  webSearchContextSize?: 'low' | 'medium' | 'high'
  /** Responses reasoning summary mode for gateways that require the field. */
  reasoningSummary?: 'auto' | 'concise' | 'detailed'
  /** Default Responses reasoning effort. */
  reasoningEffort?: 'off' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'
}

interface ResolvedReasoning {
  reasoningEffort?: 'low' | 'medium' | 'high' | 'xhigh' | 'max'
}

function reasoningEffort(effort: string): 'off' | 'low' | 'medium' | 'high' | 'xhigh' | 'max' {
  if (effort === 'off' || effort === 'low' || effort === 'medium' || effort === 'high' || effort === 'xhigh' || effort === 'max') {
    return effort
  }
  throw new LlmError(`GPT Responses does not support reasoning effort "${effort}"`, 'UNSUPPORTED_REASONING_EFFORT')
}

/** Resolve one legal Responses reasoning setting without sending `off`. */
function resolveReasoning(options: GenerateOptions, defaults: RequestDefaults): ResolvedReasoning {
  if (options.purpose === 'session-title') return {}
  const effort = options.reasoningEffort === undefined
    ? defaults.reasoningEffort === undefined ? undefined : reasoningEffort(defaults.reasoningEffort)
    : reasoningEffort(options.reasoningEffort)
  return effort === undefined || effort === 'off' ? {} : { reasoningEffort: effort }
}

/** Join text blocks of a Harness message or tool result. */
function flattenText(blocks: readonly ContentBlock[]): string {
  return blocks
    .filter(block => block.type === 'text')
    .map(block => block.text)
    .join('')
}

/** Reject image blocks before text flattening could silently discard them. */
function assertTextOnly(blocks: readonly ContentBlock[]): void {
  if (contentHasImage(blocks)) {
    throw new LlmError('The GPT Responses adapter does not support image content on this route.', 'UNSUPPORTED_CONTENT')
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isUnknownArray(value: unknown): value is unknown[] {
  return Array.isArray(value)
}

const OPENAI_SCHEMA_TYPES = new Set(['string', 'number', 'integer', 'boolean', 'object', 'array'])

function mergeObjectUnion(branches: readonly unknown[], description: Record<string, string>): Record<string, unknown> | undefined {
  const projected = branches
    .filter(branch => isRecord(branch) && branch.type !== 'null')
    .map(branch => openAiSchema(branch))
  if (projected.length < 2 || projected.some(branch => branch.type !== 'object')) return undefined

  const properties: Record<string, unknown> = {}
  const propertyNames = new Set(projected.flatMap((branch) => {
    const branchProperties = branch.properties
    return isRecord(branchProperties) ? Object.keys(branchProperties) : []
  }))
  for (const name of propertyNames) {
    const variants = projected.flatMap((branch) => {
      const branchProperties = branch.properties
      return isRecord(branchProperties) && Object.hasOwn(branchProperties, name)
        ? [branchProperties[name]]
        : []
    })
    const first = variants[0]
    if (!isRecord(first)) continue
    const sameType = variants.every(variant => isRecord(variant) && variant.type === first.type)
    const enumValues = sameType
      ? [...new Set(variants.flatMap(variant => isRecord(variant) && isUnknownArray(variant.enum) ? variant.enum : []))]
      : []
    properties[name] = enumValues.length > 0 ? { ...first, enum: enumValues } : first
  }

  const requiredSets = projected.map(branch => new Set(isUnknownArray(branch.required) ? branch.required : []))
  const required = [...(requiredSets[0] ?? [])]
    .filter(name => typeof name === 'string' && requiredSets.every(set => set.has(name)))
  return {
    type: 'object',
    properties,
    ...required.length > 0 ? { required } : {},
    ...projected.every(branch => branch.additionalProperties === false) ? { additionalProperties: false } : {},
    ...description,
  }
}

/**
 * Project the executable Harness schema to the small JSON-Schema subset that
 * OpenAI Responses gateways accept consistently.
 */
function openAiSchema(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) return { type: 'string' }

  const description = typeof value.description === 'string' ? { description: value.description } : {}
  const rawType = value.type
  const type = typeof rawType === 'string' && OPENAI_SCHEMA_TYPES.has(rawType)
    ? rawType
    : isUnknownArray(rawType)
      ? rawType.find(entry => typeof entry === 'string' && entry !== 'null' && OPENAI_SCHEMA_TYPES.has(entry))
      : undefined

  if (type === undefined && isUnknownArray(value.oneOf)) {
    const merged = mergeObjectUnion(value.oneOf, description)
    if (merged !== undefined) return merged
    const branch = value.oneOf.find(entry => isRecord(entry) && entry.type !== 'null')
    return { ...openAiSchema(branch), ...description }
  }

  if (type === 'object' || value.properties !== undefined) {
    const properties: Record<string, unknown> = {}
    if (isRecord(value.properties)) {
      for (const [name, property] of Object.entries(value.properties)) properties[name] = openAiSchema(property)
    }
    const required = isUnknownArray(value.required)
      ? value.required.filter(name => typeof name === 'string' && Object.hasOwn(properties, name))
      : []
    return {
      type: 'object',
      properties,
      ...required.length > 0 ? { required } : {},
      ...typeof value.additionalProperties === 'boolean' ? { additionalProperties: value.additionalProperties } : {},
      ...description,
    }
  }

  if (type === 'array') return { type: 'array', items: value.items === undefined ? {} : openAiSchema(value.items), ...description }

  if (type !== undefined) {
    const enumValues = isUnknownArray(value.enum)
      ? value.enum.filter(entry => entry === null || ['string', 'number', 'boolean'].includes(typeof entry))
      : []
    if (enumValues.length === 0 && Object.hasOwn(value, 'const')
      && (value.const === null || ['string', 'number', 'boolean'].includes(typeof value.const))) {
      enumValues.push(value.const)
    }
    return { type, ...enumValues.length > 0 ? { enum: enumValues } : {}, ...description }
  }

  // The Harness `json` schema compiles to an annotation-only JSON Schema.
  // Keep it unconstrained: coercing it to string changes the executable tool
  // contract and makes object-valued arguments impossible for GPT callers.
  return description
}

function openAiToolParameters(parameters: Record<string, unknown>): Record<string, unknown> {
  return openAiSchema({ ...parameters, type: 'object' })
}

interface ResponsesReplayBlock {
  type: 'text' | 'reasoning' | 'tool-call'
  id?: string
  encrypted_content?: string
  summary?: string
}

interface ResponsesReplayHiddenReasoning {
  beforeBlock: number
  id?: string
  encrypted_content?: string
}

function readResponsesReplayState(value: unknown): {
  blocks: ResponsesReplayBlock[]
  hiddenReasoning?: ResponsesReplayHiddenReasoning[]
  nativeItemIds?: string[]
} | undefined {
  if (!isRecord(value) || !isRecord(value.response) || value.response.kind !== 'openai-responses' || !Array.isArray(value.blocks)) return undefined
  const nativeItemIds = Array.isArray(value.response.nativeItemIds)
    ? value.response.nativeItemIds.filter((id): id is string => typeof id === 'string' && id.length > 0)
    : undefined
  const hiddenReasoning = Array.isArray(value.response.hiddenReasoning)
    ? value.response.hiddenReasoning.filter((item): item is ResponsesReplayHiddenReasoning => (
      isRecord(item)
      && Number.isSafeInteger(item.beforeBlock)
      && Number(item.beforeBlock) >= 0
      && (item.id === undefined || typeof item.id === 'string')
      && (item.encrypted_content === undefined || typeof item.encrypted_content === 'string')
    ))
    : undefined
  return {
    blocks: value.blocks.filter((block): block is ResponsesReplayBlock => isRecord(block) && ['text', 'reasoning', 'tool-call'].includes(String(block.type))),
    ...hiddenReasoning === undefined ? {} : { hiddenReasoning },
    ...nativeItemIds === undefined ? {} : { nativeItemIds },
  }
}

function appendHiddenReasoning(
  input: ResponsesInputItem[],
  items: readonly ResponsesReplayHiddenReasoning[] | undefined,
  beforeBlock: number,
  defaults: RequestDefaults,
): void {
  for (const item of items ?? []) {
    if (item.beforeBlock !== beforeBlock) continue
    if (item.encrypted_content !== undefined) {
      input.push({
        type: 'reasoning',
        ...item.id === undefined ? {} : { id: item.id },
        encrypted_content: item.encrypted_content,
        summary: [],
      })
    } else if (defaults.storeResponses === true && item.id !== undefined) {
      input.push({ type: 'item_reference', id: item.id })
    }
  }
}

/** Convert Harness messages into flat Responses input items. */
export function serializeResponsesMessages(messages: Message[], defaults: RequestDefaults = {}): ResponsesInputItem[] {
  const input: ResponsesInputItem[] = []
  for (const message of messages) {
    assertTextOnly(message.content)
    if (message.role === 'system') {
      input.push({ role: 'system', content: flattenText(message.content) })
      continue
    }
    if (message.role === 'assistant') {
      const source = message.source.kind === 'model' ? message.source : undefined
      const replayState = readResponsesReplayState(source?.replayState)
      const replayBlocks = replayState?.blocks
      if (replayState?.nativeItemIds !== undefined && defaults.storeResponses === true) {
        for (const id of replayState.nativeItemIds) input.push({ type: 'item_reference', id })
      }
      let replayIndex = 0
      for (const block of message.content) {
        appendHiddenReasoning(input, replayState?.hiddenReasoning, replayIndex, defaults)
        const replay = replayBlocks?.[replayIndex]
        if (block.type === 'text') {
          if (block.text.length > 0) input.push({ role: 'assistant', content: block.text })
          replayIndex++
          continue
        }
        if (block.type === 'reasoning') {
          const summary = replay?.type === 'reasoning' && replay.summary !== undefined
            ? replay.summary === '' ? [] : [{ type: 'summary_text' as const, text: replay.summary }]
            : undefined
          if (replay?.type === 'reasoning' && replay.encrypted_content !== undefined) {
            input.push({
              type: 'reasoning',
              ...replay.id === undefined ? {} : { id: replay.id },
              encrypted_content: replay.encrypted_content,
              summary: summary ?? [],
            })
          } else if (replay?.type === 'reasoning' && replay.id !== undefined && defaults.storeResponses === true) {
            input.push({ type: 'item_reference', id: replay.id })
          } else if (summary !== undefined) {
            input.push({ type: 'reasoning', ...replay?.id === undefined ? {} : { id: replay.id }, summary })
          }
          replayIndex++
          continue
        }
        if (block.type === 'tool-call') {
          input.push({
            type: 'function_call',
            call_id: block.id,
            name: block.name,
            arguments: block.arguments,
            ...defaults.storeResponses === true && replay?.type === 'tool-call' && replay.id !== undefined
              ? { id: replay.id }
              : {},
          })
        }
        replayIndex++
      }
      appendHiddenReasoning(input, replayState?.hiddenReasoning, replayIndex, defaults)
      continue
    }
    const toolResults = message.content.filter(block => block.type === 'tool-result')
    const text = flattenText(message.content)
    if (text.length > 0 || toolResults.length === 0) input.push({ role: 'user', content: text })
    for (const result of toolResults) {
      const output = flattenText(result.content) || '(no output)'
      input.push({
        type: 'function_call_output',
        call_id: result.toolCallId,
        output: result.isError ? `Tool error: ${output}` : output,
      })
    }
  }
  return input
}

/** Build a streaming OpenAI Responses request. */
export function serializeResponsesRequest(
  options: GenerateOptions,
  defaults: RequestDefaults = {},
): ResponsesWireRequest {
  const input = serializeResponsesMessages(options.messages, defaults)
  const hasWebSearch = options.tools?.some(tool => tool.name === 'web_search') === true
  // Code Mode intentionally omits its SDK-only tools from the wire. Hosted
  // search must sit beside run_code instead: it cannot execute inside the
  // worker through the local provider registry.
  const hasCodeTransport = options.tools?.some(tool => tool.name === 'run_code') === true
  const usesHostedWebSearch = defaults.nativeWebSearch === true && (hasWebSearch || hasCodeTransport)
  const tools: ResponsesTool[] = []
  for (const tool of options.tools ?? []) {
    if (defaults.nativeWebSearch === true && tool.name === 'web_search') continue
    tools.push({
      type: 'function',
      name: tool.name,
      description: tool.description,
      parameters: openAiToolParameters(tool.parameters),
      // Responses otherwise attempts to normalize every schema into strict
      // mode, which makes Harness optional fields required and breaks unions.
      strict: false,
    })
  }
  if (usesHostedWebSearch) {
    tools.push({ type: 'web_search', search_context_size: defaults.webSearchContextSize ?? 'medium' })
  }
  const resolvedReasoning = resolveReasoning(options, defaults)
  const body: ResponsesWireRequest = {
    model: options.model,
    input,
    stream: true,
    ...options.system === undefined ? {} : { instructions: options.system },
    ...tools.length === 0 ? {} : { tools },
    ...tools.length === 0 ? {} : {
      tool_choice: defaults.toolChoice ?? 'auto',
      parallel_tool_calls: defaults.parallelToolCalls ?? false,
    },
    ...options.temperature === undefined ? {} : { temperature: options.temperature },
    ...options.maxTokens === undefined ? {} : { max_output_tokens: options.maxTokens },
    ...resolvedReasoning.reasoningEffort === undefined ? {} : {
      reasoning: {
        effort: resolvedReasoning.reasoningEffort,
        ...defaults.reasoningSummary === undefined ? {} : { summary: defaults.reasoningSummary },
      },
    },
    ...defaults.storeResponses === undefined ? {} : { store: defaults.storeResponses },
    ...usesHostedWebSearch ? { include: ['web_search_call.action.sources'] } : {},
  }
  return body
}
