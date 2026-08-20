# @deepseek-ai/dsh-llm-gpt

[English](README.md) | 中文

面向 DeepSeek Harness For GPT 的 GPT Responses API 适配器。本项目是从 DeepSeek Harness 改造而来的开源版本：保留 Harness/Cordis 插件 seam 与事件溯源会话运行时，但本适配器有意只支持 OpenAI Responses API。

它吸收了 OpenCode 中适合 GPT 工具调用的请求约定：

- 精简、可移植的函数 JSON Schema；
- 稳定的 assistant 消息与工具结果 Responses 输入回放；
- 默认串行工具调用，降低中转站的不确定性；
- 按 item id 聚合流式工具参数；
- 中转站支持时使用 Responses 原生网络搜索；
- 直接 `fetch` + `eventsource-parser`，不绑定提供方 SDK。

## 配置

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

`provider`、`baseURL`、`responsesPath`、`apiKeyEnv` 与传输策略都可以自定义。只要自定义中转站以 Luna、Sol 模型 id 提供 Responses 兼容端点，就可以复用同一适配器；自定义路由默认关闭 `nativeWebSearch`，确认网关支持后再显式开启。不要把真实 key 或私有中转地址提交到组合文件。

受支持的模型 id 只有 `gpt-5.6-luna` 与 `gpt-5.6-sol`。它们的目录条目可以固定部署容量元数据，但适配器会在序列化请求前拒绝未知 id。Max 是两个模型都可独立选择的推理等级，不是模型 id。

适配器发送 `max_output_tokens`、`reasoning`、扁平函数工具、`function_call`/`function_call_output` Item 与 `stream: true`。它既能接收 Responses 语义事件流，也能兼容忽略流式选项而返回完整 JSON 的网关。网关支持时，回放 envelope 会保留 response item id 与加密 reasoning。启用 `nativeWebSearch: true` 后，适配器会用 Responses `{ type: 'web_search' }` 取代本地 `web_search` 函数；Code Mode 即使只贡献 `run_code` 而没有本地搜索 binding，适配器仍会把托管搜索追加在该传输旁边。托管搜索由模型直接调用，绝不会进入 worker 生成的 `tools` SDK。

未提供重试策略时，该 GPT 路由还会重试干净的 `STREAM_CLOSED` Responses EOF：因为没有观察到终止事件，所以不完整请求不可能已经执行工具。显式的 `retryPolicy` 设置仍然具有最高优先级。

兼容中转站可能把可重试的上游流断错误作为终端 `response.failed` 事件返回，而不是直接关闭连接。适配器会把已知的 stream、connection、network 与 transport 错误码，以及明确说明流或上游错误可以安全重试的消息，归一化为 `TRANSPORT`；原始 provider code 会保留在诊断消息中。用量映射同时接受 Responses 标准的 `cached_tokens` 与常见中转站的 `prompt_cache_hit_tokens`，并保持缓存与未缓存 prompt token 分开计量。

没有摘要文本的 reasoning Item 在响应流式传输期间保持不可见。其 id 与加密内容保留在带位置的回放元数据中，后续请求因此可以恢复提供方推理，而不会生成空白 Think 行。一个响应最多可以包含 32 个未结束的 reasoning Item，或 32 个已结束但没有摘要文本的 reasoning Item；适配器还最多接受 32 个空文本、空工具参数或空 reasoning 摘要 delta 事件。超过任一固定安全上限都会以 `MALFORMED_RESPONSE` 快速失败，不会把中转站的空事件当作模型进度。若中转站先流式传输隐藏 reasoning，随后才在 `response.completed` 中给出可见输出，适配器会合并两部分，不丢失答案或其回放元数据。

## 插件兼容性

本包不是上游 DeepSeek-only 或 Chat Completions-only 插件的直接替代品。安装插件前，请检查 package/version、注入的 Cordis 服务与事件、工具 schema 以及适配器协议。依赖 `@deepseek-ai/dsh-llm-deepseek`、Chat Completions 请求字段、DeepSeek thinking 字段或以 `[DONE]` 结束的 Chat 流的插件，不应直接安装，除非它明确提供了兼容桥接。安装后，请在计划发布的每个模式中真实跑一次 smoke task。

## Model Experience

### GPT Responses route

#### What the model sees

GPT 会收到精简的工具指导、可移植的函数 Schema，以及 `function_call`/`function_call_output` 回放 Item。配置的网关支持 `web_search` 时，适配器还会暴露原生托管网络搜索；在 Code Mode 中，它位于 `run_code` 旁边，而不在生成的 SDK 内。

#### Token effect

串行工具调用与精简 Schema 投影会减少重复的工具说明，并避免在会话中携带提供方专用请求字段。

#### KV Cache effect

稳定的指令、工具顺序和回放 Item 结构让多轮请求及兼容网关之间的前缀保持确定。

## Known Limitations and Deferred Work

- 本包要求 GPT 网关兼容 Responses API，不会转换 Chat Completions 或 DeepSeek 专用请求。自定义网关必须实现上文所述的请求、工具、回放以及语义 SSE/JSON 响应结构。自定义路由的提供方原生搜索需要显式开启；网关不实现 `web_search` 时，该能力不可用。
