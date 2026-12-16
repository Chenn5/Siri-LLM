import { randomHex } from "./bytes.mjs";

/** 请求脚本的 WebView 可以直接解码 UTF-8。JavaScriptCore 里按小块还原字符。 */
function decode(bytes) {
	if (typeof TextDecoder === "function") return new TextDecoder().decode(bytes);
	const chunks = [];
	for (let i = 0; i < bytes.length; i += 8192) chunks.push(String.fromCharCode.apply(null, bytes.subarray(i, i + 8192)));
	const raw = chunks.join("");
	return /[\x80-\xff]/.test(raw) ? decodeURIComponent(escape(raw)) : raw;
}

/** 提取 data URL 中的大段 Base64，保留原请求的字节视图，只把其余 JSON 解码成文字。 */
export function parseScreenRequest(bytes, photos) {
	const pieces = [];
	const marker = '"data:';
	let from = 0;
	for (let i = bytes.indexOf(34); i !== -1; i = bytes.indexOf(34, i + 1)) {
		// JSON 字符串以 "data: 开头。只在大图字段内跳过解码，其他内容由 JSON.parse 处理。
		if (bytes[i - 1] === 92 || String.fromCharCode(...bytes.subarray(i, i + marker.length)) !== marker) continue;
		const end = bytes.indexOf(34, i + marker.length);
		const comma = bytes.indexOf(44, i + marker.length);
		if (comma < 0 || end - comma <= 65536) continue;
		const prefix = decode(bytes.subarray(from, comma + 1));
		if (!/"url"\s*:\s*"data:[^";,]+;base64,$/.test(prefix)) continue;
		const data = bytes.subarray(comma + 1, end);
		if (!isBase64Field(data)) continue;
		const slot = "__screen_" + randomHex(16);
		photos.set(slot, data);
		pieces.push(prefix, slot);
		from = end;
		i = end;
	}
	pieces.push(decode(bytes.subarray(from)));
	return JSON.parse(pieces.join(""));
}

/** 原样拼入 JSON 字符串的内容只能是 Base64 字符或 JSON 转义的斜杠。 */
function isBase64Field(data) {
	for (let i = 0; i < data.length; i++) {
		const c = data[i];
		if ((c >= 65 && c <= 90) || (c >= 97 && c <= 122) || (c >= 48 && c <= 57) || c === 43 || c === 47 || c === 61 || c === 45 || c === 95) continue;
		if (c === 92 && data[i + 1] === 47) {
			i++;
			continue;
		}
		return false;
	}
	return true;
}

/** 文字已经过 JSON 和 Unicode 转义，图片为原始 Base64 字节或前文中的 ASCII 字符串。 */
export function joinScreenBody(pieces, photos) {
	const size = pieces.reduce((n, part, i) => n + part.length + (i ? photos[i - 1].length : 0), 0);
	const out = new Uint8Array(size);
	let pos = 0;
	const append = value => {
		if (typeof value === "string") {
			for (let i = 0; i < value.length; i++) out[pos++] = value.charCodeAt(i);
		} else {
			out.set(value, pos);
			pos += value.length;
		}
	};
	append(pieces[0]);
	for (let i = 1; i < pieces.length; i++) {
		append(photos[i - 1]);
		append(pieces[i]);
	}
	return out;
}

/** 二进制请求规则的本地响应也以 UTF-8 字节交还。 */
export function encodeScreenReply(text) {
	if (typeof TextEncoder === "function") return new TextEncoder().encode(text);
	return Uint8Array.from(unescape(encodeURIComponent(text)), c => c.charCodeAt(0));
}
