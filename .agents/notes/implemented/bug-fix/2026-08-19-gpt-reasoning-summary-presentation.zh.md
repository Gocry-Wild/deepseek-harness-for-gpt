# Agent Note: 保留并渲染 GPT 推理摘要分段

Status: implemented

[English](2026-08-19-gpt-reasoning-summary-presentation.md) | 中文

## 问题

OpenAI Responses 可以为同一个 reasoning item 输出多个 summary part。GPT 适配器在完整响应中无分隔地拼接这些 part，流式处理时又忽略 `summary_index`，于是会产生 `**Inspecting****Planning**` 这样的文本。Think 行随后把这段 Markdown 源码当作纯文本塞进固定的单行横向滚动区。用户因此会看到星号，而且多个语义摘要被压在一行里。

折叠侧栏标记还存在相关的几何缺陷：新的 GPT path 继续使用旧宽形 logo 的 view box 和不相等的 SVG 尺寸，因此 24px 标记在方形 rail control 内看起来被纵向压扁。

## 决策

GPT Responses translator 会保留 reasoning summary 的边界。完整 payload 的多个 part 用空行连接。流式 `response.reasoning_summary_text` 事件依据 `summary_index` 插入同样的段落边界，`.done` 事件只补充尚未通过 delta 收到的文本。Replay 继续把所得 Markdown 源码保存在已有 reasoning block 中；不增加 session event 或持久格式。

`ReasoningRow` 的折叠内容和展开内容都通过共享的不可信内容 `MarkdownText` 管线渲染。折叠面是最多三行的纵向视口：实时输出跟随下边缘，结算后回到顶部。展开会用普通页面流中的完整 Markdown 替换该视口，且不会自动滚动阅读面。因此 strong 标记会成为语义化 `<strong>`，不再显示原始 `**`；GPT 的多个 summary part 也会保持为独立段落。

`GptLogo` 使用相等的宽高和方形 `0 0 24 24` 坐标系。折叠 rail 会在这个方形产品标记与面板操作图标之间切换，不拉伸任一图形。

本决策取代历史上的[单行横向跟随器](../../archived/feature/2026-08-02-web-thinking-tail-scroll.md)；那条实现级理由不再拥有当前行为。

## 替代方案

**渲染前移除 Markdown 标点。** 正则可以隐藏简单星号，但会破坏强调语义、错误处理尚未完成的流式语法，并重复已有的安全 Markdown parser。

**保留单行，只在 summary part 之间插入空格。** 这能去掉最明显的拼接痕迹，却仍会把不同 GPT 摘要压成难读的 ticker，也无法让标题、代码或列表得到语义渲染。

**自动滚动展开正文。** 展开正文是阅读面；新 delta 到达时强制移动会干扰用户阅读早先内容，因此只有受限的折叠视口会跟随输出。

## 验证

适配器测试覆盖完整响应和流式多分段摘要，包括 delta 与 done 去重。Client 测试覆盖 Markdown 渲染、段落分隔、纵向尾部跟随、结算复位和展开行为。图标及侧栏快照固定方形 logo 尺寸和 rail class。

## 结果

可见 Think 摘要现在遵循 Responses 语义，不再按字节直接拼接。折叠态的渲染成本受限，展开后仍可读取完整源码，也不会有意暴露原始 Markdown 控制标记。省略 `summary_index` 的 provider 仍可兼容，但适配器无法恢复 wire 未标识的边界。
