# @deepseek-ai/dsh-client-ui-settings-models

[English](README.md) | 中文

这是 DeepSeek Harness For GPT 的模型设置与产品引导插件。它保留 Harness“一切皆插件”的规则，同时把内置模型入口专注于 GPT Responses API 路由。

页面把可配置提供方目录、设置描述和不含值的凭据状态合并为一个快照。它一次编辑一条 GPT 路由，API 密钥只通过 `credentials.set` 写入，绝不会把密钥值放进 `settings.yaml`。

## GPT 路由

内置 `llm-gpt` 插件提供一条可配置路由。设置可以选择 provider id、显示名称、Responses 端点、凭据引用、推理默认值、工具策略、重试策略以及 Responses 原生网络搜索。产品模型身份固定为 Luna 与 Sol，因此无需添加第二套适配器或编造第三个模型即可使用兼容中转站：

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

`baseURL`、`responsesPath`、`apiKeyEnv` 与 `provider` 都是部署设置。适配器只接受 `gpt-5.6-luna` 与 `gpt-5.6-sol`；组合文件中的目录条目可以设置其容量元数据，但不能引入其他 id。中转站必须实现 `@deepseek-ai/dsh-llm-gpt` 使用的 Responses 请求、函数工具、回放 item、JSON 以及语义 SSE 字段；本插件不支持 Chat Completions 或 DeepSeek 专用请求格式。

首次使用弹窗会同时显示 API 密钥与 API 地址。新 profile 默认填入 `https://api.openai.com/v1`，已有 profile 显示其生效的已保存端点；用户可以替换或清空该值，界面会明确说明只接受 OpenAI Responses API 端点。保存时，端点通过 settings 写入，secret 仍通过凭据服务写入。「稍后配置」会写入版本化的 `ui-onboarding.gptSetupDismissedVersion` 状态，因此该设置弹窗不会在每次启动时重复出现。

模型页面提供 API 密钥与 API 地址。Luna 和 Sol 出现在输入区的模型选择器中，Max 只出现在独立的推理等级选择器中。请在 `settings.yaml` 中编辑 `responsesPath`、容量元数据、工具策略、网络搜索设置、推理默认值或其他传输字段。页面只支持一条 GPT 路由，因为适配器配置本身是一条路由 profile；额外提供方应由独立插件实例及独立 namespace 提供，并明确声明支持此 UI 约定。

## 兼容性

第三方插件来自原 DeepSeek Harness 生态，并不会自动兼容这个 GPT 专注版本。安装前请检查包版本、Cordis 服务和事件、设置 namespace、工具 schema 假设，以及它是否依赖 `llm-pi-ai`、Chat Completions 或旧的 DeepSeek 搜索提供方。优先使用明确声明支持 DeepSeek Harness For GPT 和 Responses API 的插件。

页面不再提供独立的网络搜索卡片。GPT 原生 `web_search` 由 `llm-gpt` 选择，并在配置的网关支持时通过 Responses API 发送给模型。

## Model Experience

无，因为本包只渲染配置和引导 UI，不发送模型请求。

#### KV Cache effect

无；请求序列化属于 `@deepseek-ai/dsh-llm-gpt`。

## Known Limitations and Deferred Work

- 编辑器有意只覆盖 API 密钥与 API 地址；模型身份保持固定，高级 GPT 设置仍放在 `settings.yaml`，避免页面创造第二种配置语言。
- 自定义中转站必须兼容 Responses，包括启用 `nativeWebSearch` 时的工具调用回放和托管搜索行为。
- 第三方插件需要显式检查兼容性，因为这个发行版保留 Harness/Cordis 扩展模型，但移除了旧 DeepSeek 与 pi-ai 模型路径。
