import { randomHex } from "./bytes.mjs";
import { trackResponse } from "./cloud.mjs";
import { MODULE_ID } from "./constants.mjs";
import { Storage } from "./deps.mjs";
import { log } from "./log.mjs";
import { IMAGE_GONE, stripImages } from "./siri.mjs";

/** 追问的请求里只有新的一句话，前文要自己记：回答之后把对话存下来，追问时按会话号取回 */
const KEY = MODULE_ID + "Sessions";
const photoKey = ref => MODULE_ID + "SessionPhoto_" + ref;
// 追问时，同一张已取回的照片可以沿用原存储位置。
const loadedPhotos = new WeakMap();
/** 一段对话隔多久没有后续就忘掉（千问自己的会话十分钟过期，这里放宽一些） */
export const KEEP_MS = 60 * 60 * 1000;
/** 最多记几段对话；每段最多几条消息、几个字（存储是整块读写，不能让它一直长） */
export const KEEP_SESSIONS = 6;
export const KEEP_MESSAGES = 24;
export const KEEP_CHARS = 24_000;
/** 所有会话的追问照片共用 240 万个 Base64 字符的额度。 */
export const KEEP_PHOTO_CHARS = 2_400_000;

/** 读出所有已存的对话 { 会话号: { t: 最后一次回答的时间, messages } }；没有或坏了都当作空 */
export function readSessions() {
	const sessions = Storage.getItem(KEY, {});
	if (!sessions || typeof sessions !== "object" || Array.isArray(sessions)) return {};
	for (const entry of Object.values(sessions)) {
		const cloud = entry?.cloud;
		if (cloud?.id && cloud.baseURL && !cloud.group) cloud.group = trackResponse(cloud, null, cloud.id, entry.t);
	}
	return sessions;
}

const charsOf = messages => messages.reduce((sum, message) => sum + message.parts.reduce((count, part) => count + (part.text?.length ?? 0), 0), 0);

/** 太长就从最早的开始丢，并保证开头是用户说的话 */
function fit(messages) {
	let kept = messages.slice(-KEEP_MESSAGES);
	while (kept.length && (kept[0].role !== "user" || charsOf(kept) > KEEP_CHARS)) kept = kept.slice(1);
	return kept;
}

/**
 * 照片只留最新的：从最新的一段、最新的一条往回数，合计不超过 room 个字符；更早的和放不下的换成一句说明。
 * 各段对话合起来算，纯文字的对话不占额度。不修改入参。
 */
function thinPhotos(entries, room) {
	const thin = part => {
		if (part.type !== "image") return part;
		const chars = part.chars ?? part.data.length;
		if (chars > room) return { type: "text", text: IMAGE_GONE };
		room -= chars;
		return loadedPhotos.get(part) ?? part;
	};
	const thinMessages = messages => messages.reduceRight((kept, message) => [{ ...message, parts: message.parts.map(thin) }, ...kept], []);
	return entries.reduceRight((kept, [id, entry]) => [[id, { ...entry, messages: thinMessages(entry.messages) }], ...kept], []);
}

/** 会话只存照片位置和大小。新对话无需读取、解析或重写其他对话的照片。 */
function save(entries, previous) {
	const unused = new Set();
	for (const entry of Object.values(previous)) {
		if (!Array.isArray(entry?.messages)) continue;
		for (const message of entry.messages) for (const part of message.parts) if (part.ref) unused.add(part.ref);
	}
	const written = [];
	const cache = part => {
		if (part.type !== "image") return part;
		if (part.ref) {
			unused.delete(part.ref);
			return part;
		}
		const ref = randomHex(16);
		if (Storage.setItem(photoKey(ref), { data: part.data }) === false) return { type: "text", text: IMAGE_GONE };
		written.push(ref);
		return { type: "image", mime: part.mime, chars: part.data.length, ref };
	};
	try {
		for (const [, entry] of entries) for (const message of entry.messages) message.parts = message.parts.map(cache);
		if (Storage.setItem(KEY, Object.fromEntries(entries)) === false) throw new Error("写入本地存储失败");
	} catch (error) {
		for (const ref of written) Storage.removeItem(photoKey(ref));
		throw error;
	}
	for (const ref of unused) Storage.removeItem(photoKey(ref));
}

/** 只恢复当前会话里的照片，缓存丢失时保留文字前文。 */
function restore(part) {
	if (part.type !== "image" || !part.ref) return part;
	const data = Storage.getItem(photoKey(part.ref))?.data;
	if (!data) return { type: "text", text: IMAGE_GONE };
	const image = { type: "image", mime: part.mime, data };
	loadedPhotos.set(image, part);
	return image;
}

