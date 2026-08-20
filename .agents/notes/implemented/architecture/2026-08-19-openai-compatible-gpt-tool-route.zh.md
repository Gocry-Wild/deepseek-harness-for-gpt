# Agent Note：GPT Responses 工具路由

状态：已实现

[English](2026-08-19-openai-compatible-gpt-tool-route.md) | 中文

## 问题

Harness 已经拥有与提供方无关的工具和会话，但 GPT 中转站在请求携带提供方专用字段时并不稳定。常见问题包括忽略工具、Schema 过于复杂、assistant/tool 回放断裂，以及按数组位置而不是 wire item id 聚合分片参数。

## 决策

`@deepseek-ai/dsh-llm-gpt` 是内置 GPT 适配器。它保留 Harness 插件 seam 与直接 fetch 传输，但只支持 OpenAI Responses API：

- 将函数 Schema 投影为可移植的精简 JSON-Schema，并显式设置 `strict: false`；
- 使用 `function_call` 与 `function_call_output` Item 稳定回放 Responses 输入；
- 默认串行工具调用，保持中转站行为可预测；
- 按 item id 聚合流式参数；
- 中转站支持时使用 Responses 原生网络搜索；
- 接受完整 JSON 响应和 Responses 语义 SSE 事件；
- 不包含 Chat Completions 序列化、`[DONE]` 解析器或 DeepSeek 协议字段。

提供方 id、base URL、Responses 路径、凭据引用、模型目录、推理默认值和能力开关仍然可以自定义。因此同一个适配器可以连接其他中转站或自托管 GPT Responses 网关，项目本身不会绑定任何中转站身份。

内置目录包含相互独立的 `gpt-5.6-luna` 与 `gpt-5.6-sol` 模型。`max` 是两个模型都可以声明的推理等级之一，绝不是第三个模型 id；[身份修复](../bug-fix/2026-08-19-gpt-model-identity-and-onboarding-state.md)会在配置、fixture 与 UI 中保持这两个维度分离。

OpenCode 风格工具策略按当前 GPT 路由注入，要求 GPT 在需要外部状态时使用工具、在需要当前信息时使用网络搜索、验证副作用、修正失败调用，并避免声称未验证的操作已经成功。原始 Harness Schema 仍是本地执行的权威；投影 Schema 只面向模型请求。

Responses translator 会把 `upstream_stream_break` 等中转站终端流错误映射为提供方无关的 `TRANSPORT` 重试码。若错误消息明确提到 stream 或上游连接并说明可以安全重试，适配器也会识别它，同时把原始 provider code 保留在诊断信息中。Responses 的 `cached_tokens` 与常见中转站的 `prompt_cache_hit_tokens` 用量字段都会生成互不重叠的 prompt token 分桶。

Responses 函数工具会退出隐式 strict 规范化，因为 Harness Schema 包含可选属性和 exact-one union。仅含 annotation 的 `json` 节点会保持无约束，不再错误变成字符串。对象 `oneOf` 分支会合并为一个面向模型的对象：共享 discriminator 常量合并为 enum，各分支专属字段保持可选，而未修改的 Harness Schema 继续负责本地精确校验。动态 Cordis 定义还会把空的可选 Host 或 Client 代码字符串视为未提供，因此网关补出的占位值不会把 Host-only Package 变成无效的 Client Package。

PTC 会把 Responses 托管搜索留在生成的 Code Mode SDK 之外。Code preset 不注册本地 `web_search` binding，GPT 序列化器则把托管搜索工具放在 `run_code` 旁边；因此没有另行配置 Exa 或 Perplexity provider 时，程序也不会经 `ctx.web` 分发搜索。配置 `nativeWebSearch: false` 的路由既不会获得这项 PTC 托管能力，也不会得到隐式网络 fallback。

Code Mode 会要求模型在复杂命令字符串包含混合引号时使用 `String.raw` 模板字面量。如果程序仍然无法通过 TypeScript 解析，错误会返回程序行号以及有界的源码和插入符片段，让模型下一步可以修复真实语法，而不只看到笼统的解析器消息。

系统身份会明确说明这是从 DeepSeek Harness 改造的 GPT 专注版本，并提醒上游插件不会自动兼容。安装插件前必须检查 package 版本、Cordis 服务／事件、工具 Schema 与协议假设。

## 替代方案

**保留 Chat Completions fallback。** 这会复制传输分支，并允许 GPT 请求悄悄回到造成兼容问题的协议。专注版本只接受 Responses 兼容网关；只支持 Chat 的中转站需要在核心项目之外提供独立桥接。

**把适配器绑定到一个中转站。** 固定中转站身份会阻止同一实现连接其他中转站或自托管网关。因此 provider 与 endpoint 保持可移植，同时仓库不写入任何中转地址或凭据。

**完整复制 OpenCode 的 provider SDK。** Harness 已经拥有会话、工具、Code Mode 和流式组装，这里只保留有价值的 Schema 投影、工具策略、按 item id 聚合、回放和 Responses 请求约定。

## 验证

GPT Responses 适配器已有包级传输／序列化测试、通过真实 HTTP/SSE 适配器验证的中转站终端错误恢复测试、四种 DSH 模式端到端测试、PTC 托管搜索位置与语法诊断覆盖，以及覆盖标准、极简、PTC、创造四种模式的 Luna 真实浏览器检查。创造模式检查会对一个 Host-only Package 完整执行 inspect、define、run、再次 inspect、stop 和最终 inspect。仓库不包含中转地址或凭据。

## 结果

基础 bundle 将 GPT 适配器作为唯一内置模型路由。旧 DeepSeek 与 pi-ai 模型包已经有意删除，因此新插件必须面向 `llm-gpt` 与 Responses 语义，而不能假定任一上游适配器仍然存在。
