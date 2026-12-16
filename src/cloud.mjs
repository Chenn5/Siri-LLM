import { randomHex } from "./bytes.mjs";
import { MODULE_ID } from "./constants.mjs";
import { Storage } from "./deps.mjs";

// 删除所需的索引独立于追问缓存。不存密钥、请求头、图片和对话内容。
const KEY = MODULE_ID + "CloudImages";
const LIMIT = 1000;

export function cloudRecords() {
	const rows = Storage.getItem(KEY, []);
	return Array.isArray(rows) ? rows : [];
}

export const writeCloud = rows => Storage.setItem(KEY, rows) !== false;
export const sameService = (row, cfg) => row.provider === cfg.provider && row.baseURL === cfg.baseURL;

/** 兼容旧版仍可读的最后一轮。重复读取时复用同一组。 */
export function trackResponse(cfg, group, id, t = Date.now()) {
	const rows = cloudRecords();
	let row = rows.find(item => sameService(item, cfg) && (group ? item.group === group : item.ids.includes(id)));
	if (row?.ids.includes(id)) return row.group;
	if (!row) {
		const { provider, baseURL, model, label } = cfg;
		row = { group: group || randomHex(16), provider, baseURL, model, label, ids: [], legacy: !group };
		rows.push(row);
	}
	row.ids.push(id);
	row.t = t;
	return writeCloud(rows) ? row.group : null;
}

/** 追问只能使用已完成的响应。删除记录还要覆盖未完成的回答和后续工具失败。 */
export function startCloud(cfg, sessionId, previous) {
	const group = previous?.group || randomHex(16);
	const cloud = {
		sessionId, previous, group,
		remember(response) {
			if (!response || response.store === false || typeof response.id !== "string" || !response.id) return;
			if (response.object !== "response" && !Array.isArray(response.output)) return;
			try {
				if (trackResponse(cfg, group, response.id)) return;
			} catch {
				// 本轮回答仍然交给 Siri。
			}
			cloud.untracked = true;
			cfg.stage("未能保存云端删除记录");
		},
	};
	return cloud;
}

/** 索引满时保留已有的删除入口，暂停请求保存新响应。 */
export function cloudRoom() {
	try {
		return cloudRecords().reduce((n, row) => n + row.ids.length, 0) < LIMIT;
	} catch {
		return false;
	}
}
