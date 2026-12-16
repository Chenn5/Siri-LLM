import { randomHex } from "./bytes.mjs";
import { MODULE_ID } from "./constants.mjs";
import { Storage } from "./deps.mjs";

const KEY = MODULE_ID + "Stages";
const LIMIT = 8;

/** 与统计分开保存，脚本中断时也能看到上次写入的阶段。 */
export function readStages() {
	const rows = Storage.getItem(KEY, []);
	return Array.isArray(rows) ? rows : [];
}

export const clearStages = () => Storage.removeItem(KEY);

/** 只传固定阶段名和数值。不写入请求、响应、地址或错误原文。 */
export function startStages(kind) {
	const row = { id: randomHex(12), kind, steps: [] };
	return (name, { kind, bytes, status, end } = {}) => {
		if (kind) row.kind = kind;
		if (end) row.end = end;
		const step = { name, t: Date.now() };
		if (Number.isFinite(bytes)) step.bytes = bytes;
		if (Number.isFinite(Number(status))) step.status = Number(status);
		row.steps.push(step);
		try {
			const others = readStages().filter(item => item.id !== row.id);
			Storage.setItem(KEY, [row, ...others.slice(0, LIMIT - 1)]);
		} catch {
			// 日志存储失败不影响当前请求。
		}
	};
}
