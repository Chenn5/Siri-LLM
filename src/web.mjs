import { ENTRY_PATH, OAUTH_HOST, PANEL_PATH } from "./constants.mjs";
import { complete, log, setLogLevel } from "./log.mjs";
import { headerOf } from "./headers.mjs";
import { loadArgs } from "./settings.mjs";
import { ACTION_NAMES, ApiError, handleApi } from "./web-api.mjs";
import { checkToken, issueToken, panelGate, randomToken } from "./web-auth.mjs";
import { pageHeaders, renderNoticePage, renderPanelPage } from "./web-page.mjs";
import { openPost, preparePost } from "./web-seal.mjs";

const EXPIRED = ["回到 iOS 设置，点千问的「反馈与申诉」。", "会重新打开设置面板。"];

const reasonOf = error => error?.message ?? String(error);

/**
 * 看请求落在哪个地址上。
 * @param {string} url 请求地址
 * @returns {{kind:"entry"|"page"|"api"|"missing",token?:string,action?:string}} entry 是「反馈与申诉」页面；page 是面板页面（token 是地址里带的令牌）；api 是面板接口（action 是操作名）
 */
export function route(url) {
	const match = /^https:\/\/[^/?#]+(\/[^?#]*)(?:\?([^#]*))?/.exec(url);
	if (!match) return { kind: "missing" };
	const [, path, query = ""] = match;
	if (path === ENTRY_PATH) return { kind: "entry" };
	if (path === PANEL_PATH) return { kind: "page", token: /(?:^|&)t=([0-9a-f]+)(?:&|$)/.exec(query)?.[1] ?? "" };
	if (path.startsWith(`${PANEL_PATH}api/`)) return { kind: "api", action: path.slice(PANEL_PATH.length + 4) };
	return { kind: "missing" };
}

const respond = (status, headers, body) => ({ response: { status, headers, body } });
const html = (status, nonce, body, script = false) => respond(status, pageHeaders(nonce, { script }), body);
const json = (status, data) => respond(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" }, JSON.stringify(data));
/** 每个页面响应用一个新的随机数（内容安全策略要用） */
const newNonce = () => randomToken(16);

// 在 iOS 设置里点「反馈与申诉」：直接跳到带令牌的面板地址（不缓存，旧令牌不会被浏览器记住）
function entry() {
	const url = `https://${OAUTH_HOST}${PANEL_PATH}?t=${issueToken()}`;
	log.info("已跳转到设置面板");
	return respond(302, { Location: url, "Cache-Control": "no-store" }, "");
}

/**
 * 打开面板页面。令牌不对或过期时给提示页。
 * @param {string} token 地址里带的令牌
 * @returns {object} 交给 `$done` 的内容
 */
function panel(token) {
	const nonce = newNonce();
	const gate = panelGate();
	if (!gate || !checkToken(token)) {
		log.warn("面板链接已过期或令牌不对");
		return html(403, nonce, renderNoticePage({ heading: "链接已过期", lines: EXPIRED, nonce }));
	}
	return html(200, nonce, renderPanelPage({ token, nonce, gate }), true);
}

/**
 * 处理面板接口请求：必须是同站的 POST，并带着正确的令牌。
 * @param {{method?:string,headers?:Record<string,string>,body?:string}} request 请求
 * @param {string} action 操作名
 * @returns {Promise<object>} 交给 `$done` 的内容
 */
async function api(request, action) {
	if (request.method !== "POST") return json(405, { ok: false, error: "只支持 POST。" });
	// 浏览器会标明请求从哪里发起；不是面板自己发的（比如别的网页），一律拒绝
	const site = headerOf(request.headers, "sec-fetch-site");
	if (site && site !== "same-origin") return json(403, { ok: false, error: "不允许从别的网页调用。" });
	const probe = headerOf(request.headers, "x-sirizhilian-probe");
	const gate = panelGate();
	const expired = () => json(401, { ok: false, error: "链接已过期，请回到设置里重新打开。" });
	if (!gate || probe !== gate.slice(0, 32)) return expired();
	if (!ACTION_NAMES.includes(action)) return json(404, { ok: false, error: "没有这个操作。" });
	const proof = gate.slice(32);
	const invalid = () => json(400, { ok: false, error: "加密提交失败，请重新打开设置面板。" });
	let data;
	try {
		data = JSON.parse(request.body);
	} catch {
		return invalid();
	}
	if (!data || typeof data !== "object") return invalid();
	if (data.key) return preparePost(action, probe, data.key) ? json(200, { proof }) : invalid();
	const message = openPost(action, probe, data);
	if (!message) return invalid();
	if (!checkToken(message.token)) return expired();
	let result;
	try {
		result = json(200, await handleApi(action, JSON.stringify(message.body)));
	} catch (error) {
		if (!(error instanceof ApiError)) throw error;
		result = json(error.status, { ok: false, error: error.message });
	}
	result.response.headers["X-SiriZhiLian-Proof"] = proof;
	return result;
}

/**
 * http-request 脚本入口：负责两个地址 ——
 * 「反馈与申诉」页面（跳到设置面板）和设置面板（页面 + 接口）。这些地址都不会真的访问千问。
 * @returns {Promise<void>} `$done` 被调用后结束
 */
export async function run() {
	let target = { kind: "missing" };
	try {
		setLogLevel(loadArgs().LogLevel);
		const request = globalThis.$request ?? {};
		target = route(request.url ?? "");
		log.debug(`设置面板请求：${request.method} ${target.kind}`);
		if (target.kind === "entry") return complete(entry());
		if (target.kind === "page") return complete(panel(target.token));
		if (target.kind === "api") return complete(await api(request, target.action));
		complete(respond(404, { "Content-Type": "text/plain; charset=utf-8" }, "Not Found"));
	} catch (error) {
		log.error(reasonOf(error));
		const message = `面板出错了：${reasonOf(error)}`;
		const nonce = newNonce();
		complete(target.kind === "api" ? json(500, { ok: false, error: message }) : html(500, nonce, renderNoticePage({ heading: "出错了", lines: [message], nonce })));
	}
}
