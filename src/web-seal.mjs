import { gcm } from "@noble/ciphers/aes.js";
import { base64ToBytes, decodeUtf8 } from "./bytes.mjs";
import { MODULE_ID } from "./constants.mjs";
import { Storage } from "./deps.mjs";

// 每个操作只保留一个短时密钥，避免自动查询余额与手动保存互相覆盖。
const slot = action => MODULE_ID + "PanelOnce_" + action;

export function preparePost(action, probe, key) {
	if (typeof key !== "string" || key.length !== 44 || base64ToBytes(key).length !== 32) return false;
	return Storage.setItem(slot(action), { probe, key, t: Date.now() }) !== false;
}

export function openPost(action, probe, { iv, box }) {
	const name = slot(action);
	const once = Storage.getItem(name, null);
	if (!once || once.probe !== probe) return;
	if (Storage.removeItem(name) === false || Date.now() - once.t > 30_000) return;
	try {
		const nonce = base64ToBytes(iv);
		if (nonce.length !== 12) return;
		const clear = gcm(base64ToBytes(once.key), nonce).decrypt(base64ToBytes(box));
		const message = JSON.parse(decodeUtf8(clear));
		if (message.action === action) return message;
	} catch {
		// 无效密文不进入业务接口，也不把解密错误写进日志。
	}
}
