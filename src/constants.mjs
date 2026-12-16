/**
 * 脚本和模块共用的显示名称与拦截地址。
 */

/** 配置文件、脚本和设备存储共用的标识。 */
export const MODULE_ID = "SiriZhiLian";
export const DISPLAY_NAME = "Siri 智联";
/** 版本号：打包时由 esbuild 换成 package.json 里的值（见 bundle-options.mjs）；直接运行源码（测试、本地预览）时没有，面板里显示「开发版」 */
export const VERSION = typeof __SIRI_ZHILIAN_VERSION__ === "undefined" ? "" : __SIRI_ZHILIAN_VERSION__;

/** 每次请求新带入的图片总量，按原文件字节数计算。 */
export const MAX_INPUT_IMAGE_BYTES = 18_000_000;

/** Siri 对话接口所在的主机 */
export const SIRI_HOST = "prod-yabuli.qianwen.com";
/** 账号信息接口所在的主机（设置页里显示的账号名从这里来） */
export const OAUTH_HOST = "oauth2-open.qianwen.com";
/** 千问生成图片后存放的主机。生成的图片也放在它名下，客户端对这个主机最放心 */
export const IMAGE_HOST = "yabuli-sh-prod.oss-cn-shanghai.aliyuncs.com";
/** 本地图片的路径前缀。真实的千问图片在 .../final/日期/ 下，不会和这里冲突 */
export const IMAGE_PATH = "/yabuli/image-generation/prod/final/siri-zhilian/";

/** iOS 设置里「千问 > 反馈与申诉」打开的页面。打开它会直接跳到设置面板 */
export const ENTRY_PATH = "/gateway/oauth/banned";
/** 设置面板的地址前缀。放在账号接口所在的主机下，那个主机本来就在 MITM 名单里 */
export const PANEL_PATH = "/siri-zhilian/";

/** 请求模型服务时带的 User-Agent（有些中转会拦截默认的 Surge UA） */
export const USER_AGENT = `${MODULE_ID}/1.0 (Surge)`;

const escapeHost = host => host.replaceAll(".", String.raw`\.`);
const escapePath = path => path.replaceAll("/", String.raw`\/`);

/** http-request 脚本的 pattern（Surge 用逗号分隔参数，所以里面不能出现逗号） */
export const PATTERNS = {
	/** 第一次提问发往 /v1/sessions/responses，追问发往 /v1/sessions/<会话号>/responses */
	request: String.raw`^https:\/\/${escapeHost(SIRI_HOST)}\/v1\/sessions\/(?:[\w-]+\/)?responses(?:\?.*)?$`,
	account: String.raw`^https:\/\/${escapeHost(OAUTH_HOST)}\/gateway\/oauth2\/me(?:\?.*)?$`,
	web: String.raw`^https:\/\/${escapeHost(OAUTH_HOST)}(?:${escapePath(ENTRY_PATH)}(?:\?.*)?|${escapePath(PANEL_PATH)}.*)$`,
	image: String.raw`^https:\/\/${escapeHost(IMAGE_HOST)}${escapePath(IMAGE_PATH)}[0-9a-f]+\.(?:png|jpg|webp|gif)(?:\?.*)?$`,
};
