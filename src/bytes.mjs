/**
 * 字节与 base64、图片格式识别。不依赖 atob / btoa / Buffer / TextDecoder，Surge 的各个脚本引擎里都能用。
 */

/** 读取代理工具提供的字节，保留视图的起点和长度。 */
export function byteView(value) {
	if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
	return Object.prototype.toString.call(value) === "[object ArrayBuffer]" ? new Uint8Array(value) : null;
}

/** WebView 可以直接解码 UTF-8。JavaScriptCore 里按小块还原字符。 */
export function decodeUtf8(bytes) {
	if (typeof TextDecoder === "function") return new TextDecoder().decode(bytes);
	const chunks = [];
	for (let i = 0; i < bytes.length; i += 8192) chunks.push(String.fromCharCode.apply(null, bytes.subarray(i, i + 8192)));
	const raw = chunks.join("");
	return /[\x80-\xff]/.test(raw) ? decodeURIComponent(escape(raw)) : raw;
}

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
/** 字符 → 6 位数值；同时接受 URL 安全写法的 - 和 _。不是 base64 的字符（空白、换行、= 补位）是 255 */
const LOOKUP = (() => {
	const table = new Uint8Array(128).fill(255);
	for (let i = 0; i < ALPHABET.length; i++) table[ALPHABET.charCodeAt(i)] = i;
	table[45] = 62;
	table[95] = 63;
	return table;
})();

/** 一个字符的 6 位数值；不是 base64 字符（含非 ASCII）时是 255 */
const sextet = code => (code < 128 ? LOOKUP[code] : 255);

/** 统计 Base64 字符串或 JSON 中的 Base64 字节片段，忽略转义斜杠的反斜杠。 */
export function base64ByteLength(text) {
	let valid = 0;
	for (let i = 0; i < text.length; i++) if (sextet(typeof text === "string" ? text.charCodeAt(i) : text[i]) !== 255) valid++;
	return Math.floor((valid * 3) / 4);
}

/**
 * 字节 → base64 文本。
 * @param {Uint8Array} bytes 原始字节
 * @returns {string} 带 = 补位的 base64
 */
export function bytesToBase64(bytes) {
	const parts = [];
	const total = bytes.length;
	// 每 3000 字节攒一段再拼接，避免一个字符一个字符地拼超长字符串
	for (let start = 0; start < total; start += 3000) {
		const piece = [];
		const end = Math.min(start + 3000, total);
		for (let i = start; i < end; i += 3) {
			const a = bytes[i];
			const b = i + 1 < total ? bytes[i + 1] : 0;
			const c = i + 2 < total ? bytes[i + 2] : 0;
			piece.push(ALPHABET[a >> 2] + ALPHABET[((a & 3) << 4) | (b >> 4)] + (i + 1 < total ? ALPHABET[((b & 15) << 2) | (c >> 6)] : "=") + (i + 2 < total ? ALPHABET[c & 63] : "="));
		}
		parts.push(piece.join(""));
	}
	return parts.join("");
}

/**
 * base64 文本 → 字节。空白、换行、= 补位都会被忽略，也接受 URL 安全写法。
 * 边读边跳过，不先生成一份清洗过的长字符串：几 MB 的图片多一份拷贝，手机上的脚本内存就吃紧了。
 * @param {string} text base64 文本
 * @returns {Uint8Array} 解码后的字节
 */
export function base64ToBytes(text) {
	const out = new Uint8Array(base64ByteLength(text));
	decodeBase64Into(text, out, 0);
	return out;
}

/** 把独立的 Base64 块直接解码到图片的对应位置。每块都从完整的 4 字符组开始。 */
export function decodeBase64Into(text, out, offset) {
	let written = offset;
	let buffer = 0;
	let bits = 0;
	for (let i = 0; i < text.length; i++) {
		const value = sextet(text.charCodeAt(i));
		if (value === 255) continue;
		buffer = (buffer << 6) | value;
		bits += 6;
		if (bits >= 8) {
			bits -= 8;
			out[written++] = (buffer >> bits) & 0xff;
			buffer &= (1 << bits) - 1;
		}
	}
	return written - offset;
}

/**
 * 随机的十六进制字符串，用作各种 ID。不涉及安全，所以直接用 Math.random。
 * @param {number} length 字符数
 * @returns {string} 小写十六进制
 */
export const randomHex = length => Array.from({ length }, () => Math.floor(Math.random() * 16).toString(16)).join("");

/** 保留大图的原始字符串切片，JSON.parse 只处理其余字段。含转义的值交给标准解析器。 */
export function parseImageJSON(text) {
	if (text.length < 65536) return JSON.parse(text);
	const field = /"(?:url|b64_json|b64|data)"\s*:\s*"/.exec(text);
	if (!field) return JSON.parse(text);
	const start = field.index + field[0].length;
	const end = text.indexOf('"', start);
	if (end - start < 65536) return JSON.parse(text);
	const value = text.slice(start, end);
	if (/[^A-Za-z0-9+/=;:.,_-]/.test(value)) return JSON.parse(text);
	const slot = "__image_" + randomHex(16) + "__";
	return JSON.parse(text.slice(0, start) + slot + text.slice(end), (_, part) => part === slot ? value : part);
}

