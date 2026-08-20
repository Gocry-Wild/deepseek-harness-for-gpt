# DeepSeek Harness For GPT

English | [中文](README.zh.md)

DeepSeek Harness For GPT (`dsh`) is an open-source, GPT-focused agent harness.

It uses an architecture where **everything is a plugin**, and is powered by [Cordis](https://github.com/cordiverse/cordis), whose design is described in [_A Programming Paradigm for Spatiotemporal Composability_](https://github.com/cordiverse/paper).

## Developer preview

DeepSeek Harness For GPT is currently in _developer preview_ and is iterating rapidly. **THERE WILL BE COMPATIBILITY-BREAKING CHANGES.**

## Origin and plugin compatibility

This project is an open-source GPT-focused adaptation of [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness). It keeps the original Harness/Cordis composition model—everything is a plugin—but the built-in model path is GPT Responses API only. Chat Completions and the old DeepSeek adapter are intentionally not part of the core distribution.

The plugin ecosystem is therefore not automatically binary-compatible with upstream DeepSeek Harness. Before installing a third-party plugin, check its package version, injected Cordis services and events, tool schema assumptions, and whether it depends on a DeepSeek adapter or Chat Completions. Prefer plugins that explicitly declare support for DeepSeek Harness For GPT and Responses API, then run at least one real smoke task in the mode you plan to use.

## Included in this fork

- A configurable GPT provider route that targets OpenAI Responses API-compatible endpoints and keeps provider URL, API key, and model selection outside the repository.
- OpenCode-informed GPT tool compatibility: compact function schemas, stable Responses replay, streamed argument assembly, and predictable serial tool calls.
- Provider-hosted `web_search`, normalized citations, reasoning summaries, retryable relay stream recovery, and accurate cached-token accounting.
- Minimal, Standard, PTC/Code Mode, and Creative presets on the original all-plugin runtime, with concise prompts and durable event-sourced sessions.

The GPT adapter contract and relay requirements are documented in [`@deepseek-ai/dsh-llm-gpt`](packages/llm/llm-gpt/README.md).

## Run

### Run from source

Install Node.js and pnpm, then run:

```sh
git clone https://github.com/Gocry-Wild/deepseek-harness-for-gpt.git
cd deepseek-harness-for-gpt
pnpm install
pnpm run build
pnpm dsh web
```

The Web UI is served at `http://127.0.0.1:3080` by default. First launch asks for a provider URL, API key, and supported GPT model. The core distribution accepts only OpenAI Responses API-compatible endpoints. See the [Web UI guide](docs/user/guide/index.md).

## Community and support

- Submit feedback and bug reports through [GitHub Issues](https://github.com/Gocry-Wild/deepseek-harness-for-gpt/issues).
- Report security vulnerabilities through the private process in [SECURITY.md](SECURITY.md); do not publish credentials or exploit details.
- Add the [`dsh-plugin`](https://github.com/topics/dsh-plugin) topic to your plugin repository for discoverability.
- Follow releases and source updates in this repository.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).

Community participation follows [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).

## Development

Start with the [development guide](docs/development.md) and [architecture documentation](docs/architecture.md).

For agents, follow [AGENTS.md](AGENTS.md).

## License

[MIT](LICENSE)

Third-party dependencies and their licenses are disclosed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
