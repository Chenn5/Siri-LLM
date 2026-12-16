import { DEFAULT_ACCOUNT_TEXT } from "./config.mjs";
import { DEFAULT_PROVIDER, PROVIDERS } from "./providers.mjs";

/**
 * 官方服务商的「密钥 + 模型名」两个参数。
 * @param {string} id PROVIDERS 里的名称
 * @returns {{name:string,value:string,desc:string[]}[]} 两个参数的定义
 */
const official = id => {
	const { arg, label, model } = PROVIDERS[id];
	return [
		{ name: `${arg}Key`, value: "", desc: [`[${label}] 密钥`, "在官方开发者平台创建，网页版的订阅登录不能用。"] },
		{ name: `${arg}Model`, value: model, desc: [`[${label}] 模型名称`, "改成你的账号能用的模型。"] },
	];
};

/** 开关类参数的取值：1 开 0 关（Stash 的覆写参数里做成开关） */
export const ON_OFF = ["1", "0"];

/**
 * 模块参数表：名称、默认值、说明（desc 数组的每一项占一行）。
 * Surge 的 #!arguments、#!arguments-desc，Loon 的 [Argument]，Stash 的 arguments，还有各脚本的 argument 都由它生成，不会和代码对不上。
 * options 是只能从几个值里选的参数（Loon 里做成下拉，Stash 里做成单选列表或开关）。
 */
