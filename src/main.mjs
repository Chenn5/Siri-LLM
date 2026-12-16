import { secondsLeft } from "./budget.mjs";
import { byteView, parseImageJSON } from "./bytes.mjs";
import { cloudRoom, startCloud } from "./cloud.mjs";
import { BLANK_REFINEMENTS, composeSystem, splitCompose } from "./compose.mjs";
import { defaultSystemPrompt, resolveConfig } from "./config.mjs";
import { DISPLAY_NAME, MAX_INPUT_IMAGE_BYTES } from "./constants.mjs";
import { FEATURE_NAMES, identifyFeature, isEnabled } from "./features.mjs";
import { headerOf } from "./headers.mjs";
import { IMAGE_TOOL, generateImage, imageTool, publishImage } from "./image.mjs";
import { SearchError, callModel, imageRejected, searchRejected, toolsRejected } from "./llm.mjs";
import { complete, log, setLogLevel } from "./log.mjs";
import { notify } from "./notify.mjs";
import { APP, FIX_HINT, PARAMS } from "./platform.mjs";
import { encodeScreenReply, parseScreenRequest } from "./screen.mjs";
import { forgetCloud, recallSession, rememberConversation } from "./session.mjs";
import { loadArgs } from "./settings.mjs";
import { startStages } from "./stages.mjs";
import { IMAGE_GONE, SIRI_VISION_MODEL_ID, buildComposeBody, buildSiriBody, buildSiriImageBody, deriveSummary, detectRequest, inputImageBytes, newSessionId, parseSiriRequest, sessionIdOf, stripImages, userText } from "./siri.mjs";
import { recordPass, recordRequest } from "./state.mjs";
import { noVisionText, visionSummary } from "./vision.mjs";
import { sourceLine } from "./web-search.mjs";

