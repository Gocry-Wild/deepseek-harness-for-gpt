# Agent Note: 限制无摘要的 Responses reasoning Item

Status: implemented

[English](2026-08-19-bound-empty-responses-reasoning.md) | 中文

## 问题

兼容 Responses 的中转站可能无上限地发送 `response.output_item.added` 与 `response.output_item.done` 事件，而对应 reasoning Item 不含摘要文本。若把每个 Item 投影为空 reasoning 块，每个事件都会看似模型进度，流空闲看门狗会持续重新计时，会话日志不断增长，轮次则在没有文本、工具调用或终止事件的情况下保持运行。

reasoning Item 仍可能携带无状态续聊所需的 id 或 `encrypted_content`。丢弃全部无摘要 Item 虽可阻止可见洪泛，却会丢失提供方原生回放信息，或改变其相对于可见响应块的顺序。

如果转换器发射空分片，空文本、空工具参数与空 reasoning 摘要 delta 事件会以同样方式绕过看门狗。某些中转站还会先增量发送隐藏 reasoning，却把全部可见 Item 留到 `response.completed` 的完整输出中；此时只要把之前的隐藏 Item 视为增量输出，就会丢弃终止事件中的答案。

## 决定

GPT Responses 适配器在内部打开 reasoning Item，但只在收到摘要文本后发射 reasoning 块。已结束的无摘要 Item 不进入可见块序列。它的 id 与加密内容存入响应级 `hiddenReasoning` 元数据，并记录它之前的可见块数量，因此逐块回放元数据始终与已发射内容对齐。序列化器会在该位置重新插入加密 Item；仅当显式启用响应存储时，才把只有 id 的 Item 恢复为 Item 引用。

一个响应最多接受 32 个未结束的 reasoning Item、32 个已结束但没有摘要文本的 reasoning Item，以及 32 个空文本、空工具参数或空 reasoning 摘要 delta 事件。任一计数溢出都会成为 `MALFORMED_RESPONSE` 适配器错误。空 delta 既不会打开块，也不会产生分片。这些上限是固定的异常协议安全不变量，而不是部署调优项。只含隐藏 reasoning 的终止响应仍属于空响应，因为它没有模型可见回答或可执行工具调用。

若流在 `response.completed` 之前只包含隐藏 reasoning，转换器会把可回放的隐藏 Item 带入完整 payload 转换，并对终止输出中已有的 Item id 去重。终止答案、token 用量、引用、结束原因与隐藏回放位置随即共用完整 payload 路径。

## 已考虑的替代方案

**立即发射每个 reasoning Item。** 这能直接维持块对齐，却会让中转站的空事件绕过空闲超时，并把传输产物显示为空白 Think 行。

**丢弃全部无摘要 reasoning 元数据。** 这能保持 transcript（文本记录）整洁，却会阻止无状态加密 reasoning 回放，还可能删除提供方期望出现在后续工具调用之前的 Item。

**只增加流总时限。** 墙钟时限最终可以停止轮次，却无法阻止到期前的会话日志增长，而且会把异常输出 Item 洪泛与合法的长时间 reasoning 流混为一谈。

## 验证

适配器转换测试覆盖带对齐回放元数据的不可见加密 reasoning、流式摘要文本只产生一次可见开始事件、超过各项固定上限的第一个 Item 立即失败、完整 JSON payload 溢出、空 delta 抑制，以及隐藏 reasoning 前缀后接终止完整输出。序列化测试保持多个隐藏 Item 位于可见块位置零或非零处。捕获到的故障模式在一个模型步骤中包含 2,514 个空开始事件和 2,513 个空结束事件；回归 fixture（测试前置数据）无需真实中转站即可到达相同的结构性故障。

## 影响

空 reasoning 与空 delta 传输事件不再渲染，也无法让异常流无限保持活跃。合法文本、工具参数和 reasoning 摘要继续增量流式传输，提供方原生加密 reasoning 仍可回放，且无需增加空内容块。把大量无摘要 reasoning Item 或空 delta 当作私有流式方言的中转站会在 32 个事件后显式失败，必须提供兼容 Responses 的 Item 与 delta 语义。