/** 图片格式 → 文件扩展名 */
const EXTENSIONS = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif" };

/** 标准 Base64 的每 4 个字符表示 3 个字节，末尾补位不计入文件大小。 */
export const imageByteLength = data => typeof data === "string"
	? data.length / 4 * 3 - (data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0)
	: data.length;

/** 只取头部、JPEG 标记或 GIF 子块所需的字节，跳过压缩像素。 */
function base64ByteAt(data, index) {
	const pos = Math.floor(index * 4 / 3);
	const pair = (sextet(data.charCodeAt(pos)) << 6) | sextet(data.charCodeAt(pos + 1));
	return (pair >> (4 - index % 3 * 2)) & 255;
}

/** 按 GIF 块边界数帧。跳过调色板和压缩数据，避免把像素里的 0x2c 当作新帧。 */
function gifFrames(at, length) {
	const paletteBytes = flags => (flags & 0x80 ? 3 * (2 << (flags & 7)) : 0);
	let offset = 13 + paletteBytes(at(10));
	let frames = 0;
	while (offset < length) {
		const block = at(offset++);
		if (block === 0x3b) return frames;
		if (block === 0x21) {
			offset++; // 扩展标签
		} else if (block === 0x2c) {
			offset += 9 + paletteBytes(at(offset + 8)) + 1; // 帧描述符、局部调色板、LZW 初始码长
			if (!at(offset)) return 0;
			frames++;
		} else return 0;
		while (offset < length && at(offset)) offset += 1 + at(offset);
		offset++; // 数据子块的结束字节
	}
	return 0;
}

/**
 * 看字节头识别图片格式，并读出宽高（Siri 要用它来排版）。
 * 支持 PNG、JPEG、WebP、GIF。认不出来时按 PNG、1024×1024 处理。
 * @param {Uint8Array|string} data 图片字节或标准 Base64 字符串
 * @returns {{mime:string,ext:string,width:number,height:number,known:boolean,frames?:number}} 格式信息，GIF 用逻辑画布宽高
 */
export function describeImage(data) {
	const length = imageByteLength(data);
	const at = typeof data === "string" ? i => base64ByteAt(data, i) : i => data[i];
	const be32 = i => ((at(i) << 24) | (at(i + 1) << 16) | (at(i + 2) << 8) | at(i + 3)) >>> 0;
	const be16 = i => (at(i) << 8) | at(i + 1);
	const le16 = i => at(i) | (at(i + 1) << 8);
	const le24 = i => at(i) | (at(i + 1) << 8) | (at(i + 2) << 16);
	const ascii = (i, n) => String.fromCharCode(...Array.from({ length: n }, (_, j) => at(i + j)));
	const result = (mime, width, height) => ({ mime, ext: EXTENSIONS[mime], width, height, known: true });

	// PNG：8 字节签名，宽高在 IHDR 里
	if (length >= 24 && at(0) === 0x89 && ascii(1, 3) === "PNG") return result("image/png", be32(16), be32(20));

	if (length >= 13 && ["GIF87a", "GIF89a"].includes(ascii(0, 6))) {
		return { ...result("image/gif", le16(6), le16(8)), frames: gifFrames(at, length) };
	}

	// JPEG：FF D8 开头，逐段找 SOF 标记（C0~CF，去掉 C4 / C8 / CC）
	if (length >= 4 && at(0) === 0xff && at(1) === 0xd8) {
		let i = 2;
		while (i + 9 < length) {
			if (at(i) !== 0xff) {
				i++;
				continue;
			}
			const marker = at(i + 1);
			if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return result("image/jpeg", be16(i + 7), be16(i + 5));
			i += marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7) ? 2 : 2 + be16(i + 2);
		}
		return result("image/jpeg", 1024, 1024);
	}

	// WebP：RIFF....WEBP，后面是 VP8X / VP8L / VP8 三种之一
	if (length >= 30 && ascii(0, 4) === "RIFF" && ascii(8, 4) === "WEBP") {
		const kind = ascii(12, 4);
		if (kind === "VP8X") return result("image/webp", 1 + le24(24), 1 + le24(27));
		if (kind === "VP8L") return result("image/webp", 1 + (((at(22) & 0x3f) << 8) | at(21)), 1 + (((at(24) & 0x0f) << 10) | (at(23) << 2) | ((at(22) & 0xc0) >> 6)));
		if (kind === "VP8 ") return result("image/webp", le16(26) & 0x3fff, le16(28) & 0x3fff);
		return result("image/webp", 1024, 1024);
	}

	return { mime: "image/png", ext: "png", width: 1024, height: 1024, known: false };
}
