# Configure models

English | [中文](providers.zh.md)

This guide assumes you started the Web UI through the [root README](../../../README.md#run). Model changes take effect on the next request without restarting the server.

## Configure GPT

Open **Settings → Models**. The GPT card exposes an API-key field and an optional base URL; enter the credential for your OpenAI-compatible endpoint and save it.

![The Models page: the GPT card, with Add provider and Add a custom provider below it](providers-models-page.png)

Keys are write-only. The page receives a redacted descriptor after saving, never the literal secret. The key is stored in `$DSH_HOME/.credentials.yaml`, while settings retain only its credential reference.

## Customize the Responses route

The built-in adapter speaks only the OpenAI Responses API. For a relay or self-hosted GPT-compatible gateway, edit the `llm-gpt` section in `$DSH_HOME/settings.yaml`:

```yaml
llm-gpt:
  provider: muze-gpt
  displayName: My GPT relay
  apiKeyEnv: MY_GPT_API_KEY
  baseURL: https://gateway.example/v1
  responsesPath: responses
  models:
    - id: gpt-5.6-luna
      name: GPT Luna
      contextWindow: 200000
```

`provider`, `baseURL`, `responsesPath`, credentials, model ids, reasoning defaults, retry policy, and hosted-search settings are independent configuration. The route must return Responses JSON or semantic SSE events; Chat Completions responses are not adapted or silently retried.

## Select a model

Configured providers appear in the model picker. Selecting a model also makes it the default for new sessions. A session that has already sent a request retains the model recorded in its own log.

If a saved default names a provider that was deleted, the composer displays **Select model** and blocks input until another model is selected.

## Troubleshooting

- **`MISSING_CREDENTIAL`** — Store the provider key through the Models page or supply the referenced environment variable.
- **`UNKNOWN_MODEL`** — Select a configured model or add the missing model to the custom provider.
- **The gateway returns Chat Completions JSON** — Point the route at its Responses endpoint or use a gateway that exposes Responses semantics; this adapter does not translate Chat Completions.

## Advanced configuration

The generated [plugin configuration catalog](../../config-catalog.md) lists every supported field and default. The [`dsh-llm-gpt`](../../../packages/llm/llm-gpt/README.md) reference covers the built-in GPT Responses-only route.
