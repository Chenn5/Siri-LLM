/** 供日志、旧记录和来源标题使用。先遮蔽再截短，避免残留值的前半段。 */
export function redact(value) {
	return String(value)
		.replace(/\b(?:authorization|(?:set-)?cookie|(?:x-)?api[-_ ]?key|access_token|previous_response_id|prompt|input_text)["']?\s*[:=][^\r\n]*/gi, "[已隐藏]")
		.replace(/\b(?:bearer\s+|sk-|xai-|resp_|sess_|call_)[\w.+/=-]+/gi, "[已隐藏]")
		.replace(/data:image\/[^,\s]+,[\w+/=-]*|[a-z0-9+/_-]{96,}={0,2}/gi, "[已隐藏]")
		.replace(/(https?:\/\/)(?:[^/\s?#]*@)?([^?#\s"']*)[?#]?[^\s"']*/gi, "$1$2");
}

// 上游和网络异常可能回显任意请求片段。只保留状态码或本机可辨认的错误类别。
function diagnostic(message) {
	const status = new RegExp("上游返回 (\\d{3})").exec(message)?.[1];
	if (status) {
		const hint = { 401: "密钥无效", 403: "访问被拒绝", 429: "请求太频繁" }[status];
		if (message.includes("没有读到响应正文")) return "上游返回 " + status + "，但脚本没有读到响应正文。";
		return "上游返回 " + status + (hint ? "：" + hint : "");
	}
	for (const reason of ["连不上模型服务", "连不上画图服务", "下载图片失败", "上游报错", "上游返回的不是 JSON", "上游没有出图", "上游只回了文字", "上游拦截了这个描述", "搜索请求失败"]) {
		if (message.startsWith(reason)) return reason;
	}
	if (message.includes("is not valid JSON") || message.includes("JSON Parse error")) return "数据格式有误";
	return redact(message).slice(0, 200);
}

/** 最近请求只留来源的公开路径。Siri 回答里的引用保持完整。 */
export function cleanRecord(entry, question) {
	if (!entry) return entry;
	const clean = { ...entry };
	if (entry.error) clean.error = diagnostic(entry.error);
	for (const key of ["model", "label", "provider", "warning"]) if (entry[key]) clean[key] = redact(entry[key]);
	if (entry.sources) clean.sources = entry.sources.map(({ title, url }) => ({
		title: redact(question ? title.replaceAll(question, "[已隐藏]") : title),
		url: redact(url.split(/[?#]/, 1)[0]),
	}));
	return clean;
}
