import { base64ByteLength, bytesToBase64, decodeBase64Into } from "./bytes.mjs";
import { MODULE_ID } from "./constants.mjs";
import { Storage } from "./deps.mjs";
import { APP } from "./platform.mjs";
import { cleanRecord } from "./privacy.mjs";
import { clearStages } from "./stages.mjs";

/** 持久化键名：请求脚本写入，面板脚本读取（Surge 里不同脚本共享数据必须用同一个显式键名） */
const KEY = MODULE_ID;
/** 图片存在 SiriZhiLianImage_<id>，值是 { mime, b64 }；大图拆成几块，后面的块存在 SiriZhiLianImage_<id>_<序号>，值是 { b64 } */
const IMAGE_PREFIX = MODULE_ID + "Image_";
/** 每块 b64 的字符数（4 的倍数）。Surge 单个存储值最大 4MB，留足余量 */
export const CHUNK_CHARS = 3_000_000;
const CHUNK_BYTES = CHUNK_CHARS / 4 * 3;
/** 一张图最多拆几块 */
export const MAX_CHUNKS = 8;
/** 本地最多留几张图、所有图加起来最多几块 */
const KEEP_IMAGES = 5;
const KEEP_CHUNKS = 12;
/** 请求记录最多留几条（设置面板的「最近请求」用） */
export const KEEP_HISTORY = 20;

/**
 * 读取已保存的状态。
 * @returns {{last?:object,test?:object,balance?:object,images?:{id:string,n:number,frames?:number}[],history?:object[],ok?:number,fail?:number,passed?:number}} 没有数据时是空对象
 */
export function readState() {
	const state = Storage.getItem(KEY, {});
	if (!state || typeof state !== "object") return {};
	if (state.last) state.last = cleanRecord(state.last);
	if (state.test) state.test = cleanRecord(state.test);
	if (Array.isArray(state.history)) state.history = state.history.map(entry => cleanRecord(entry));
	return state;
}

/**
 * 合并写入状态。
 * @param {object} patch 要更新的字段
 */
function patchState(patch) {
	Storage.setItem(KEY, { ...readState(), ...patch });
}

/**
 * 把一条记录放到请求记录的最前面，只留最近的 KEEP_HISTORY 条。
 * @param {object[]|undefined} history 现有的记录
 * @param {object} entry 新记录
 * @returns {object[]} 新的记录列表
 */
const pushHistory = (history, entry) => [entry, ...(Array.isArray(history) ? history : [])].slice(0, KEEP_HISTORY);

/**
 * 记录一次请求的结果，并累加成功 / 失败次数。
 * @param {{ok:boolean,kind:"text"|"image",feature?:"chat"|"compose"|"vision",provider?:string,label?:string,model?:string,ms:number,chars:number,error?:string,warning?:string,search?:string,sources?:object[]}} result 本次结果
 * @param {object} [trace] 最近一次已结束的对话阶段，只随 last 保存一份
 * @param {string} [question] 用于移除来源标题回显的问题，不写入记录
 */
export function recordRequest(result, trace, question) {
	const state = readState();
	const entry = cleanRecord({ ...result, ...(trace?.version && { version: trace.version }), t: Date.now() }, question);
	patchState({
		ok: (state.ok ?? 0) + (result.ok ? 1 : 0),
		fail: (state.fail ?? 0) + (result.ok ? 0 : 1),
		last: trace ? { ...entry, trace } : entry,
		history: pushHistory(state.history, entry),
	});
}

/**
 * 记录一次「原样交给千问」：这一类功能在设置里关掉了。不计入成功 / 失败，只累加放行次数并留一条记录。
 * @param {"chat"|"compose"|"vision"} feature 是哪一类功能的请求
 */
export function recordPass(feature) {
	const state = readState();
	patchState({ passed: (state.passed ?? 0) + 1, history: pushHistory(state.history, { pass: true, feature, t: Date.now() }) });
}

/**
 * 记录一次「测试模型」的结果（不计入累计次数）。只存这几项，模型的回答不存。
 * @param {{ok:boolean,ms:number,provider?:string,model?:string,error?:string}} result 测试结果
 */
