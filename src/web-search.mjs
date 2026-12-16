/** Responses 里的联网搜索和绘图由面板统一管理，自定义服务商可以继续带其他工具。 */
const isSearch = tool => tool?.type === "web_search" || tool?.type === "web_search_preview" || tool?.type === "web_search_preview_2025_03_11";
const isDrawing = tool => tool?.type === "function" && tool.name === "generate_image";
const SOURCES = "web_search_call.action.sources";

export function responsesBody(body, extra, mode) {
	const result = { ...body, ...extra };
	const custom = Array.isArray(extra?.tools) ? extra.tools : [];
	const tools = [...(body.tools ?? []), ...custom.filter(tool => !isSearch(tool) && !isDrawing(tool))];
	const include = (Array.isArray(extra?.include) ? extra.include : []).filter(name => name !== SOURCES);
	if (mode === "auto" || mode === "required") {
		tools.push(custom.find(tool => tool?.type === "web_search") ?? { type: "web_search" });
		include.push(SOURCES);
		result.tool_choice = mode;
		const instruction = mode === "required"
			? "本次必须先使用 web_search 联网搜索，再根据结果回答或调用绘图工具。"
			: "用户要求联网查询或问题需要最新信息时，使用 web_search。普通对话和单纯绘图无需搜索。";
		result.instructions += "\n" + instruction + "搜索后请在相关句子处标明网页来源。";
	} else if (isSearch(result.tool_choice) || isDrawing(result.tool_choice) || (!tools.length && custom.length)) {
		delete result.tool_choice;
	}
	if (tools.length) result.tools = tools;
	else delete result.tools;
	if (include.length) result.include = include;
	else delete result.include;
	return result;
}

/** 只保留能打开的网页。面板显示标题，Siri 的回答内使用 Markdown 链接。 */
function sourceOf(item) {
	const url = typeof item?.url === "string" ? item.url.trim() : "";
	const host = /^https?:\/\/([^/?#\s]+)[^\s]*$/i.exec(url)?.[1];
	if (!host) return null;
	const title = typeof item.title === "string" ? item.title.replace(/\s+/g, " ").trim() : "";
	return { url, title: title || host };
}

const sourceLink = ({ title, url }) => "[" + title.replace(/[\[\]]/g, "") + "](" + url.replaceAll("(", "%28").replaceAll(")", "%29") + ")";
export const sourceLine = sources => "来源 " + sources.map(sourceLink).join(" · ");

/** 引用位置相对每段 output_text。保留已链接的文字，其他引用插在对应句子后面。 */
function cite(part, sources) {
	let text = part.text ?? "";
	const inserts = [];
	for (const note of part.annotations ?? []) {
		if (note.type !== "url_citation") continue;
		const source = sourceOf(note);
		if (!source) continue;
		sources.set(source.url, source);
		if (text.includes("](" + source.url + ")")) continue;
		const end = Number.isInteger(note.end_index) && note.end_index >= 0 ? Math.min(note.end_index, text.length) : text.length;
		if (!inserts.some(item => item.end === end && item.source.url === source.url)) inserts.push({ end, source });
	}
	for (const { end, source } of inserts.sort((a, b) => b.end - a.end)) {
		text = text.slice(0, end) + " " + sourceLink(source) + text.slice(end);
	}
	return text;
}

/** 以已完成的调用判断是否联网。引用和查阅过的网页分开处理，查询词不进入请求记录。 */
export function searchResult(output, parts) {
	const calls = output.filter(item => item.type === "web_search_call");
	const completed = calls.filter(call => call.status === "completed");
	const search = completed.length ? "used" : calls.length ? "failed" : undefined;
	const sources = new Map();
	let text = parts.map(part => cite(part, sources)).join("");
	if (!sources.size && completed.length) {
		for (const call of completed) {
			for (const item of call.action?.sources ?? []) {
				const source = sourceOf(item);
				if (source && sources.size < 5) sources.set(source.url, source);
			}
		}
		if (text.trim() && sources.size) text += "\n\n查阅网页 " + [...sources.values()].map(sourceLink).join(" · ");
	}
	return { text, ...(search && { search }), ...(sources.size && { sources: [...sources.values()] }) };
}
