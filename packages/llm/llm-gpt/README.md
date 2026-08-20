# @deepseek-ai/dsh-llm-gpt

English | [中文](README.zh.md)

The GPT-focused Responses API adapter for DeepSeek Harness For GPT. This project is an open-source adaptation of DeepSeek Harness: it retains the Harness/Cordis plugin seams and event-sourced session runtime, while this adapter intentionally supports only the OpenAI Responses API.

It incorporates the useful OpenCode request conventions for GPT tool use:

- minimal, portable function JSON Schemas;
- stable Responses input replay for assistant messages and tool results;
- serial tool calls by default for predictable relay behavior;
- item-id keyed streaming argument assembly;
- native Responses web search when the configured gateway supports it;
- direct `fetch` plus `eventsource-parser`, without a provider SDK dependency.

## Configuration

```yaml
- id: llm-gpt
  name: '@deepseek-ai/dsh-llm-gpt'
  config:
    provider: gpt-compatible
    apiKeyEnv: GPT_API_KEY
    baseURL: https://api.openai.com/v1
    responsesPath: responses
    models:
      - id: gpt-5.6-luna
        name: GPT 5.6 Luna
        contextWindow: 200000
      - id: gpt-5.6-sol
        name: GPT 5.6 Sol
        contextWindow: 200000
    maxTokens: 128000
    reasoningEffort: high
    reasoningSummary: auto
    toolChoice: auto
    parallelToolCalls: false
    nativeWebSearch: true
    # storeResponses: true
```

`provider`, `baseURL`, `responsesPath`, `apiKeyEnv`, and transport policy are configurable. A custom relay can use the same adapter when it exposes a Responses-compatible endpoint under the Luna and Sol model ids; custom routes default `nativeWebSearch` to false until explicitly enabled. Never put a literal key or private relay URL in a committed composition file.

The supported model ids are exactly `gpt-5.6-luna` and `gpt-5.6-sol`. Their catalog rows may pin deployment capacity metadata, but an unknown id is rejected before a request is serialized. Max is a reasoning-effort choice exposed independently for either model; it is not a model id.

The adapter sends `max_output_tokens`, `reasoning`, flat function tools, `function_call`/`function_call_output` items, and `stream: true`. It accepts streamed semantic Responses events as well as a complete JSON response from a gateway that ignores streaming. Stored response item ids and encrypted reasoning are retained in a replay envelope when the gateway supports them. With `nativeWebSearch: true`, the adapter replaces a local `web_search` function with Responses `{ type: 'web_search' }`; when Code Mode contributes `run_code` without a local search binding, the adapter still appends hosted search beside that transport. Hosted search is a direct model tool and never enters the worker's generated `tools` SDK.

When no retry policy is supplied, this GPT route also retries a clean `STREAM_CLOSED` Responses EOF: a terminal event was never observed, so the incomplete request cannot have executed a tool call. Explicit `retryPolicy` settings remain authoritative.

Compatible relays may report a retryable upstream stream break as a terminal `response.failed` event instead of closing the connection. The adapter maps known stream, connection, network, and transport codes, plus messages that explicitly say a stream or upstream failure is safe to retry, to `TRANSPORT`; the original provider code remains in the diagnostic message. Usage mapping accepts both canonical Responses `cached_tokens` and common relay `prompt_cache_hit_tokens` fields, while keeping cached and uncached prompt counts disjoint.

Summary-less reasoning items remain invisible while the response is streaming. Their ids and encrypted content stay in position-aware replay metadata, so a later request can restore provider reasoning without empty Think rows. A response may contain at most 32 unresolved reasoning items or 32 completed reasoning items without summary text; the adapter also accepts at most 32 empty text, tool-argument, or reasoning-summary delta events. Exceeding a fixed safety bound fails with `MALFORMED_RESPONSE` instead of treating empty relay traffic as model progress. If a relay streams only hidden reasoning before placing the visible output on `response.completed`, the adapter combines both parts without dropping the answer or its replay metadata.

## Plugin compatibility

This package is not a drop-in replacement for upstream DeepSeek-only or Chat Completions-only plugins. Before installing a plugin, verify its package version, injected Cordis services/events, tool schemas, and adapter protocol. Do not install a plugin that requires `@deepseek-ai/dsh-llm-deepseek`, Chat Completions request fields, DeepSeek thinking fields, or `[DONE]`-terminated Chat streams unless it explicitly provides its own compatible bridge. After installation, run a real smoke task in each mode you intend to ship.

## Model Experience

### GPT Responses route

#### What the model sees

GPT receives concise tool guidance, portable function schemas, and `function_call`/`function_call_output` replay items. The adapter also exposes native hosted web search when the configured gateway supports `web_search`; in Code Mode it appears beside `run_code`, not inside the generated SDK.

#### Token effect

Serial tool calls and compact schema projection reduce repeated tool instructions and avoid carrying provider-specific request fields through the conversation.

#### KV Cache effect

Stable instructions, tool ordering, and replay item shapes keep the prefix deterministic across turns and across compatible gateways.

## Known Limitations and Deferred Work

- This package requires a Responses-compatible GPT gateway; it does not translate Chat Completions or DeepSeek-specific requests. Custom gateways must implement the request, tool, replay, and semantic SSE/JSON response shapes described above. Provider-native hosted search is opt-in for custom routes and remains unavailable when the gateway does not implement `web_search`.
