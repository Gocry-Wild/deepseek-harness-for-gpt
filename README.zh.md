# DeepSeek Harness For GPT

[English](README.md) | 中文

DeepSeek Harness For GPT（`dsh`）是面向 GPT 的开源 agent harness（智能体框架）。

它采用**一切皆插件**的架构，并由 [Cordis](https://github.com/cordiverse/cordis) 驱动，其设计参见论文 [_A Programming Paradigm for Spatiotemporal Composability_](https://github.com/cordiverse/paper)。

## 开发者预览

DeepSeek Harness For GPT 目前处于 _开发者预览_ 阶段，正在快速迭代。**未来将出现破坏兼容性的变更。**

## 项目来源与插件兼容性

本项目是从 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 改造而来的开源 GPT 专注版本，保留原有 Harness/Cordis 的组合模型——一切皆插件；但内置模型路径已经收敛为 GPT Responses API-only，Chat Completions 与旧 DeepSeek 适配器不再属于核心发行版。

因此，上游 DeepSeek Harness 插件生态并不自动保持二进制兼容。安装第三方插件前，请检查它的 package/version、注入的 Cordis 服务与事件、工具 schema 假设，以及是否依赖 DeepSeek 适配器或 Chat Completions。优先选择明确声明支持 DeepSeek Harness For GPT 与 Responses API 的插件，并在计划使用的模式中至少真实跑一次 smoke task。

## 本 Fork 提供的能力

- 可自定义的 GPT provider 路由，面向 OpenAI Responses API 兼容端点；provider URL、API key 与模型选择均保存在仓库外。
- 参考 OpenCode 的 GPT 工具兼容方案：紧凑的 function schema、稳定的 Responses 回放、流式参数组装，以及可预测的串行工具调用。
- Provider 托管的 `web_search`、citation 归一化、reasoning summary、中转站流断重试，以及准确的缓存 token 统计。
- 在原有“一切皆插件”运行时上提供极简、标准、PTC/Code Mode 与创造模式，保留简洁提示词和持久事件会话。

GPT 适配器约定及中转站要求详见 [`@deepseek-ai/dsh-llm-gpt`](packages/llm/llm-gpt/README.md)。

## 运行

### 从源码运行

安装 Node.js 与 pnpm，然后运行：

```sh
git clone https://github.com/Gocry-Wild/deepseek-harness-for-gpt.git
cd deepseek-harness-for-gpt
pnpm install
pnpm run build
pnpm dsh web
```

Web UI 默认运行于 `http://127.0.0.1:3080`。首次启动会要求填写 provider URL、API key 与支持的 GPT 模型；核心发行版只接受 OpenAI Responses API 兼容端点。详见 [Web UI 指南](docs/user/guide/index.md)。

## 社区与支持

- 欢迎通过 [GitHub Issues](https://github.com/Gocry-Wild/deepseek-harness-for-gpt/issues) 提交反馈或 bug 报告。
- 安全漏洞请按照 [SECURITY.md](SECURITY.md) 中的私下报告流程提交；不要公开凭据或漏洞利用细节。
- 为你的插件仓库添加 [`dsh-plugin`](https://github.com/topics/dsh-plugin) 话题，便于被发现。
- 欢迎在本仓库关注 Release 与源码更新。

## 参与贡献

参见 [CONTRIBUTING.md](CONTRIBUTING.md)。

社区参与请遵守 [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)。

## 开发

请先阅读[开发指南](docs/development.md)与[架构文档](docs/architecture.md)。

面向 agent：请遵循 [AGENTS.md](AGENTS.md)。

## 许可证

[MIT](LICENSE)

第三方依赖及其许可证见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
