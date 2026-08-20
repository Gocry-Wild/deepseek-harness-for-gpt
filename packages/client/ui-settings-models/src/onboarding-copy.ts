/** Durable settings namespace for product-wide GUI onboarding facts. */
export const WELCOME_NOTICE_SETTINGS_NAMESPACE = 'ui-onboarding'

/** Field storing the last welcome notice version the user acknowledged. */
export const WELCOME_NOTICE_ACK_FIELD = 'welcomeNoticeVersion'

/** Field storing the GPT setup version the user chose to defer. */
export const GPT_SETUP_DISMISSED_FIELD = 'gptSetupDismissedVersion'

/** Current GPT setup prompt version; bump only when it must be shown again. */
export const GPT_SETUP_VERSION = '2026-08-19.3'

/**
 * Bump only when the notice changes materially and every user should see it
 * again. The acknowledgement is compared for exact equality.
 */
export const WELCOME_NOTICE_VERSION = '2026-08-19.3'

/** Affiliate URL disclosed in the first-run support copy. */
export const MUZE_AFFILIATE_URL = 'https://api.muzeai.top/sign-up?aff=oEzd'

/** The complete editable welcome notice in both supported GUI locales. */
export const WELCOME_NOTICE_COPY = {
  zh: {
    title: '项目说明',
    body: 'DeepSeek Harness 是 DeepSeek 已开源的 Harness 项目。本项目是基于它改造的 DeepSeek Harness For GPT，主力适配 GPT 5.6 Luna 与 GPT 5.6 Sol 的 OpenAI Responses API。\n\n这次改造保留了 DSH 的一切皆插件、极简模式、PTC 模式和简洁上下文，并深度融合了 OpenCode 的工具调用与兼容性思路。内置网络搜索默认开启，工具调用、流式 Responses、思考等级和自定义 provider／中转站也都针对 GPT 做了适配。\n\n项目只支持 OpenAI Responses API，不支持 Chat Completions 或 DeepSeek 专用 API。作者在适配和测试过程中全程使用 Muze 中转站，实际使用体验不错，倍率也比较舒服。Muze 只是作者使用的中转站示例，不会绑定到项目。',
    supportBeforeLink: '如果项目对你有帮助，可以通过',
    supportLinkLabel: 'Muze 注册链接支持作者',
    supportAfterLink: '；链接包含 aff，作者会获得少量返佣，用于持续维护项目。',
    supportOnce: '这段支持说明只在首次启动的 provider 配置流程中出现一次。',
    continueLabel: '继续',
  },
  en: {
    title: 'Project Information',
    body: 'DeepSeek Harness is an open-source Harness project from DeepSeek. This project is its GPT-focused derivative, DeepSeek Harness For GPT, primarily adapting the OpenAI Responses API for GPT 5.6 Luna and GPT 5.6 Sol.\n\nThe adaptation preserves DSH\'s everything-as-a-plugin architecture, Minimal and PTC modes, and concise context, while deeply integrating OpenCode\'s tool-calling and compatibility ideas. Built-in web search is enabled by default, and tool calls, streamed Responses, reasoning levels, and custom providers/relays are adapted for GPT.\n\nOnly the OpenAI Responses API is supported; Chat Completions and DeepSeek-specific APIs are not supported. The author uses the Muze relay throughout adapter development and testing; the experience has been smooth and the pricing multiplier comfortable. Muze is only an example relay used by the author and is not a project lock-in.',
    supportBeforeLink: 'If this project helps, you can',
    supportLinkLabel: 'support the author through Muze',
    supportAfterLink: '; the link contains an affiliate tag, so the author receives a small commission to help maintain the project.',
    supportOnce: 'This support note appears only during the first-run provider setup flow.',
    continueLabel: 'Continue',
  },
} as const
