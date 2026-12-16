/** 随面板发送到浏览器，函数内只使用 Web API。每次操作单独生成临时密钥。 */
export async function panelPost(boot, action, body, send = fetch) {
	const { gate, token } = boot;
	if (!globalThis.crypto?.subtle || !gate) throw new Error("当前页面无法加密，请重新打开设置面板。");
	const post = data => send("api/" + action, {
		method: "POST", mode: "same-origin", credentials: "omit", cache: "no-store", redirect: "error", referrerPolicy: "no-referrer",
		headers: { "Content-Type": "application/json", "X-SiriZhiLian-Probe": gate.slice(0, 32) },
		body: JSON.stringify(data),
	});
	const encode = bytes => {
		let raw = "";
		for (let i = 0; i < bytes.length; i += 8192) raw += String.fromCharCode(...bytes.subarray(i, i + 8192));
		return btoa(raw);
	};
	// 此时没有发送令牌、设置或用户输入。接管中断时丢弃本次随机数。
	const raw = crypto.getRandomValues(new Uint8Array(32));
	const ready = await post({ key: encode(raw) });
	if (ready.status === 401) return ready;
	const proof = gate.slice(32);
	if (ready.status !== 200 || (await ready.json()).proof !== proof) throw new Error("本机未接管面板。");
	const iv = crypto.getRandomValues(new Uint8Array(12));
	const key = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt"]);
	const payload = new TextEncoder().encode(JSON.stringify({ token, action, body: body ?? {} }));
	const box = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, payload);
	// 两次请求之间断连，后一次也只有密文。临时密钥不重发。
	const result = await post({ iv: encode(iv), box: encode(new Uint8Array(box)) });
	if (result.status !== 401 && result.headers.get("X-SiriZhiLian-Proof") !== proof) throw new Error("未收到本机确认。");
	return result;
}
