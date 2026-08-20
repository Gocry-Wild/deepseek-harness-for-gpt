# 配置模型

[English](providers.md) | 中文

本指南假定你已按照[根 README](../../../README.md#run)启动 Web UI。模型变更会在下一次请求时生效，不需要重启服务器。

## 配置 GPT

打开**设置 → 模型**。GPT 卡片提供 API 密钥和可选的 API 地址字段；输入 OpenAI 兼容端点的凭据并保存。

![模型页：GPT 卡片，以及添加提供方与添加自定义提供方两个入口](providers-models-page.zh.png)

密钥是只写的。保存后，页面只会收到脱敏描述符，永远不会收到明文密钥。密钥存储在 `$DSH_HOME/.credentials.yaml` 中，settings 只保留它的凭据引用。

## 自定义 Responses 路由

内置适配器只说 OpenAI Responses API。对于中转站或自建 GPT 兼容网关，请编辑 `$DSH_HOME/settings.yaml` 中的 `llm-gpt` 分节：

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

`provider`、`baseURL`、`responsesPath`、凭据、模型 ID、推理默认值、重试策略和托管搜索设置都可以独立配置。路由必须返回 Responses JSON 或语义化 SSE 事件；Chat Completions 响应不会被适配，也不会静默重试。

## 选择模型

已配置的提供方会出现在模型选择器中。选择模型也会将其设为新会话的默认值。已发送过请求的会话会保留自身日志中记录的模型。

如果已保存默认值指向已删除的提供方，输入框会显示**选择模型**，并在选择其他模型前阻止输入。

## 排错

- **`MISSING_CREDENTIAL`**：通过模型页存储提供方密钥，或提供被引用的环境变量。
- **`UNKNOWN_MODEL`**：选择已配置的模型，或向自定义提供方添加缺失的模型。
- **网关返回 Chat Completions JSON**：将路由指向它的 Responses 端点，或更换为提供 Responses 语义的网关；此适配器不会转换 Chat Completions。

## 进阶配置

自动生成的[插件配置目录](../../config-catalog.md)列出所有受支持的字段与默认值。[`dsh-llm-gpt`](../../../packages/llm/llm-gpt/README.md) 参考文档覆盖内置 GPT Responses-only 路由。
