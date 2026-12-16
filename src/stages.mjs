import { randomHex } from "./bytes.mjs";
import { MODULE_ID, VERSION } from "./constants.mjs";
import { Storage } from "./deps.mjs";

const KEY = MODULE_ID + "Stages";
const LIMIT = 8;

/** 与统计分开保存，脚本中断时也能看到上次写入的阶段。 */
export function readStages(last) {
	const stored = Storage.getItem(KEY, []);
	const rows = Array.isArray(stored) ? stored : [];
	if (!last || rows.some(row => row.id === last.id && row.end)) return rows;
	// 单独的进度记录没有写全时，最近一次对话仍有随结果保存的阶段。
	return [last, ...rows.filter(row => row.id !== last.id)].sort((a, b) => b.steps.at(-1).t - a.steps.at(-1).t).slice(0, LIMIT);
}

export const clearStages = () => Storage.removeItem(KEY);

/** 只传固定阶段名和数值。不写入请求、响应、地址或错误原文。 */
export function startStages(kind) {
	const row = { id: randomHex(12), version: VERSION, kind, steps: [] };
	return (name, { kind, bytes, declaredBytes, status, end } = {}) => {
		if (kind) row.kind = kind;
		if (end) row.end = end;
		const step = { name, t: Date.now() };
		if (Number.isFinite(bytes)) step.bytes = bytes;
		if (Number.isFinite(declaredBytes)) step.declaredBytes = declaredBytes;
		if (Number.isFinite(Number(status))) step.status = Number(status);
		row.steps.push(step);
		try {
			const others = readStages().filter(item => item.id !== row.id);
			Storage.setItem(KEY, [row, ...others.slice(0, LIMIT - 1)]);
		} catch {
			// 日志存储失败不影响当前请求。
		}
		return row;
	};
}
