import { panelPost } from "../src/web-post.mjs";

/** 用浏览器同一套提交代码驱动各代理工具，保留原始响应给路由测试。 */
export async function postPanel(store, token, action, body, deliver) {
	const gate = JSON.parse(store.get("SiriZhiLianPanelToken")).gate || "0".repeat(64);
	let reply, status;
	try {
		await panelPost({ token, gate }, action, body, async (_, init) => {
			reply = await deliver({ ...init, headers: { ...init.headers, "sec-fetch-site": "same-origin" } });
			const response = reply.response ?? reply;
			status = typeof response.status === "number" ? response.status : Number(response.status.split(" ")[1]);
			return { status, headers: new Headers(response.headers), json: async () => JSON.parse(response.body) };
		});
	} catch (error) {
		if (!(status >= 400)) throw error;
	}
	return reply;
}