export const ARGUMENTS = [
	{
		name: "Provider",
		value: DEFAULT_PROVIDER,
		options: Object.keys(PROVIDERS),
		desc: ["[对话] 现在用哪一家", "    ├ grok: Grok（xAI）", "    ├ claude: Claude（Anthropic）", "    ├ openai: ChatGPT（OpenAI）", "    ├ gemini: Gemini（Google）", "    ├ deepseek: DeepSeek", "    └ relay: 普通中转（OpenAI 兼容）", "想换一家，只改这一项。"],
	},
	...["grok", "claude", "openai", "gemini", "deepseek"].flatMap(official),
	{ name: "OpenAIFormat", value: "responses", options: ["responses", "openai"], desc: ["[ChatGPT] 对话接口", "    ├ responses: Responses（推荐，支持 Astra 调用绘图工具）", "    └ openai: Chat Completions"] },
	{ name: "RelayURL", value: "", desc: ["[中转] 地址", "写到 /v1 为止，例如 https://example.com/v1。", "只写域名时会自动补上 /v1。"] },
	{ name: "RelayKey", value: "", desc: ["[中转] 密钥", "自己搭的中转不需要密钥时可以留空。"] },
	{ name: "RelayModel", value: "", desc: ["[中转] 模型名称", "按中转给的名称填写，必填。"] },
	{ name: "RelayFormat", value: "openai", options: ["openai", "responses", "anthropic"], desc: ["[中转] 接口格式", "    ├ openai: OpenAI 格式（绝大多数中转）", "    ├ responses: OpenAI Responses", "    └ anthropic: Claude 格式", "不确定就保持 openai。"] },
	{ name: "WebSearch", value: "off", options: ["off", "auto", "required"], desc: ["[对话] 联网搜索（Responses）", "    ├ off: 关闭", "    ├ auto: 自动，由模型决定是否搜索", "    └ required: 强制搜索，未完成搜索时提示失败", "搜索可能单独计费。"] },
	{
		name: "ImageProvider",
		value: "",
		desc: ["[画图] 用哪一家画图", "    ├ grok", "    ├ openai", "    ├ gemini", "    └ relay: 用上面中转的地址和密钥", "留空表示不画图。", "密钥用上面对应那一家的。", "对话模型需要支持工具调用。"],
	},
	{ name: "ImageModel", value: "", desc: ["[画图] 模型名称", "留空用默认。用 relay 画图时必填。"] },
	{ name: "ImageFormat", value: "default", options: ["default", "jpeg", "png", "webp", "gif"], desc: ["[画图] 输出格式", "    ├ default: 服务商默认，GPT Image 2.6 可按需生成动图", "    ├ jpeg: JPEG", "    ├ png: PNG", "    ├ webp: WebP", "    └ gif: GIF 动图"] },
	{ name: "ImageFrameCount", value: "9", desc: ["[画图] GIF 帧数", "2 到 16 帧，默认 9 帧。"] },
	{ name: "ImageFrameDurationMs", value: "200", desc: ["[画图] GIF 每帧时长（毫秒）", "20 到 2000 毫秒，默认 200 毫秒。"] },
	{ name: "ImageQuality", value: "auto", options: ["auto", "low", "medium", "high"], desc: ["[画图] 生成质量", "    ├ auto: 自动", "    ├ low: 低", "    ├ medium: 中", "    └ high: 高"] },
	{ name: "ImageSize", value: "auto", desc: ["[画图] 图片尺寸", "auto 或宽x高，例如 1536x1024。可用尺寸由绘图模型决定。"] },
	{ name: "ImageCompression", value: "", desc: ["[画图] JPEG / WebP 压缩参数", "0 到 100，留空按服务商默认值。PNG 和 GIF 不带此参数。"] },
	{ name: "SystemPrompt", value: "", desc: ["[通用] 系统提示词", "留空用内置的。", "里面不要出现英文双引号。"] },
	{ name: "ComposePrompt", value: "", desc: ["[创作] 系统提示词", "写作工具里的「撰写」用。留空用内置的。", "里面不要出现英文双引号。", "输出格式的要求（正文加三条修改建议）会自动附在后面，不用写。"] },
	{ name: "VisionPrompt", value: "", desc: ["[视觉智能] 系统提示词", "相机识图用。留空用内置的。", "里面不要出现英文双引号。"] },
	{ name: "MaxTokens", value: "", desc: ["[通用] 回答最多多少 token", "留空由服务商决定（Claude 默认 16000）。"] },
	{ name: "Timeout", value: "60", desc: ["[通用] 最多等多少秒", "要等模型写完才会显示，画图更慢。", "范围 10 到 110，默认 60。"] },
	{ name: "Policy", value: "", desc: ["[通用] 请求模型时走哪个策略", "留空按你的规则自动选。", "连不上时，填你的代理策略组名称。"] },
	{
		name: "AccountText",
		value: DEFAULT_ACCOUNT_TEXT,
		desc: ["[设置页] 账号名处显示的文字", "可以用：{provider} 服务商、{model} 模型名、{balance} 余额。", "用「 · 」隔开成几段，哪一段的内容是空的，这一段就不显示。", "目前只有 DeepSeek 能查余额。"],
	},
	{ name: "EnableChat", value: "1", options: ON_OFF, desc: ["[接管] Siri 对话", "    ├ 1: 用你的模型回答（默认）", "    └ 0: 原样交给千问"] },
	{ name: "EnableCompose", value: "1", options: ON_OFF, desc: ["[接管] 写作工具里的「撰写」", "    ├ 1: 用你的模型来写（默认）", "    └ 0: 原样交给千问"] },
	{ name: "EnableVision", value: "1", options: ON_OFF, desc: ["[接管] 视觉智能（相机识图）", "    ├ 1: 用你的模型识图（默认），模型必须能识图", "    └ 0: 原样交给千问"] },
	{ name: "EnableAccount", value: "1", options: ON_OFF, desc: ["[接管] 设置页里的账号名", "    ├ 1: 显示「模型名 · 余额」（默认）", "    └ 0: 显示千问原来的账号"] },
	{ name: "BlockFallback", value: "1", options: ON_OFF, desc: ["[隐私] 禁止异常回退千问", "    ├ 1: 无法解析或脚本出错时在本机拦截（默认）", "    └ 0: 允许异常时原样交给千问"] },
	{ name: "CloudImages", value: "1", options: ON_OFF, desc: ["[隐私] 云端图片存储", "    ├ 1: 截图版通过 Responses 保存图片会话并支持追问（默认）", "    └ 0: 识图时请求不保存，停用云端追问"] },
	{ name: "LogLevel", value: "WARN", options: ["OFF", "ERROR", "WARN", "INFO", "DEBUG", "ALL"], desc: ["[调试] 日志等级", "    ├ OFF: 关闭", "    ├ ERROR: 只记录错误", "    ├ WARN: 警告及以上（默认）", "    ├ INFO: 信息及以上", "    ├ DEBUG: 调试", "    └ ALL: 全部"] },
];
