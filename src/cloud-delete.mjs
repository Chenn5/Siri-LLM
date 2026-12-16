import { cloudRecords, sameService, writeCloud } from "./cloud.mjs";
import { fetch } from "./deps.mjs";
import { endpoint, requestHeaders } from "./llm.mjs";
import { forgetCloud, readSessions } from "./session.mjs";

const matches = (row, cfg) => cfg.ok && cfg.format === "responses" && sameService(row, cfg);

/** 面板只接收本机分组号和摘要，响应标识和实际地址留在脚本里。 */
export function listCloud(cfg) {
	readSessions();
	return {
		ok: true,
		rows: cloudRecords().sort((a, b) => b.t - a.t).map(row => ({
			group: row.group, t: row.t, label: row.label || row.provider, model: row.model,
			count: row.ids.length, legacy: row.legacy, available: matches(row, cfg),
		})),
	};
}

async function removeResponse(cfg, id) {
	if (!id || id === "." || id === "..") return "failed";
	try {
		const result = await fetch({
			method: "DELETE", url: endpoint(cfg.baseURL, "/responses") + "/" + encodeURIComponent(id),
			headers: requestHeaders(cfg), timeout: 10, redirection: false, ...(cfg.policy && { policy: cfg.policy }),
		});
		if (result.status === 404) return "unknown";
		if (result.status < 200 || result.status >= 300) return "failed";
		const body = JSON.parse(result.body);
		return body?.deleted === true && body.id === id ? "deleted" : "unknown";
	} catch {
		return "unknown";
	}
}

/** 每批从后往前删，失败的留在原处供手动重试。不会删到确认后新增的轮次。 */
export async function deleteCloud(cfg, { group, end }) {
	const row = cloudRecords().find(item => item.group === group);
	if (!row || !matches(row, cfg)) return { ok: false, error: "请选择原服务商和 Responses 接口，刷新记录后再删除。" };
	if (!Number.isInteger(end) || end < 1 || end > row.ids.length) return { ok: false, error: "记录有变化，请刷新后再试。" };
	forgetCloud(null, group);
	const next = Math.max(0, end - 4);
	const ids = row.ids.slice(next, end).reverse();
	const result = { ok: true, deleted: 0, failed: 0, unknown: 0, next };
	const removed = new Set();
	for (const id of ids) {
		const status = await removeResponse(cfg, id);
		result[status]++;
		if (status === "deleted") removed.add(id);
	}
	if (removed.size) {
		const rows = cloudRecords();
		const current = rows.find(item => item.group === group);
		if (current) current.ids = current.ids.filter(id => !removed.has(id));
		if (!writeCloud(rows.filter(item => item.ids.length))) result.error = "本机删除记录更新失败，请刷新后核对。";
	}
	return result;
}