const SSE_HEADERS = { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache" };
/** 配置有问题、拿不到服务商网址时，continue_url 用千问官网 */
const FALLBACK_SITE = "https://m.qianwen.com/";
/** 总共允许的时间用掉大半之后，剩下不足这么多秒就不再发起新的请求（画图、重试），直接说明原因 */
const MIN_SECONDS = 5;

const reasonOf = error => error?.message ?? String(error);
/** 把几行字拼成一段，空的行去掉 */
const lines = (...parts) => parts.filter(Boolean).join("\n");
/** 请求失败时显示给用户的回答（显示在 Siri 的回答里，或写作工具的正文里）。hint 是原因后面补充的一行建议 */
const failure = (cfg, reason, hint = "") => ({ ok: false, kind: "text", text: lines("请求失败", `服务商：${cfg.label} · ${cfg.model}`, `原因：${reason}`, hint), error: reason });
/** 服务商说图片有问题时，提醒用户这个模型可能不能识图 */
const imageHint = error => (imageRejected(error) ? "提示：这个模型可能不能识图，请换一个能识图的模型。" : "");
/** 日志里怎么称呼这一类请求 */
const ACTION = { chat: "对话", compose: "创作", vision: "视觉" };

/** 异常时只用固定文字构造本机回复，不读取会话或请求内容。 */
function blocked(reason, binary, stage) {
	stage("已阻止异常回退", { end: "失败" });
	log.warn(reason, "已阻止异常回退");
	const text = reason + "，已在本机拦截，未转发给千问。";
	const body = buildSiriBody({ text, continueUrl: FALLBACK_SITE, summary: "请求已拦截" });
	return { response: { status: 200, headers: SSE_HEADERS, body: binary ? encodeScreenReply(body) : body } };
}

/**
 * 这条请求没有用上你的模型、原样交给了千问：弹一条通知告诉你。
 * @param {string} subtitle 一句话说明发生了什么
 * @param {string} body 补充说明
 */
const notifyPassThrough = (subtitle, body) => notify(DISPLAY_NAME, subtitle, body);

/**
 * 读出请求里的消息，并判断是 Siri 对话还是写作工具里的「撰写」（见 detectRequest）。
 * @param {string|object|Uint8Array|undefined} raw `$request.body`
 * @param {Record<string, string>|undefined} headers `$request.headers`（里面的 User-Agent 用来认是哪一类功能，见 features.mjs）
 * @param {string} level 日志等级
 * @returns {{messages:{role:string,parts:object[]}[],mode:"chat"|"compose",contentKey:string,feature:"chat"|"compose"|"vision"}|null} 消息和请求种类；不是预期的格式时返回 null
 */
function readRequest(raw, headers, level) {
	try {
		const photos = raw instanceof Uint8Array ? new Map() : null;
		const body = photos ? parseScreenRequest(raw, photos) : typeof raw === "string" ? parseImageJSON(raw) : raw;
		const format = { ...detectRequest(body), feature: identifyFeature(headerOf(headers, "user-agent"), body) };
		// 只有 Siri 的话是语音转写出来的，才需要去掉「问千问」这类唤起说法；写作工具里是打字输入的要求，视觉智能是照片
		const messages = parseSiriRequest(body, { clean: format.feature === "chat" });
		if (level === "DEBUG" || level === "ALL") log.debug(`Siri 请求结构：${ACTION[format.feature]} · ${messages.length} 条消息`);
		if (photos?.size) {
			for (const message of messages) for (const part of message.parts) {
				if (part.type === "image" && photos.has(part.data)) part.data = photos.get(part.data);
			}
		}
		return messages.length ? { messages, ...format } : null;
	} catch {
		return null;
	}
}

/**
 * 自动模式遇到工具被拒时最多重试一次。明确拒绝搜索的服务商仍可画图。强制模式不降级。
 * @param {object} cfg resolveConfig 的成功结果
 * @param {object[]} input 内部消息
 * @param {object[]|undefined} tools 可以让模型调用的工具
 * @param {() => number} left 还剩多少秒
 * @returns {Promise<{text:string,toolCalls:object[],warning?:string}>} 模型的回答
 */
async function askModel(cfg, input, tools, left) {
	try {
		return await callModel(cfg, input, { tools, timeout: left() });
	} catch (error) {
		if (cfg.webSearch === "required") throw error;
		if (cfg.webSearch === "auto" && (searchRejected(error) || toolsRejected(error))) {
			const keepDrawing = tools && searchRejected(error);
			const warning = keepDrawing || !tools ? "联网搜索被服务商拒绝，本次未联网。" : "服务商拒绝了工具调用，本次未联网，也未调用绘图模型。";
			if (left() < MIN_SECONDS) throw new SearchError(warning);
			const system = !keepDrawing && cfg.system === defaultSystemPrompt(true) ? defaultSystemPrompt(false) : cfg.system;
			const reply = await callModel(cfg, input, { tools: keepDrawing ? tools : undefined, system, webSearch: "off", timeout: left() });
			return { ...reply, warning, search: "failed" };
		}
		if (!tools || !toolsRejected(error)) throw error;
		const hint = cfg.format === "openai" ? "请切换到 Responses 或支持工具调用的对话模型。" : "请检查对话服务商是否支持工具调用。";
		const warning = "对话接口拒绝了绘图工具，本次未调用绘图模型。" + hint;
		log.warn(warning);
		if (left() < MIN_SECONDS) throw new Error(warning);
		const system = cfg.system === defaultSystemPrompt(true) ? defaultSystemPrompt(false) : cfg.system;
		const reply = await callModel(cfg, input, { system, timeout: left() });
		return { ...reply, warning };
	}
}

/**
 * 模型决定要画图后：请求画图接口，把图片存到本地，拿到给 Siri 的图片地址。
 * @param {object} cfg resolveConfig 的成功结果
 * @param {object[]} messages 内部消息（取不到画图描述时用用户说的话）
 * @param {{arguments:{prompt?:string,caption?:string,animated?:boolean}}} call 模型的工具调用
 * @param {string} replyText 模型同时说的话（可能为空）
 * @param {() => number} left 还剩多少秒
 * @returns {Promise<object>} 本次结果
 */
async function drawImage(cfg, messages, call, replyText, left) {
	const prompt = String(call.arguments?.prompt ?? "").trim() || userText(messages);
	const caption = String(call.arguments?.caption ?? "").trim() || replyText.trim() || prompt;
	const fail = reason => ({ ok: false, kind: "image", text: lines("画图失败", `绘图：${cfg.image.label} · ${cfg.image.model}`, `原因：${reason}`), error: reason });
	if (!prompt) return fail("模型没有给出画图的描述。");
	if (left() < MIN_SECONDS) return fail(`等待时间不够了，请在${PARAMS}里把 Timeout 调大一些。`);
	try {
		const image = call.arguments?.animated === true && cfg.image.gif ? { ...cfg.image, extra: cfg.image.gif } : cfg.image;
		cfg.stage("模型请求绘图", { kind: "绘图" });
		const data = await generateImage(image, prompt, { timeout: left(), policy: cfg.policy, stage: cfg.stage });
		return { ok: true, kind: "image", text: caption, image: { ...publishImage(data, image.extra.output_format, cfg.stage), prompt } };
	} catch (error) {
		return fail(reasonOf(error));
	}
}

/**
 * 处理写作工具里的「撰写」：只请求模型写文字（不画图），回答按约定的格式拆成正文和三条修改建议。
 * @param {object} cfg resolveConfig 的成功结果
 * @param {object[]} messages 内部消息
 * @param {number} started 开始时间（毫秒），用来算还剩多少时间
 * @returns {Promise<{ok:boolean,kind:"text",text:string,refinements:string[],error?:string}>} 本次结果；失败时 text 是给用户看的说明
 */
async function compose(cfg, messages, started) {
	const input = cfg.vision ? messages : stripImages(messages);
	try {
		const reply = await callModel(cfg, input, { system: composeSystem(cfg.composePrompt), webSearch: "off", timeout: secondsLeft(started, cfg.timeout) });
		const { body, refinements } = splitCompose(reply.text);
		return body ? { ok: true, kind: "text", text: body, refinements } : { ...failure(cfg, "模型没有返回内容。"), refinements: BLANK_REFINEMENTS };
	} catch (error) {
		return { ...failure(cfg, reasonOf(error)), refinements: BLANK_REFINEMENTS };
	}
}

/**
 * 处理视觉智能（相机识图）：用户消息里只有一张照片。模型不能识图时直接说明、不去问模型；能识图就用视觉智能提示词，不带任何工具。
 * @param {object} cfg resolveConfig 的成功结果
 * @param {object[]} messages 内部消息
 * @param {number} started 开始时间（毫秒），用来算还剩多少时间
 * @returns {Promise<{ok:boolean,kind:"text",text:string,error?:string}>} 本次结果；失败时 text 是给用户看的说明
 */
async function see(cfg, messages, started) {
	if (!cfg.vision) return { ok: false, kind: "text", text: noVisionText(cfg), error: "当前模型不支持识图" };
	try {
		const reply = await callModel(cfg, messages, { system: cfg.visionPrompt, webSearch: "off", timeout: secondsLeft(started, cfg.timeout) });
		const text = reply.text.trim();
		return text ? { ok: true, kind: "text", text, cloud: cloudLink(cfg, reply) } : failure(cfg, "模型没有返回内容。");
	} catch (error) {
		return modelFailure(cfg, error);
	}
}

/**
 * 处理一次问话：先问模型，如果模型要画图再去画。
 * @param {object} cfg resolveConfig 的成功结果
 * @param {object[]} messages 内部消息
 * @param {number} started 开始时间（毫秒），用来算还剩多少时间
 * @returns {Promise<{ok:boolean,kind:"text"|"image",text:string,error?:string,image?:object}>} 本次结果；失败时 text 是给用户看的说明
 */
async function converse(cfg, messages, started) {
	const left = () => secondsLeft(started, cfg.timeout);
	const input = cfg.vision ? messages : stripImages(messages);
	const fail = reason => failure(cfg, reason);

	let reply;
	try {
		reply = await askModel(cfg, input, cfg.image?.ok ? [imageTool(cfg.image)] : undefined, left);
	} catch (error) {
		const result = modelFailure(cfg, error);
		if (cfg.webSearch !== "off") result.search = error instanceof SearchError ? "failed" : "unknown";
		return result;
	}
	const web = { ...(reply.search && { search: reply.search }), ...(reply.sources && { sources: reply.sources }) };
	const call = reply.toolCalls.find(item => item.name === IMAGE_TOOL.name);
	if (call && cfg.image?.ok) {
		const result = await drawImage(cfg, messages, call, reply.text, left);
		if (result.ok && reply.sources && !result.text.includes(reply.sources[0].url)) result.text = lines(result.text, sourceLine(reply.sources));
		return { ...result, ...web, warning: reply.warning, cloud: result.ok ? cloudLink(cfg, reply, call) : undefined };
	}
	const text = reply.text.trim();
	return text ? { ok: true, kind: "text", text, warning: reply.warning, ...web, cloud: cloudLink(cfg, reply) } : { ...fail(reply.warning || "模型没有返回内容。"), ...web };
}

/** 云端只关联当前服务商、接口和模型。绘图成功后，下一轮需先交还工具结果。 */
function cloudLink(cfg, reply, drawn) {
	if (!cfg.cloud || !reply.responseId || reply.toolCalls.some(call => !call.callId)) return;
	const { provider, baseURL, model } = cfg;
	const link = { provider, baseURL, model, id: reply.responseId, group: cfg.cloud.group };
	if (reply.toolCalls.length) {
		link.outputs = reply.toolCalls.map(call => ({
			type: "function_call_output",
			call_id: call.callId,
			output: call === drawn ? "图片已生成并交给 Siri。" : "此工具未执行。",
		}));
	}
	return link;
}

/** 服务商可能在错误中回显响应标识。断开已失效的关联，以便重新发图。 */
function modelFailure(cfg, error) {
	const reason = reasonOf(error);
	const previous = cfg.cloud?.previous;
	if (previous && (error.status === 404 || reason.includes(previous.id) || /previous[_ ]response|response.*(?:not found|expired)/i.test(reason))) {
		forgetCloud(cfg.cloud.sessionId);
		cfg.stage("云端图片会话不可用");
		return failure(cfg, "服务商无法继续这次云端图片会话，请重新发送图片。");
	}
	if (cfg.cloud && /\bstore\b|data retention/i.test(reason) && [400, 403, 422].includes(error.status)) {
		return failure(cfg, "服务商拒绝保存图片会话。请使用支持 Responses 存储的接口，或切回主版。");
	}
	return failure(cfg, reason, imageHint(error));
}

const SPEECH_GAPS = new RegExp("[\\s，,、：:]", "g");
const LAST_IMAGE = new RegExp(
	"^(?:请你?|帮我)?(?:继续|接着|再)?(?:看一下|看看?|分析|说说|追问|问|根据|关于|回到)?" +
	"(?:(?:刚才|刚刚|上次|之前)(?:我?(?:给你)?(?:发|上传|分享)(?:给你)?)?的?(?:[那这]一?张)?|上一?张|最近一张)" +
	"(?:屏幕截图|截图|截屏|照片|图(?!书|灵))",
);

/** 只在问题开头明确指向上一张图片时跨会话。附了新图就按新图处理。 */
function asksAboutLastImage(asked) {
	if (asked.at(-1)?.role !== "user" || asked.some(message => message.parts.some(part => part.type === "image"))) return false;
	return LAST_IMAGE.test(userText(asked).replace(SPEECH_GAPS, ""));
}

/** 本机保留文字用于回看。云端追问只发送这一轮新增的消息。 */
function openSession(url, { messages: asked, feature }, cfg, screen, canStore) {
	const id = sessionIdOf(url);
	const session = { id: id || newSessionId(), resumed: !!id };
	const lastAssistant = asked.findLastIndex(message => message.role === "assistant");
	const resumeImage = canStore && feature === "chat" && asksAboutLastImage(asked);
	const recall = resumeImage || (id && (canStore || lastAssistant < 0));
	const saved = recall ? recallSession(id, Date.now(), !screen, resumeImage) : null;
	const cloud = saved?.cloud;
	const previous = canStore && cloud && cloud.provider === cfg.provider && cloud.model === cfg.model && cloud.baseURL === cfg.baseURL ? cloud : undefined;
	const from = saved?.from;
	if (from) asked = asked.slice(-1);
	const before = cloud && !previous ? [] : saved?.messages ?? [];
	const messages = lastAssistant < 0 && before.length ? [...before, ...asked] : asked;
	if (id && !previous && !resumeImage && lastAssistant < 0) {
		const photos = before.flatMap(message => message.parts).filter(part => part.type === "image").length;
		if (before.length) log.info(`追问：带上前文 ${before.length} 条，照片 ${photos} 张`);
		else log.warn("追问：没找到这段对话的前文（已过期或没存下来），只按这一句回答");
	}
	const expired = canStore && saved?.expiredCloud && (resumeImage || lastAssistant < 0);
	const missingImage = resumeImage && !previous;
	const input = previous && !from ? asked.slice(lastAssistant + 1) : messages;
	return { session, messages, input, previous, from, missingImage, expired };
}

/**
 * 按请求种类把结果包成响应体：写作工具要 {body, refinements}，Siri 要文字或图片回答。
 * @param {{mode:"chat"|"compose",feature:string,contentKey:string,outcome:object,messages:object[],continueUrl:string,session:{id:string,resumed:boolean}}} options mode 是请求种类；contentKey 是请求要求的放正文的键；outcome 是本次结果；messages 用来取标题；session 是这条响应所属的会话
 * @returns {string} 完整的 SSE 文本
 */
function buildBody({ mode, feature, contentKey, outcome, messages, continueUrl, session }) {
	if (mode === "compose") return buildComposeBody({ text: outcome.text, refinements: outcome.refinements ?? BLANK_REFINEMENTS, contentKey, continueUrl, session });
	const text = lines(outcome.warning, outcome.text);
	if (feature === "vision") return buildSiriBody({ text, continueUrl, summary: visionSummary(outcome.text), model: SIRI_VISION_MODEL_ID, session });
	const summary = deriveSummary(messages);
	return outcome.ok && outcome.kind === "image" ? buildSiriImageBody({ ...outcome.image, caption: text, summary, continueUrl, session }) : buildSiriBody({ text, continueUrl, summary, session });
}

/**
 * http-request 脚本入口：拦下 Siri 发往千问的请求，改调你配置的模型，再按千问的格式把结果交给 Siri。
 * 未识别或执行异常的请求默认在本机终止。用户主动关闭接管的功能继续放行。
 * @returns {Promise<void>} `$done` 被调用后结束
 */
export async function run() {
	const stage = startStages("Siri");
	let finished = false;
	let block = true;
	let bytesIn;
	const finish = payload => {
		if (finished) return;
		finished = true;
		complete(payload);
	};
	try {
		stage("解析请求");
		const args = loadArgs();
		block = args.BlockFallback !== "0";
		setLogLevel(args.LogLevel);
		const raw = globalThis.$request?.body;
		bytesIn = byteView(raw);
		if (bytesIn) stage("读取请求字节", { bytes: bytesIn.byteLength });
		const request = readRequest(bytesIn ?? raw, globalThis.$request?.headers, args.LogLevel);
		if (!request) {
			if (block) return finish(blocked("无法识别请求格式", bytesIn, stage));
			stage("未识别请求", { end: "放行" });
			log.warn("请求体不是预期的 Siri 格式，已原样放行");
			notifyPassThrough("请求格式看不懂，已交给千问", "可在设置面板的「隐私保护」中开启「禁止异常回退」。");
			return finish({});
		}

		const { mode, contentKey, feature } = request;
		if (!isEnabled(args, feature)) {
			stage("未开启接管", { kind: ACTION[feature], end: "放行" });
			log.info(`${FEATURE_NAMES[feature]}已在设置里关闭，原样放行`);
			recordPass(feature);
			return finish({});
		}
		const cfg = { ...resolveConfig(args), stage };
		const screen = args.ScreenCloud === "1";
		const screenChat = screen && mode !== "compose" && feature !== "compose";
		const storageOff = args.CloudImages === "0";
		if (storageOff && cfg.format === "responses" && cfg.body) {
			cfg.body = { ...cfg.body, store: false };
			delete cfg.body.conversation;
			delete cfg.body.previous_response_id;
		}
		const canStore = !storageOff && screenChat && cfg.vision && cfg.format === "responses"
			&& cfg.body?.store !== false && !cfg.body?.conversation && !cfg.body?.previous_response_id;
		const { session, messages, input, previous, from, missingImage, expired } = openSession(globalThis.$request?.url, request, cfg, screen, canStore);
		const bytes = inputImageBytes(previous ? input : request.messages);
		stage(bytes ? "收到图片" : "收到文字", { kind: ACTION[feature], bytes: bytes || undefined });
		const started = Date.now();
		const wantsCloud = canStore && !!(previous || bytes);
		const full = wantsCloud && bytes <= MAX_INPUT_IMAGE_BYTES && !cloudRoom();
		let outcome;
		if (!cfg.ok) {
			outcome = { ok: false, kind: "text", text: lines("还没配置好", `原因：${cfg.error}`, `处理：${FIX_HINT}`), error: cfg.error };
		} else if (storageOff && screenChat && asksAboutLastImage(request.messages)) {
			stage("云端图片存储已关闭");
			outcome = failure(cfg, "云端图片存储已关闭，请重新发送图片。");
		} else if (expired && !bytes) {
			forgetCloud(from || session.id);
			stage("云端追问标识已过期");
			outcome = failure(cfg, "本机保存的图片会话已过期，请重新发送图片。");
		} else if (missingImage) {
			stage("未找到可接回的图片会话");
			outcome = failure(cfg, "当前模型没有可接回的图片会话，请重新发送图片。");
		} else if (bytes > MAX_INPUT_IMAGE_BYTES) {
			outcome = failure(cfg, `本次图片合计超过 ${MAX_INPUT_IMAGE_BYTES / 1e6} MB，请压缩图片或分次发送。`);
		} else if (full && !bytes) {
			stage("云端图片记录已满或无法读取");
			outcome = failure(cfg, "请在设置里清理云端图片记录，或关闭云端图片存储后重新发图。");
		} else {
			if (full) {
				stage("云端图片记录已满或无法读取");
				cfg.body = { ...cfg.body, store: false };
			} else if (wantsCloud) {
				cfg.cloud = startCloud(cfg, from || session.id, previous);
				stage(previous ? "云端图片追问" : "请求保存图片会话");
			} else if (screen && bytes && mode !== "compose") stage("当前配置未启用云端图片追问");
			outcome = await (mode === "compose" ? compose : feature === "vision" ? see : converse)(cfg, input, started);
			if (full) outcome.warning = lines(outcome.warning, "云端记录已满或无法读取，本次仅识图。请在设置里清理记录。");
		}
		const ms = Date.now() - started;
		if (cfg.cloud?.untracked) outcome.warning = lines(outcome.warning, "本机未能记录本轮响应，可能无法从面板删除。");

		if (outcome.ok) {
			if (from) stage("已接回上次图片会话");
			stage("保存对话");
			const talk = cfg.vision && !screen && !bytesIn ? messages : stripImages(messages, IMAGE_GONE);
			const selectImage = !!from || (screenChat && bytes > 0);
			const saved = rememberConversation(session.id, [...talk, { role: "assistant", parts: [{ type: "text", text: outcome.text }] }], Date.now(), outcome.cloud, selectImage);
			if (!saved) stage("会话未能保存");
			if (cfg.cloud) {
				if (saved && outcome.cloud) stage("已保存云端追问标识");
				else {
					stage("云端图片追问不可用");
					outcome.warning = lines(outcome.warning, "本次未能保留云端图片会话，追问细节请重新发送图片。");
				}
			}
		}

		const continueUrl = cfg.site || FALLBACK_SITE;
		stage("打包 Siri 回复");
		const body = buildBody({ mode, feature, contentKey, outcome, messages, continueUrl, session });
		const responseBody = bytesIn ? encodeScreenReply(body) : body;
		const trace = stage(outcome.ok ? "回复已打包" : "错误提示已打包", { end: outcome.ok ? "完成" : "失败" });
		recordRequest({ ok: outcome.ok, kind: outcome.kind, feature, provider: cfg.provider, label: cfg.label, model: cfg.model, ms, chars: outcome.text.length, error: outcome.error, warning: outcome.warning, search: outcome.search, sources: outcome.sources }, trace, outcome.sources && userText(request.messages));
		log.info(`${outcome.kind === "image" ? "绘图" : ACTION[feature]} ${cfg.label ?? "-"} ${cfg.model ?? "-"} ${outcome.ok ? "成功" : "失败"} · ${ms} 毫秒 · ${outcome.text.length} 字`);
		finish({ response: { status: 200, headers: SSE_HEADERS, body: responseBody } });
	} catch (error) {
		if (finished) return;
		stage("脚本异常", { end: "失败" });
		log.error("脚本处理异常");
		if (block) return finish(blocked("脚本处理异常", bytesIn, stage));
		const reason = error instanceof SyntaxError ? "数据格式有误" : "脚本处理异常";
		notifyPassThrough("脚本出错，请求已交给千问", lines(`原因：${reason}`, `详细情况看 ${APP} 的日志。`));
		finish({});
	}
}
