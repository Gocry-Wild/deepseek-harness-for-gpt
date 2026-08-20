# @deepseek-ai/dsh-client-ui-settings-models

English | [中文](README.zh.md)

Models settings and product onboarding for DeepSeek Harness For GPT. This plugin keeps the Harness rule that everything is a plugin while the built-in model surface is dedicated to the GPT Responses API route.

The page joins the configurable-provider directory, settings descriptors, and value-free credential status into one snapshot. It edits one GPT route at a time, stores keys only through `credentials.set`, and never places secret values in `settings.yaml`.

## GPT route

The bundled `llm-gpt` plugin exposes one configurable route. Its settings can select a provider id, display name, Responses endpoint, credential reference, reasoning defaults, tool policy, retry policy, and native Responses web search. The product model identities remain Luna and Sol, so a compatible relay can be configured without adding another adapter or inventing a third model:

```yaml
llm-gpt:
  provider: gpt-compatible
  displayName: GPT 5.6
  apiKeyEnv: GPT_API_KEY
  baseURL: https://api.openai.com/v1
  responsesPath: responses
  models:
    - id: gpt-5.6-luna
      contextWindow: 200000
    - id: gpt-5.6-sol
      contextWindow: 200000
  nativeWebSearch: true
  toolCallingPolicy: opencode
  parallelToolCalls: false
```

`baseURL`, `responsesPath`, `apiKeyEnv`, and `provider` are deployment settings. The adapter accepts only `gpt-5.6-luna` and `gpt-5.6-sol`; catalog rows in composition may set their capacity metadata but may not introduce another id. A relay must implement the Responses request, function-tool, replay-item, JSON, and semantic SSE fields used by `@deepseek-ai/dsh-llm-gpt`; Chat Completions and DeepSeek-specific request formats are outside this package.

The first-run dialog displays the API key and Base URL together. It fills `https://api.openai.com/v1` for a new profile, shows the effective saved endpoint for an existing profile, lets the user replace or clear that value, and states that only OpenAI Responses API endpoints are accepted. Saving writes the endpoint through settings and the secret through the credential service. Configure later writes the versioned `ui-onboarding.gptSetupDismissedVersion` fact, so that setup prompt does not return on every launch.

The Models page exposes the API key and Base URL. Luna and Sol appear in the composer model picker, while Max appears only in its reasoning-level picker. Edit `responsesPath`, capacity metadata, tool policy, web-search settings, reasoning defaults, or other transport fields in `settings.yaml`. The page supports one GPT route because the adapter configuration is one route profile; additional providers are separate plugin instances with their own namespace and must declare that they support this UI contract.

## Compatibility

Third-party plugins come from the original DeepSeek Harness ecosystem and are not automatically compatible with this GPT-focused fork. Before installing one, check its package version, Cordis services and events, settings namespace, tool schema assumptions, and whether it requires `llm-pi-ai`, Chat Completions, or the old DeepSeek search provider. Prefer plugins that explicitly document DeepSeek Harness For GPT and Responses API support.

The UI does not provide a separate web-search card. GPT native `web_search` is selected by `llm-gpt` and reaches the model through the Responses API when the configured gateway supports it.

## Model Experience

None, as this package renders configuration and onboarding UI without sending model requests.

#### KV Cache effect

None; request serialization belongs to `@deepseek-ai/dsh-llm-gpt`.

## Known Limitations and Deferred Work

- The editor intentionally covers only the API key and Base URL; model identities stay fixed, and advanced GPT settings remain in `settings.yaml` so the page does not invent a second configuration language.
- A custom relay must be Responses-compatible, including tool-call replay and hosted-search behavior when `nativeWebSearch` is enabled.
- Third-party plugins need an explicit compatibility check because this distribution keeps the Harness/Cordis extension model but removes the old DeepSeek and pi-ai model paths.
