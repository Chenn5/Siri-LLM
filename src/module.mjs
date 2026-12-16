import { ARGUMENTS, ON_OFF } from "./arguments.mjs";
import { DISPLAY_NAME, ENTRY_PATH, IMAGE_HOST, MAX_INPUT_IMAGE_BYTES, MODULE_ID, OAUTH_HOST, PATTERNS, SIRI_HOST } from "./constants.mjs";

const AUTHOR = "baby, Chenn5";
const HOMEPAGE = "https://github.com/Chenn5/Siri-LLM";
const HOSTS = [SIRI_HOST, OAUTH_HOST, IMAGE_HOST];
/** iOS 设置里「千问 > 反馈与申诉」打开的地址，会直接跳到设置面板（Stash 磁贴点一下就到） */
const ENTRY_URL = `https://${OAUTH_HOST}${ENTRY_PATH}`;
const PANEL_TIMEOUT = 30;
/** 图片转为 Base64 后每 3 字节占 4 个字符，另留 2 MB 给文字、JSON 和转义。 */
const REQUEST_BODY_BYTES = Math.ceil(MAX_INPUT_IMAGE_BYTES / 3) * 4 + 2_000_000;
/** 保留面板原有的 256 KiB 提交额度，另计加密封装及 Base64。 */
const PANEL_BODY_BYTES = 350_000;

/** 四个拦截点。body 是要读的请求体上限（字节），binary 是返回字节，timeout 单位秒，logOnly 是只要日志等级一个参数，wait 是 Quantumult X 要等请求体到齐，tag 是 Loon 里显示的名字 */
const HOOKS = [
	{ name: "request", pattern: PATTERNS.request, body: REQUEST_BODY_BYTES, timeout: 120, wait: true, tag: "对话" },
	{ name: "account", pattern: PATTERNS.account, timeout: 30, tag: "账号名" },
	{ name: "image", pattern: PATTERNS.image, binary: true, timeout: 30, logOnly: true, tag: "本地图片" },
	{ name: "web", pattern: PATTERNS.web, body: PANEL_BODY_BYTES, timeout: 70, wait: true, tag: "设置面板" },
];

const WHAT = "把 Siri 的通用问答和画图改成用你自己的大模型，写作工具和视觉智能也一并接管，每一项都能单独开关。";
const MODELS = "支持 Grok / Claude / ChatGPT / Gemini / DeepSeek 和 OpenAI 兼容中转，设置面板里还能添加自己的服务商。";

/** 脚本的地址：给了前缀就是网址，没给就是文件名（和模块放在同一个目录里用） */
const scriptUrl = (scriptBase, version) => name => {
	const file = `${MODULE_ID}.${name}.js`;
	if (!scriptBase) return file;
	const url = `${scriptBase.replace(/\/+$/, "")}/${file}`;
	return version ? `${url}?v=${version}` : url;
};