export function recordTest({ ok, ms, provider, model, error }) {
	patchState({ test: cleanRecord({ ok, ms, provider, model, t: Date.now(), error }) });
}

/** 清除累计次数、放行次数、请求记录、最近一次请求和测试结果（余额缓存和已生成的图片不动） */
export function resetStats() {
	clearStages();
	patchState({ ok: 0, fail: 0, passed: 0, last: undefined, test: undefined, history: undefined });
}

/**
 * 保存余额查询结果，用于一段时间内不重复请求。
 * @param {{id:string,text:string}} balance 余额文本与它属于哪个账号（服务商 + 密钥指纹）
 */
export function saveBalance(balance) {
	patchState({ balance: { ...balance, t: Date.now() } });
}

const chunkKey = (id, index) => `${IMAGE_PREFIX}${id}${index ? `_${index}` : ""}`;

/** 把图片按块存进 Surge 本地存储（有一块写失败就撤回已写的），再按张数和块数淘汰最旧的 */
export function saveImage({ id, mime, b64, bytes, frames }) {
	const parts = Math.max(1, Math.ceil(bytes ? bytes.length / CHUNK_BYTES : b64.length / CHUNK_CHARS));
	const written = [];
	try {
		for (let index = 0; index < parts; index++) {
			const key = chunkKey(id, index);
			const piece = bytes
				? bytesToBase64(bytes.subarray(index * CHUNK_BYTES, (index + 1) * CHUNK_BYTES))
				: b64.slice(index * CHUNK_CHARS, (index + 1) * CHUNK_CHARS);
			written.push(key);
			if (Storage.setItem(key, index ? { b64: piece } : { mime, b64: piece, ...(parts > 1 && { parts }) }) === false) throw new Error(`图片没能写进 ${APP} 本地存储。`);
		}
	} catch (error) {
		for (const key of written) Storage.removeItem(key);
		throw error;
	}
	const kept = [...(readState().images ?? []).map(entry => (typeof entry === "string" ? { id: entry, n: 1 } : entry)), { id, n: parts, ...(frames > 1 && { frames }) }];
	let chunks = kept.reduce((sum, entry) => sum + entry.n, 0);
	while (kept.length > 1 && (kept.length > KEEP_IMAGES || chunks > KEEP_CHUNKS)) {
		const old = kept.shift();
		chunks -= old.n;
		for (let index = 0; index < old.n; index++) Storage.removeItem(chunkKey(old.id, index));
	}
	patchState({ images: kept });
}

/** Siri 取图时直接按块写入最终字节数组，只有面板预览才需要完整的 Base64。 */
export function loadImage(id, { binary = false } = {}) {
	let head = Storage.getItem(chunkKey(id, 0));
	const parts = head?.parts ?? 1;
	if (typeof head?.b64 !== "string" || !Number.isInteger(parts) || parts < 1 || parts > MAX_CHUNKS) return null;
	if (binary) {
		const mime = head.mime;
		// 尾块决定总长度，先把它写到末尾，后续每次只保留当前块。
		let tail = parts === 1 ? head.b64 : Storage.getItem(chunkKey(id, parts - 1))?.b64;
		if (typeof tail !== "string") return null;
		const bytes = new Uint8Array((parts - 1) * CHUNK_BYTES + base64ByteLength(tail));
		decodeBase64Into(tail, bytes, (parts - 1) * CHUNK_BYTES);
		tail = null;
		for (let index = 0; index < parts - 1; index++) {
			const piece = index === 0 ? head.b64 : Storage.getItem(chunkKey(id, index))?.b64;
			if (typeof piece !== "string") return null;
			if (decodeBase64Into(piece, bytes, index * CHUNK_BYTES) !== CHUNK_BYTES) return null;
			head = null;
		}
		return { mime, bytes };
	}
	const pieces = [head.b64];
	for (let index = 1; index < parts; index++) {
		const piece = Storage.getItem(chunkKey(id, index))?.b64;
		if (typeof piece !== "string") return null;
		pieces.push(piece);
	}
	return { mime: head.mime, b64: pieces.join("") };
}
