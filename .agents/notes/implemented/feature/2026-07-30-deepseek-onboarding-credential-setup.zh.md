# Agent Note: GPT 官方首次使用提供方配置

Status: implemented

[English](2026-07-30-deepseek-onboarding-credential-setup.md) | 中文

## 问题

[web 配置平面](../architecture/2026-07-30-web-config-plane.md)让提供方设置与凭据可以实时编辑，但首次使用的用户仍会进入空白对话 Hero；当随产品提供的 `gpt-compatible` 路由缺少凭据时，界面没有给出可采取操作的说明。Models 页能修复该状态，但要求用户自行发现这个入口会削弱首次使用引导。对于中转站用户，若无法在同一流程中填写端点，只有密钥仍不足以建立连接。界面不得混淆凭据缺失与适配器缺失：浏览器可以编辑现有 `llm-gpt` profile，却无法动态挂载该插件。

## 决策

**Models 与首次使用引导共享同一个就绪状态投影。**`ui-settings-models` 维护一个 store，把 `llm.providers({})`、脱敏后的 `settings.describe({})` 和批量调用的 `credentials.describe({refs})` 联接为同一份状态。首次使用投影选取由 `llm-gpt` namespace 与空 settings path 持有的 `gpt-compatible` 可配置提供方条目，读取生效的 `apiKeyEnv`，并检查对应的凭据描述符。同 provider id 但没有匹配可配置提供方声明的存活路由，在首次使用引导中视为适配器缺失。通过进程环境提供的凭据若已配置，则判定为就绪并保持只读。

**设置外壳只贡献排序，不持有提供方策略。** `ui-settings` 声明一个根作用域的 `settings.onboarding` list slot，并在当前界面为空白 Hero 时，每次只挂载一个有序步骤。当前注册方会收到 `complete()` 和私有 `openSection(id)` 回调；完成当前步骤后，所有权转交给下一项。`ui-settings-models` 通过 `slots.inject()` 注册 GPT 步骤、排在它之前的欢迎声明及 Models 分区，因此所有贡献都跟随同一个 client Cordis 插件的生命周期，两个弹窗也无法堆叠。它们的共用展示由[共用弹窗引导决策](2026-08-13-shared-modal-product-onboarding.md)持有。

**首次使用弹窗行内渲染既有提供方编辑器。** 适配器已挂载且处于活跃状态，其引用可解析、可写但尚未配置时，`ProviderEditor` 会以仅设置模式渲染在共用引导弹窗中。该模式显示密码输入框与 API 地址，不显示模型目录。新 profile 默认填入 `https://api.openai.com/v1`；已有 profile 显示它保存的端点，两种值都可以清空或改成中转站基础地址。旁边的文案会说明不支持 Chat Completions 与 DeepSeek 专用端点。组件通过 `settings.mutate` 写入端点变更，通过 `credentials.set({ref, value})` 写入密钥，secret 不进入 settings。「稍后配置」会写入精确的 `ui-onboarding.gptSetupDismissedVersion`，所以同一设置版本不会在下次启动时再次出现。该持久化推迟由[模型身份与引导状态修复](../bug-fix/2026-08-19-gpt-model-identity-and-onboarding-state.md)持有。适配器缺失时仍跳过，因为浏览器不能挂载缺失的 Cordis 插件。

**不可用状态不会占住产品。** 可配置提供方条目缺失、路由不活跃、初始联接失败、部署只读或设置／凭据能力无法解析时，都会直接完成而不渲染该步骤，因为首次使用引导无法修复这些状态。Models 页仍是部署诊断与重试界面。共享联接会在提供方设置旁读取既有 `ui-onboarding` namespace 中的版本化推迟状态。设置、凭据、提供方拓扑和连接失效事件都会刷新该联接，因此外部凭据更新或成功推迟无需重新加载页面即可完成已打开的步骤。

## 曾考虑的替代方案

**为首次使用引导单设 store 与就绪状态 RPC 调用序列**：不予采用，因为这会在 Models 页之外，再建立一套客户端解释，用于判定提供方身份、设置路径、secret 槽位的伴随信息、凭据引用及失效事件顺序。

**在首次使用引导中单独实现提供方表单**：不予采用，因为这会复制 Models 编辑器的端点与 secret 草稿、校验、错误、按路径寻址的 settings 变更和已配置状态收敛。弹窗改为以受限模式渲染既有 `ProviderEditor`。

**只显示 API 密钥，把端点留在 Models 页**：不予采用，因为自定义中转站的密钥无法在适配器仍指向 OpenAI 公共端点时产生可用路由。首次使用流程会把两项必要连接信息放在一起。

**把 API key 写入提供方设置**：不予采用，因为字面量 secret 会进入设置变更路径，而整个分节替换无法安全重建脱敏值。凭据存储已经是产品 seam，并能立即发出失效事件。

**`llm-gpt` 缺失时仍显示浮层**：不予采用，因为浏览器导航没有任何受支持的操作可以挂载缺失的 Cordis 插件。

## 后果

有序流程从产品声明页开始，无需重启即可进入行内 GPT 连接表单：无密钥浏览器测试在隔离的 harness 家目录下启动真实 Web 组合，验证默认公共端点，验证「稍后配置」能跨重新加载持久化，再通过清除该版本化状态恢复弹窗，把端点存入 `settings.yaml`，把生成的密钥存入 `.credentials.yaml`，验证密钥未进入 DOM、ARIA 或浏览器控制台输出，并确认普通 Models 页面报告已配置。React 测试固化了端点替换、持久化推迟及其失败路径、受管文件凭据与进程环境凭据、提供方与能力缺失、外部失效和协调器移交。该流程保留配置平面按路径寻址的 settings 写入与独立凭据存储，不另加局部 secret 处理或整节替换。