/**
 * 取回一段对话的前文。
 * @param {string} id 会话号
 * @param {number} [now] 现在的时间（毫秒），供测试注入
 * @param {boolean} photos 截图版不用读取主版缓存的照片
 * @param {boolean} resumeImage 明确提到上张图时，允许接回最近的图片会话
 * @returns {{messages:object[],cloud?:object,expiredCloud?:boolean,from?:string}} 可用前文、云端响应标识和跨会话时的来源会话号
 */
export function recallSession(id, now = Date.now(), photos = true, resumeImage = false) {
	const sessions = readSessions();
	const entry = sessions[id];
	if (resumeImage && !entry?.cloud) {
		const from = Object.keys(sessions).find(key => sessions[key]?.cloud?.latest);
		if (!from) return { messages: [] };
		const source = sessions[from];
		// 前文在服务商处。新会话只接过标识，不复制旧会话的文字和照片。
		return now - source.t < KEEP_MS ? { messages: [], from, cloud: source.cloud } : { messages: [], from, expiredCloud: true };
	}
	if (!Array.isArray(entry?.messages)) return { messages: [] };
	if (!(now - entry.t < KEEP_MS)) return { messages: [], expiredCloud: !!entry.cloud };
	const messages = photos ? entry.messages.map(message => ({ ...message, parts: message.parts.map(restore) })) : stripImages(entry.messages, IMAGE_GONE);
	return { messages, cloud: entry.cloud };
}

/** 失效时断开当前关联，删除时断开同组关联，关闭存储或换密钥时断开全部关联。 */
export function forgetCloud(id, group) {
	const sessions = readSessions();
	const entries = id ? [sessions[id]] : Object.values(sessions).filter(entry => !group || entry?.cloud?.group === group);
	if (!entries.some(entry => entry?.cloud)) return;
	for (const entry of entries) if (entry?.cloud) delete entry.cloud;
	if (Storage.setItem(KEY, sessions) === false) throw new Error("未能解除本机图片会话关联。");
}

/** 仅在面板主动回看时读取最近一段会话的末条回答，无需恢复照片。 */
export function lastSavedAnswer(now = Date.now()) {
	const latest = Object.values(readSessions()).filter(entry => Array.isArray(entry?.messages) && now - entry.t < KEEP_MS).sort((a, b) => b.t - a.t)[0];
	const last = latest?.messages.at(-1);
	if (last?.role !== "assistant") return null;
	const text = last.parts.filter(part => part.type === "text").map(part => part.text).join("\n");
	return text ? { t: latest.t, text } : null;
}

/**
 * 存下一段对话（到这次回答为止）。照片跟着存，追问时模型还要看；合计放不下的从最早的开始换成一句说明。
 * 太长的前文从最早的开始丢；只留最近的几段。
 * 这是尽力而为：存不下不影响本次回答，只是追问时模型看不到前文。
 * @param {string} id 会话号
 * @param {{role:string,parts:object[]}[]} messages 到这次回答为止的全部消息
 * @param {number} [now] 现在的时间（毫秒），供测试注入
 * @param {object} [cloud] 截图版的最新响应标识，和本机会话一起过期
 * @param {boolean} selectImage 发新图或跨会话接回图片时，更新「刚才那张图」的指向
 * @returns {boolean} 是否存成功
 */
export function rememberConversation(id, messages, now = Date.now(), cloud, selectImage = false) {
	try {
		const kept = fit(messages);
		const previous = readSessions();
		const entries = Object.entries(previous).filter(([key, entry]) => key !== id && now - entry?.t < KEEP_MS && Array.isArray(entry.messages));
		// 只标记一个会话。最新图片无法保存或标识失效时，不回退到更早的图片。
		if (selectImage) for (const [, entry] of entries) if (entry.cloud) delete entry.cloud.latest;
		if (cloud && (selectImage || previous[id]?.cloud?.latest)) cloud = { ...cloud, latest: true };
		if (kept.length || cloud) entries.push([id, { t: now, messages: kept, cloud }]);
		// 一小时内保留最近的图片会话，普通新问题只挤掉最早的其他会话。
		if (entries.length > KEEP_SESSIONS) entries.splice(entries[0][1].cloud?.latest ? 1 : 0, 1);
		try {
			save(thinPhotos(entries, KEEP_PHOTO_CHARS), previous);
		} catch {
			// 带着照片存不进去：只存文字，追问时至少还有文字前文
			save(thinPhotos(entries, 0), previous);
		}
		return true;
	} catch {
		log.warn("没能存下这段对话，追问时模型会看不到前文。");
		return false;
	}
}