/** 图标地址：脚本前缀末尾的 /dist 换成 /docs/icon.png；前缀不是这个形状（或没给）就没有图标 */
const iconUrl = scriptBase => (/\/dist\/*$/.test(scriptBase) ? scriptBase.replace(/\/dist\/*$/, "/docs/icon.png") : "");

/**
 * 生成 Shadowrocket / Surge 模块（.sgmodule）。主版由脚本按图片原始字节数限额，4 MiB 对照版复用 2.0 的请求体上限。
 * @param {{version:string,date:string,scriptBase?:string,requestLimit?:number,displayName?:string,screen?:boolean}} options
 *   scriptBase 为空时脚本用相对路径（模块和脚本放在 Surge 配置目录里用）；填网址前缀时脚本从网上下载。
 * @returns {string} 模块文件内容
 */
export function renderModule({ version, date, scriptBase = "", requestLimit = -1, displayName = DISPLAY_NAME, screen = false }) {
	const at = scriptUrl(scriptBase, version);
	const icon = iconUrl(scriptBase);
	const argument = ARGUMENTS.map(({ name }) => `${name}="{{{${name}}}}"`).join("&");
	const defaults = ARGUMENTS.map(({ name, value }) => `${name}:"${value}"`).join(",");
	const descriptions = ARGUMENTS.map(({ name, desc }) => `${name}: ${desc.join("\\n")}`).join("\\n\\n");
	const scripts = HOOKS.map(({ name, pattern, body, binary, timeout, logOnly }) => {
		const maxSize = name === "request" ? requestLimit : body;
		const asBytes = binary || (screen && name === "request");
		const options = ["type=http-request", `pattern=${pattern}`, ...(body ? ["requires-body=1", `max-size=${maxSize}`] : []), ...(asBytes ? ["binary-body-mode=1"] : []), `timeout=${timeout}`, "engine=webview", `script-path=${at(name)}`];
		const edition = screen && name === "request" ? 'ScreenCloud="1"&' : "";
		return `${MODULE_ID}.${name} = ${options.join(", ")}, argument=${edition}${logOnly ? 'LogLevel="{{{LogLevel}}}"' : argument}`;
	});
	return [
		`#!name = ${displayName}`,
		screen ? "#!desc = 截图版默认通过 Responses 在服务商处保存图片会话。可在面板「设置」里关闭存储或请求删除。重新唤起 Siri 后，说「问千问，刚才那张图……」继续追问。历史输入可能计费。每次图片合计最多 18 MB。与智联主版共用面板设置，只启用一个版本。"
			: `#!desc = ${WHAT}\\n${MODELS}\\n密钥和模型名可以在模块参数里填，也可以在设置面板里改：iOS 设置 > 千问 > 反馈与申诉。\\n状态看 Surge 的面板。`,
		`#!author = ${AUTHOR}`,
		"#!category = AI",
		`#!date = ${date}`,
		...(icon ? [`#!icon = ${icon}`] : []),
		`#!version = ${version}`,
		`#!arguments = ${defaults}`,
		`#!arguments-desc = ${descriptions}\\n`,
		"",
		"[Script]",
		...scripts,
		`${MODULE_ID}.panel = type=generic, timeout=${PANEL_TIMEOUT}, engine=webview, script-path=${at("panel")}, argument=${argument}`,
		"",
		"[Panel]",
		`${MODULE_ID} = script-name=${MODULE_ID}.panel, title="${DISPLAY_NAME}", content="点面板上的刷新按钮，测试模型是否连通", style=info, update-interval=1`,
		"",
		"[MITM]",
		`hostname = %APPEND% ${HOSTS.join(", ")}`,
		"",
	].join("\n");
}

/** Loon 的参数标题和说明里不能有英文逗号 */
const loonText = text => text.replaceAll(",", "，");

/** 说明的每一行去掉树形符号，接成一句：行尾没有标点的，下一行前面补「；」 */
const joinNote = lines => lines.map(line => line.replace(/^\s*[├└]\s*/, "")).reduce((text, line) => text + (text && !/[。！？；]$/.test(text) ? "；" : "") + line, "");

/** 一条 Loon 插件参数：只能选几个值的做成下拉（第一个是默认值），其余是输入框；标题取说明的第一行 */
function loonArgument({ name, value, options, desc }) {
	const control = options ? `select,${[value, ...options.filter(option => option !== value)].map(option => `"${option}"`).join(",")}` : `input,"${value}"`;
	const note = joinNote(desc.slice(1));
	return `${name} = ${control},tag=${loonText(desc[0])}${note ? `,desc=${loonText(note)}` : ""}`;
}

/**
 * 生成 Loon 插件（.lpx）的文本。没有面板：Loon 没有能显示脚本内容的面板。
 * @param {{date:string,scriptBase?:string}} options date 是 YYYY-MM-DD HH:mm:ss；scriptBase 同 renderModule
 * @returns {string} 插件文件内容
 */
export function renderLoon({ date, scriptBase = "" }) {
	const at = scriptUrl(scriptBase);
	const icon = iconUrl(scriptBase);
	const names = ARGUMENTS.map(({ name }) => name);
	const scripts = HOOKS.map(({ name, pattern, body, binary, timeout, logOnly, tag }) => {
		const options = [`script-path=${at(name)}`, ...(body ? ["requires-body=true"] : []), ...(binary ? ["binary-body-mode=true"] : []), `timeout=${timeout}`, `tag=${DISPLAY_NAME} · ${tag}`, `argument={${logOnly ? "LogLevel" : names.join(",")}}`];
		return `http-request ${pattern} ${options.join(", ")}`;
	});
	return [
		`#!name=${DISPLAY_NAME}`,
		`#!desc=${WHAT}${MODELS}密钥和模型名可以在插件参数里填，也可以在设置面板里改：iOS 设置 > 千问 > 反馈与申诉。`,
		`#!author=${AUTHOR}`,
		"#!tag=AI",
		"#!system=ios",
		"#!loon_version=3.5.1(978)",
		`#!homepage=${HOMEPAGE}`,
		...(icon ? [`#!icon=${icon}`] : []),
		`#!date=${date}`,
		"",
		"[Argument]",
		...ARGUMENTS.map(loonArgument),
		"",
		"[Script]",
		...scripts,
		"",
		"[MitM]",
		`hostname = ${HOSTS.join(", ")}`,
		"",
	].join("\n");
}

/**
 * 生成 Quantumult X 重写（.quanx.conf）的文本，给「远程重写」引用：只有规则和 hostname 行，不能带 [rewrite_local] / [mitm] 段头。没有参数、没有面板：设置都在网页设置面板里改。
 * 需要请求体的用 script-analyze-echo-response（它会等请求体），其余用 script-echo-response。
 * @param {{scriptBase?:string}} options scriptBase 同 renderModule
 * @returns {string} 重写文件内容
 */
export function renderQuanX({ scriptBase = "" }) {
	const at = scriptUrl(scriptBase);
	return [...HOOKS.map(({ name, pattern, wait }) => `${pattern} url ${wait ? "script-analyze-echo-response" : "script-echo-response"} ${at(name)}`), "", `hostname = ${HOSTS.join(", ")}`, ""].join("\n");
}

/** YAML 的单引号字符串：里面的单引号写两个 */
const yamlText = text => `'${text.replaceAll("'", "''")}'`;

/** 说明里列选项的行（├ 值: 文字），取出值和文字，「（默认）」不要 */
const CHOICE = /^\s*[├└]\s*([^\s:]+):\s*(.+)$/;
const choiceOf = line => {
	const found = CHOICE.exec(line);
	return found && [found[1], found[2].replace("（默认）", "")];
};

/** 一条 Stash 覆写参数：1 / 0 的做成开关，能选几个值的做成单选列表，其余是输入框；标题取说明的第一行 */
function stashArgument({ name, value, options, desc }) {
	const choices = new Map(desc.map(choiceOf).filter(Boolean));
	const kind = !options ? "input" : options.join() === ON_OFF.join() ? "switch" : "select";
	const lines = desc.slice(1);
	const note = kind === "switch" ? [...choices].map(([key, text]) => `${key === ON_OFF[0] ? "开启" : "关闭"}：${text}`).join("；") : joinNote(kind === "select" ? lines.filter(line => !choiceOf(line)) : lines);
	return [
		`  ${name}:`,
		`    type: ${kind}`,
		`    title: ${yamlText(desc[0])}`,
		...(note ? [`    description: ${yamlText(note)}`] : []),
		...(kind === "switch" ? [`    default: ${value === ON_OFF[0]}`] : value ? [`    default: ${yamlText(value)}`] : []),
		...(kind === "select" ? ["    options:", ...options.flatMap(option => [`      - value: ${yamlText(option)}`, ...(choices.has(option) ? [`        label: ${yamlText(choices.get(option))}`] : [])])] : []),
	];
}

/** 脚本的 argument：Stash 把每个 ${args.X|json} 换成参数的 JSON 值，脚本拿到的是一段 JSON 文本 */
const stashJson = names => yamlText(`{${names.map(name => `"${name}":\${args.${name}|json}`).join(",")}}`);

/**
 * 生成 Stash 覆写（.stoverride）的文本。覆写参数（Stash 5.0 起）和网页设置面板各能改一份；首页磁贴显示状态，点一下打开设置面板。
 * @param {{version:string,date:string,scriptBase?:string}} options date 只取日期；scriptBase 同 renderModule
 * @returns {string} 覆写文件内容
 */
export function renderStash({ version, date, scriptBase = "" }) {
	const at = scriptUrl(scriptBase);
	const icon = iconUrl(scriptBase);
	const names = ARGUMENTS.map(({ name }) => name);
	const scripts = HOOKS.flatMap(({ name, pattern, body, binary, timeout, logOnly }) => [
		`    - match: ${yamlText(pattern)}`,
		`      name: ${MODULE_ID}.${name}`,
		"      type: request",
		...(body ? ["      require-body: true", `      max-size: ${body}`] : []),
		...(binary ? ["      binary-mode: true"] : []),
		`      timeout: ${timeout}`,
		`      argument: ${stashJson(logOnly ? ["LogLevel"] : names)}`,
	]);
	const providers = [...HOOKS.map(({ name }) => name), "panel"].flatMap(name => [`  ${MODULE_ID}.${name}:`, `    url: ${at(name)}`, "    interval: 86400"]);
	return [
		`name: ${yamlText(DISPLAY_NAME)}`,
		`desc: ${yamlText(`${WHAT}${MODELS}密钥和模型名可以在覆写参数里填，也可以在设置面板里改：iOS 设置 > 千问 > 反馈与申诉。状态看首页的磁贴。`)}`,
		`author: ${yamlText(AUTHOR)}`,
		`homepage: ${yamlText(HOMEPAGE)}`,
		...(icon ? [`icon: ${yamlText(icon)}`] : []),
		"category: 'AI'",
		`date: ${yamlText(date.slice(0, 10))}`,
		`version: ${yamlText(version)}`,
		"arguments-version: 1",
		"arguments:",
		...ARGUMENTS.flatMap(stashArgument),
		"",
		"http:",
		"  mitm:",
		...HOSTS.map(host => `    - ${host}`),
		"  script:",
		...scripts,
		"",
		"tiles:",
		`  - name: ${MODULE_ID}.panel`,
		"    interval: 600",
		`    title: ${yamlText(DISPLAY_NAME)}`,
		"    content: '点一下打开设置面板'",
		"    icon: 'waveform'",
		"    backgroundColor: '#636366'",
		`    url: ${yamlText(ENTRY_URL)}`,
		`    argument: ${stashJson(names)}`,
		"",
		"script-providers:",
		...providers,
		"",
	].join("\n");
}
