# Agent Note: GPT Responses tool route

Status: implemented

English | [中文](2026-08-19-openai-compatible-gpt-tool-route.zh.md)

## Problem

The Harness already has provider-neutral tools and sessions, but GPT relays were unreliable when requests carried provider-specific fields. Typical failures were ignored tools, over-complex schemas, broken assistant/tool replay, and fragmented arguments assembled by array position instead of wire item id.

## Decision

`@deepseek-ai/dsh-llm-gpt` is the built-in GPT adapter. It keeps the Harness plugin seams and direct-fetch transport, but supports only the OpenAI Responses API:

- flat `function` schemas projected to a portable JSON-Schema subset with explicit `strict: false`;
- stable Responses input replay with `function_call` and `function_call_output` items;
- serial tool calls by default for predictable relay behavior;
- item-id keyed streaming argument assembly;
- native Responses web search when the configured gateway supports it;
- complete JSON responses and semantic Responses SSE events;
- no Chat Completions serializer, `[DONE]` parser, or DeepSeek protocol fields.

Provider id, base URL, Responses path, credential reference, model catalog, reasoning defaults, and capability switches remain configurable. This keeps the same adapter usable with a relay or self-hosted GPT Responses gateway without making any relay part of the project identity.

The bundled catalog contains the independent `gpt-5.6-luna` and `gpt-5.6-sol` models. `max` is one of the reasoning-effort values advertised for either model, never a third model id; the [identity correction](../bug-fix/2026-08-19-gpt-model-identity-and-onboarding-state.md) keeps those axes separate across configuration, fixtures, and UI.

The OpenCode-derived tool policy is scoped to the active GPT route. It tells GPT to use tools for work that needs external state, use web search for current information, verify side effects, correct failed calls, and avoid claiming unverified success. The original Harness schema remains authoritative for local execution; the projected schema is model-facing only.

The Responses translator maps known relay terminal stream failures, such as `upstream_stream_break`, to the provider-neutral `TRANSPORT` retry code. It also recognizes a safe-to-retry message when the message names a stream or upstream connection, while retaining the original provider code in the diagnostic. Responses `cached_tokens` and common relay `prompt_cache_hit_tokens` usage fields both produce disjoint prompt token buckets.

Responses function tools opt out of implicit strict normalization because Harness schemas contain optional properties and exact-one unions. Annotation-only `json` nodes remain unconstrained instead of becoming strings. Object `oneOf` branches are merged into one model-facing object: shared discriminator constants become an enum, branch-specific fields stay optional, and the unchanged Harness schema still performs exact local validation. Dynamic Cordis definitions also treat an empty optional Host or Client code string as omitted, so a gateway-generated placeholder cannot turn a Host-only Package into an invalid Client Package.

PTC keeps Responses-hosted search outside the generated Code Mode SDK. The code preset omits the local `web_search` binding, while the GPT serializer places the hosted search tool beside `run_code`; this prevents a program from dispatching search through `ctx.web` when no separate Exa or Perplexity provider is configured. A route with `nativeWebSearch: false` receives neither this hosted PTC capability nor an implicit network fallback.

Code Mode tells the model to use `String.raw` template literals for complex command strings with mixed quotes. A program that still fails TypeScript parsing returns the program line plus a bounded source-and-caret excerpt, so the next model step can repair the actual syntax instead of receiving only the parser's generic message.

The system identity explicitly says that this is a GPT-focused adaptation of DeepSeek Harness and warns that upstream plugins are not automatically compatible. Plugin authors and users must check package versions, Cordis services/events, tool schemas, and protocol assumptions before installation.

## Alternatives considered

**Keep Chat Completions as a fallback.** This duplicates transport branches and lets GPT requests silently drift back to the protocol that caused the compatibility problem. The focused distribution accepts Responses-compatible gateways only; a Chat-only relay needs a separate bridge outside this core.

**Bind the adapter to one relay.** A fixed relay identity prevents the same implementation from working with other relays or self-hosted gateways. Provider and endpoint configuration therefore stay portable, while no relay URL or credential is checked in.

**Copy OpenCode's provider SDK wholesale.** Harness already owns sessions, tools, Code Mode, and stream assembly. Only the useful schema projection, tool policy, item-keyed accumulation, replay, and Responses request conventions are kept.

## Verification

The GPT Responses adapter has package-level transport and serialization tests, terminal relay-failure recovery tests through the real HTTP/SSE adapter, four DSH mode end-to-end suites, PTC coverage for hosted search placement and syntax diagnostics, and real Luna browser checks across Standard, Minimal, PTC, and Creative modes. The Creative check exercises inspect, define, run, inspect, stop, and final inspect for one Host-only Package. No relay URL or credential is part of the repository.

## Consequences

The base bundle mounts the GPT adapter as the primary and only built-in model route. The removed DeepSeek and pi-ai model packages are intentional, so new plugins must target `llm-gpt` and Responses semantics rather than assuming either upstream adapter exists.
