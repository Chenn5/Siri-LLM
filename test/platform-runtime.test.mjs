import assert from "node:assert/strict";
import { basename } from "node:path";
import { test } from "node:test";
import vm from "node:vm";
import { build } from "esbuild";
import { bundleOptions } from "../bundle-options.mjs";
import { bytesToBase64 } from "../src/bytes.mjs";
import { ENTRY_PATH, OAUTH_HOST, PANEL_PATH, SIRI_HOST } from "../src/constants.mjs";
import { composeBody, fakePng, joinDeltas, parseFrames, penguinGif, reply, siriBody, startFakeProvider, startUpstream, visionBody } from "./helpers.mjs";
import { renderModule } from "../src/module.mjs";
import { postPanel } from "./panel-wire.mjs";
import { createLoon, createQuantumultX, createShadowrocket, createStash } from "./platform-env.mjs";

/**
 * 在 Shadowrocket、Quantumult X、Loon、Stash 的模拟环境里跑最终打包出来的脚本（和 bundle.test.mjs 一样用发布的文件，不用源码）。
 * 模拟环境只有各自工具的全局变量；只验证脚本和各工具文档里写的接口对得上，不等于真机验证。
 */
const { outputFiles } = await build({ ...bundleOptions, write: false, logLevel: "silent" });
const code = Object.fromEntries(outputFiles.map(file => [basename(file.path), file.text]));

const SIRI_URL = `https://${SIRI_HOST}/v1/sessions/responses`;
const ask = JSON.stringify(siriBody([{ type: "text", text: "嘿Siri你好" }]));
const openaiReply = content => ({ choices: [{ message: { content } }] });
const toolCall = args => ({ choices: [{ message: { content: null, tool_calls: [{ type: "function", function: { name: "generate_image", arguments: JSON.stringify(args) } }] } }] });

/** 在沙盒里跑一个打包文件，返回 $done 收到的参数 */
function run(env, file, { argument, body, url = SIRI_URL, headers = {}, method = "POST", trigger } = {}) {
	env.done.length = 0;
	const sandbox = { ...env.globals, console: { log() {} }, $argument: argument, $trigger: trigger, $request: { url, method, headers, body } };
	vm.createContext(sandbox);
	vm.runInContext(code[file], sandbox, { filename: file });
	return env.waitDone();
}

function panelRequest(env, token, action, body = {}, argument) {
	return postPanel(env.store, token, action, body, init => run(env, "SiriZhiLian.web.js", { ...init, argument, url: `https://${OAUTH_HOST}${PANEL_PATH}api/${action}` }));
}

/** Quantumult X 没有模块参数，Stash 的覆写参数要自己传 $argument：不传时设置只能是设置面板存下来的 */
const saveSettings = (env, settings) => env.store.set("SiriZhiLianSettings", JSON.stringify(settings));
const relaySettings = up => ({ Provider: "relay", RelayURL: `${up.url}/v1`, RelayModel: "m", RelayKey: "k" });

test("Quantumult X：请求脚本走通一次 Siri 请求，交给 $done 的是 QX 的响应形状，设置和状态都在 $prefs 里", async t => {
	const up = await startUpstream((_, res) => reply(res, openaiReply("来自 QX 的回答")));
	t.after(() => up.close());
	const qx = createQuantumultX();
	saveSettings(qx, relaySettings(up));
	const out = await run(qx, "SiriZhiLian.request.js", { body: ask });
	assert.equal(qx.done.length, 1);
	assert.equal(out.status, "HTTP/1.1 200 OK", "QX 要状态行，不是 { response }");
	assert.ok(!("response" in out));
	assert.match(out.headers["Content-Type"], /text\/event-stream/);
	assert.equal(joinDeltas(parseFrames(out.body)).json.content, "来自 QX 的回答");
	assert.equal(JSON.parse(qx.store.get("SiriZhiLian")).ok, 1);
	assert.equal(up.requests[0].headers.authorization, "Bearer k");
});

test("Quantumult X：配置没填好时，提示去设置面板补（QX 没有模块参数）", async () => {
	const qx = createQuantumultX();
	const out = await run(qx, "SiriZhiLian.request.js", { body: ask });
	assert.equal(joinDeltas(parseFrames(out.body)).json.content, "还没配置好\n原因：Grok 的密钥（GrokKey）没填。\n处理：请在设置面板里补上（iOS 设置 > 千问 > 反馈与申诉）。");
});

test("Quantumult X：放行 = 自己把原请求发给原服务器，响应原样交回（去掉长度和编码头），请求头和请求体照原样带上", async t => {
	const up = await startUpstream((_, res) => {
		res.writeHead(200, { "content-type": "text/event-stream", "x-upstream": "1" });
		res.end("data: 原服务器的回答\n\n");
	});
	t.after(() => up.close());
	const qx = createQuantumultX();
	qx.route = url => url.replace(`https://${SIRI_HOST}`, up.url);
	saveSettings(qx, { EnableChat: "0" });
	const headers = { Authorization: "Bearer abc", "User-Agent": "Siri (iPhone - Version 27.3.0)", Host: SIRI_HOST, "Content-Length": "999", "Accept-Encoding": "gzip", ":authority": SIRI_HOST };
	const out = await run(qx, "SiriZhiLian.request.js", { body: ask, headers });
	assert.equal(out.status, "HTTP/1.1 200 OK");
	assert.equal(out.body, "data: 原服务器的回答\n\n");
	assert.match(out.headers["content-type"], /text\/event-stream/);
	assert.equal(out.headers["x-upstream"], "1");
	for (const name of ["content-length", "content-encoding", "transfer-encoding", "connection"]) assert.ok(!(name in out.headers), `响应里不该带 ${name}`);
	const seen = up.requests[0];
	assert.equal(seen.method, "POST");
	assert.equal(seen.headers.authorization, "Bearer abc");
	assert.equal(seen.headers["user-agent"], "Siri (iPhone - Version 27.3.0)");
	assert.deepEqual(seen.body, JSON.parse(ask));
	assert.ok(seen.headers.host.startsWith("127.0.0.1"), "Host 不照搬");
	const sent = qx.calls[0];
	for (const name of ["Host", "Content-Length", "Accept-Encoding", ":authority"]) assert.ok(!(name in sent.headers), `转发的请求不带 ${name}`);
});

test("异常回退保护默认开启，Quantumult X 不重发，截图版按字节给出本机错误", async () => {
	for (const env of [createQuantumultX(), createShadowrocket()]) {
		const bytes = !!env.globals.$httpClient;
		const input = '{"input":"敏感文字"';
		const result = await run(env, "SiriZhiLian.request.js", { body: bytes ? new TextEncoder().encode(input) : input });
		const sse = bytes ? new TextDecoder().decode(result.response.body) : result.body;
		assert.match(joinDeltas(parseFrames(sse)).json.content, /已在本机拦截，未转发给千问/);
		assert.doesNotMatch(sse, /敏感文字/);
		assert.equal(env.calls.length, 0);
		assert.equal(env.notifications.length, 0);
		assert.match(env.store.get("SiriZhiLianStages"), /已阻止异常回退/);
	}
});

test("Quantumult X：放行时连不上原服务器，给 502，不会没有响应；看不懂的请求放行时弹通知走 $notify", async () => {
	const qx = createQuantumultX();
	qx.route = () => "http://127.0.0.1:1/v1/sessions/responses";
	saveSettings(qx, { Provider: "grok", GrokKey: "k", BlockFallback: "0" });
	const out = await run(qx, "SiriZhiLian.request.js", { body: JSON.stringify({ hello: 1 }) });
	assert.equal(out.status, "HTTP/1.1 502 Bad Gateway");
	assert.equal(out.body, "Bad Gateway");
	assert.equal(qx.notifications.length, 1);
	assert.equal(qx.notifications[0].title, "Siri 智联");
	assert.equal(qx.notifications[0].subtitle, "请求格式看不懂，已交给千问");
});

test("Quantumult X：画图——上游给网址就用 $task.fetch 的 bodyBytes 下载，图片脚本再原样交回字节", async t => {
	const png = fakePng(640, 480, 2000);
	for (let i = 33; i < png.length; i++) png[i] = (i * 31 + 7) & 255;
	const holder = {};
	const up = await startFakeProvider({
		chat: () => ({ body: toolCall({ prompt: "a penguin", caption: "一只企鹅" }) }),
		image: () => ({ body: { data: [{ url: `${holder.url}/files/a.png` }] } }),
		file: () => ({ bytes: png, type: "image/png" }),
	});
	holder.url = up.url;
	t.after(() => up.close());
	const qx = createQuantumultX();
	saveSettings(qx, { ...relaySettings(up), ImageProvider: "relay", ImageModel: "img" });
	const out = await run(qx, "SiriZhiLian.request.js", { body: JSON.stringify(siriBody([{ type: "text", text: "嘿Siri让千问画一只企鹅" }])) });
	const frames = parseFrames(out.body);
	assert.equal(joinDeltas(frames).json.content, "一只企鹅");
	const url = frames.find(f => f.event.endsWith("images[].added")).data["session.response.choices[].items[].image_generator_call.images[].added"].image.url;
	assert.ok(qx.calls.some(call => call.url.endsWith("/files/a.png")));

	const served = await run(qx, "SiriZhiLian.image.js", { url, method: "GET" });
	assert.equal(served.status, "HTTP/1.1 200 OK");
	assert.equal(served.headers["Content-Type"], "image/png");
	assert.ok(Buffer.from(served.bodyBytes).equals(Buffer.from(png)), "图片字节一个不差");
	assert.equal(served.body, undefined, "二进制内容放在 bodyBytes 里");
});

test("Quantumult X：设置面板——「反馈与申诉」跳到面板，页面知道自己在 QX 里，接口能读到 POST 的请求体并存进 $prefs", async () => {
	const qx = createQuantumultX();
	const origin = `https://${OAUTH_HOST}`;
	const entry = await run(qx, "SiriZhiLian.web.js", { url: `${origin}${ENTRY_PATH}`, method: "GET" });
	assert.equal(entry.status, "HTTP/1.1 302 Found");
	const location = new URL(entry.headers.Location);
	const token = location.searchParams.get("t");
	assert.match(token, /^[0-9a-f]{32}$/);

	const page = await run(qx, "SiriZhiLian.web.js", { url: `${origin}${PANEL_PATH}?t=${token}`, method: "GET" });
	assert.equal(page.status, "HTTP/1.1 200 OK");
	assert.ok(page.body.includes('"app":"Quantumult X"'));

	const post = (action, body) => panelRequest(qx, token, action, body);
	const state = JSON.parse((await post("state", {})).body);
	assert.equal(state.ok, true);
	assert.equal(state.values.Provider, "grok");
	const saved = JSON.parse((await post("save", { set: { Timeout: "45" } })).body);
	assert.equal(saved.ok, true);
	assert.equal(JSON.parse(qx.store.get("SiriZhiLianSettings")).Timeout, "45");
});

test("Loon：$argument 是对象（值可以是数字），请求走通；本地响应还是 { response }，放行是 {}，通知走 $notification", async t => {
	const up = await startUpstream((_, res) => reply(res, openaiReply("来自 Loon 的回答")));
	t.after(() => up.close());
	const loon = createLoon();
	const argument = { ...relaySettings(up), Timeout: 60, EnableChat: "1", LogLevel: "WARN", ImageProvider: "" };
	const out = await run(loon, "SiriZhiLian.request.js", { body: ask, argument });
	assert.equal(out.response.status, 200);
	assert.equal(joinDeltas(parseFrames(out.response.body)).json.content, "来自 Loon 的回答");

	const passThrough = await run(loon, "SiriZhiLian.request.js", { body: JSON.stringify({ hello: 1 }), argument: { ...argument, BlockFallback: "0" } });
	assert.equal(JSON.stringify(passThrough), "{}");
	assert.equal(loon.notifications.length, 1);
	assert.equal(loon.notifications[0].subtitle, "请求格式看不懂，已交给千问");
});

test("Loon：配置没填好时，提示去 Loon 的插件参数补", async () => {
	const loon = createLoon();
	const out = await run(loon, "SiriZhiLian.request.js", { body: ask, argument: { Provider: "claude", ClaudeKey: "" } });
	assert.equal(joinDeltas(parseFrames(out.response.body)).json.content, "还没配置好\n原因：Claude 的密钥（ClaudeKey）没填。\n处理：请在 Loon 的插件参数里补上。");
});

/** 走一遍设置面板：入口 → 保存一项 → 恢复，返回恢复之后的存储和状态 */
async function saveThenReset(env) {
	const origin = `https://${OAUTH_HOST}`;
	const entry = await run(env, "SiriZhiLian.web.js", { url: `${origin}${ENTRY_PATH}`, method: "GET" });
	const token = new URL(entry.response.headers.Location).searchParams.get("t");
	const post = async (action, body) => JSON.parse((await panelRequest(env, token, action, body)).response.body);
	assert.equal((await post("save", { set: { Timeout: "45" } })).ok, true);
	assert.equal(JSON.parse(env.store.get("SiriZhiLianSettings")).Timeout, "45");
	assert.equal((await post("reset", {})).ok, true);
	return post("state", {});
}

test("Shadowrocket：智联和原版共用一份本机存储，只有主动复制才读取旧设置", async () => {
	const env = createShadowrocket();
	const oldToken = "f".repeat(32);
	const old = { Provider: "openai", OpenAIKey: "old-local-secret-1234", OpenAIModel: "gpt-6.3-astra", WebSearch: "auto", ImageFormat: "gif" };
	const original = new Map([
		["SiriLLMSettings", JSON.stringify(old)],
		["SiriLLM", JSON.stringify({ ok: 9 })],
		["SiriLLMPanelToken", JSON.stringify({ token: oldToken, t: Date.now() })],
		["SiriLLMSessions", '{"old":{}}'],
		["SiriLLMImage_old", "original"],
	]);
	for (const [key, value] of original) env.store.set(key, value);
	const store = env.globals.$persistentStore;
	const read = store.read;
	const oldReads = [];
	store.read = key => {
		if (key.startsWith("SiriLLM")) oldReads.push(key);
		return read(key);
	};
	const origin = "https://" + OAUTH_HOST;
	const entry = await run(env, "SiriZhiLian.web.js", { url: origin + ENTRY_PATH, method: "GET" });
	const page = new URL(entry.response.headers.Location);
	const token = page.searchParams.get("t");
	assert.equal(page.pathname, "/siri-zhilian/");
	assert.notEqual(token, oldToken);
	const post = async (action, body = {}, auth = token) => JSON.parse((await panelRequest(env, auth, action, body)).response.body);
	const initial = await post("state");
	assert.deepEqual(initial.saved, []);
	assert.equal(initial.stats.ok, 0);
	assert.equal((await post("copy-settings", {}, oldToken)).ok, false);
	assert.deepEqual(oldReads, []);
	const copied = await post("copy-settings");
	assert.equal(copied.values.OpenAIModel, old.OpenAIModel);
	assert.ok(!JSON.stringify(copied).includes(old.OpenAIKey));
	assert.deepEqual(JSON.parse(env.store.get("SiriZhiLianSettings")), old);
	assert.equal((await post("save", { set: { OpenAIModel: "another-model" } })).ok, true);
	assert.match((await post("copy-settings")).error, /不能覆盖/);
	assert.equal((await post("state")).values.OpenAIModel, "another-model");
	assert.equal((await post("clear-stats")).ok, true);
	assert.deepEqual((await post("reset")).saved, []);
	assert.deepEqual(oldReads, ["SiriLLMSettings"]);
	for (const [key, value] of original) assert.equal(env.store.get(key), value, key);
});

test("Loon：恢复设置真的把存储项删掉（util 的 Storage 在 Loon 上删不掉）", async () => {
	const loon = createLoon();
	const state = await saveThenReset(loon);
	assert.ok(!loon.store.has("SiriZhiLianSettings"), "写 undefined 就是删除");
	assert.equal(state.values.Timeout, "60");
});

test("Stash：恢复设置写成空串（没有删除接口），读取仍然正常、回到默认值", async () => {
	const stash = createStash();
	const state = await saveThenReset(stash);
	assert.equal(stash.store.get("SiriZhiLianSettings"), "");
	assert.equal(state.ok, true);
	assert.equal(state.values.Timeout, "60");
});

test("Stash：配置没填好时提示去覆写参数或设置面板补；本地响应还是 { response }", async () => {
	const stash = createStash();
	const out = await run(stash, "SiriZhiLian.request.js", { body: ask });
	assert.equal(out.response.status, 200);
	assert.equal(joinDeltas(parseFrames(out.response.body)).json.content, "还没配置好\n原因：Grok 的密钥（GrokKey）没填。\n处理：请在 Stash 的覆写参数里补上，或在设置面板里补上（iOS 设置 > 千问 > 反馈与申诉）。");
});

/** 覆写里 argument 的写法被 Stash 代入后的样子：每项参数的 JSON 值，开关是 true / false */
const stashArgument = values => JSON.stringify(values);

test("Stash：覆写参数——$argument 是 JSON 文本、开关是 true / false，请求走通；关掉对话就原样放行", async t => {
	const up = await startUpstream((_, res) => reply(res, openaiReply("来自 Stash 的回答")));
	t.after(() => up.close());
	const stash = createStash();
	const values = { ...relaySettings(up), ImageProvider: "", MaxTokens: "", Timeout: "60", EnableChat: true, EnableCompose: true, EnableVision: true, EnableAccount: true, LogLevel: "WARN" };
	const out = await run(stash, "SiriZhiLian.request.js", { body: ask, argument: stashArgument(values) });
	assert.equal(out.response.status, 200);
	assert.equal(joinDeltas(parseFrames(out.response.body)).json.content, "来自 Stash 的回答");
	assert.equal(up.requests[0].headers.authorization, "Bearer k");

	const off = await run(stash, "SiriZhiLian.request.js", { body: ask, argument: stashArgument({ ...values, EnableChat: false }) });
	assert.equal(JSON.stringify(off), "{}", "关掉的原样放行");
	assert.equal(up.requests.length, 1, "放行时不再请求你的模型");
});

test("Stash：设置面板里存下的设置盖过覆写参数，清掉之后回到覆写参数", async t => {
	const up = await startUpstream((_, res) => reply(res, openaiReply("好")));
	t.after(() => up.close());
	const stash = createStash();
	const argument = stashArgument({ ...relaySettings(up), RelayModel: "from-params" });
	await run(stash, "SiriZhiLian.request.js", { body: ask, argument });
	saveSettings(stash, { RelayModel: "from-panel" });
	await run(stash, "SiriZhiLian.request.js", { body: ask, argument });
	stash.store.set("SiriZhiLianSettings", "");
	await run(stash, "SiriZhiLian.request.js", { body: ask, argument });
	assert.deepEqual(up.requests.map(request => request.body.model), ["from-params", "from-panel", "from-params"]);
});

test("Stash：值里有引号、换行、& = 和 ${args.x} 字样也原样收到", async t => {
	const up = await startUpstream((_, res) => reply(res, openaiReply("好")));
	t.after(() => up.close());
	const stash = createStash();
	const system = '回答要"简短"\n不要用 & = % + 这些字符\\，也别展开 ${args.RelayKey}';
	await run(stash, "SiriZhiLian.request.js", { body: ask, argument: stashArgument({ ...relaySettings(up), SystemPrompt: system }) });
	assert.ok(up.requests[0].body.messages[0].content.startsWith(`${system}\n`), "系统提示词原样放在最前面（后面会附上当前时间）");
});

test("Stash：首页磁贴和设置面板也读覆写参数，面板里没存过的项显示覆写参数里的值", async () => {
	const stash = createStash();
	const argument = stashArgument({ Provider: "relay", RelayURL: "http://127.0.0.1:9/v1", RelayModel: "m", RelayKey: "k", EnableCompose: false });
	const tile = await run(stash, "SiriZhiLian.panel.js", { argument });
	assert.match(tile.content, /对话 {2}中转 · m/);

	const origin = `https://${OAUTH_HOST}`;
	const entry = await run(stash, "SiriZhiLian.web.js", { url: `${origin}${ENTRY_PATH}`, method: "GET", argument });
	const token = new URL(entry.response.headers.Location).searchParams.get("t");
	const state = JSON.parse((await panelRequest(stash, token, "state", {}, argument)).response.body);
	assert.equal(state.values.RelayModel, "m");
	assert.equal(state.values.EnableCompose, "0", "开关的 false 变成 0");
	assert.deepEqual(state.saved, [], "覆写参数不算面板存下的设置");
});

test("Stash：没被代入的参数模板（Stash 5.0 以前不认覆写参数）当作没有参数，设置面板里的设置照常生效", async t => {
	const up = await startUpstream((_, res) => reply(res, openaiReply("来自面板设置的回答")));
	t.after(() => up.close());
	const template = '{"Provider":${args.Provider|json},"RelayURL":${args.RelayURL|json},"EnableChat":${args.EnableChat|json}}';
	const stash = createStash();
	const broken = await run(stash, "SiriZhiLian.request.js", { body: ask, argument: template });
	assert.match(joinDeltas(parseFrames(broken.response.body)).json.content, /Grok 的密钥（GrokKey）没填/);
	saveSettings(stash, relaySettings(up));
	const out = await run(stash, "SiriZhiLian.request.js", { body: ask, argument: template });
	assert.equal(joinDeltas(parseFrames(out.response.body)).json.content, "来自面板设置的回答");
});

test("Stash：首页磁贴拿到的是 title / content / backgroundColor / icon（没有 Surge 的 style），颜色和图标跟着状态", async () => {
	const stash = createStash();
	const broken = await run(stash, "SiriZhiLian.panel.js", {});
	assert.deepEqual([broken.title, broken.backgroundColor, broken.icon, "style" in broken], ["Siri 智联", "#FF453A", "xmark.circle", false]);
	assert.match(broken.content, /提示 {2}Grok 的密钥/);

	saveSettings(stash, { Provider: "relay", RelayURL: "http://127.0.0.1:9/v1", RelayModel: "m", RelayKey: "k" });
	const ready = await run(stash, "SiriZhiLian.panel.js", {});
	assert.deepEqual([ready.backgroundColor, ready.icon, "style" in ready], ["#636366", "waveform", false]);
	assert.match(ready.content, /对话 {2}中转 · m/);
});

test("设置面板页面带着各工具的名字：Loon、Stash 也一样", async () => {
	for (const [name, env] of [["Loon", createLoon()], ["Stash", createStash()]]) {
		const origin = `https://${OAUTH_HOST}`;
		const entry = await run(env, "SiriZhiLian.web.js", { url: `${origin}${ENTRY_PATH}`, method: "GET" });
		const token = new URL(entry.response.headers.Location).searchParams.get("t");
		const page = await run(env, "SiriZhiLian.web.js", { url: `${origin}${PANEL_PATH}?t=${token}`, method: "GET" });
		assert.ok(page.response.body.includes(`"app":"${name}"`), name);
	}
});

test("画图成功后图片放得进 Loon / Stash 的存储（超过 5 张时旧图被删，Loon 上真删、Stash 上写空串）", async t => {
	const png = fakePng(100, 100, 200);
	const up = await startFakeProvider({
		chat: () => ({ body: toolCall({ prompt: "p", caption: "图" }) }),
		image: () => ({ body: { data: [{ b64_json: bytesToBase64(png) }] } }),
	});
	t.after(() => up.close());
	for (const [name, env] of [["Loon", createLoon()], ["Stash", createStash()]]) {
		const argument = name === "Loon" ? { ...relaySettings(up), ImageProvider: "relay", ImageModel: "img" } : undefined;
		if (!argument) saveSettings(env, { ...relaySettings(up), ImageProvider: "relay", ImageModel: "img" });
		for (let i = 0; i < 7; i++) await run(env, "SiriZhiLian.request.js", { body: JSON.stringify(siriBody([{ type: "text", text: `嘿Siri让千问画图${i}` }])), argument });
		const keys = [...env.store.keys()].filter(key => key.startsWith("SiriZhiLianImage_"));
		const live = keys.filter(key => env.store.get(key) !== "");
		assert.equal(live.length, 5, `${name} 只留最新的 5 张`);
		if (name === "Loon") assert.equal(keys.length, 5, "Loon 上旧的真删掉了");
		else assert.equal(keys.length, 7, "Stash 上旧的被写成空串");
	}
});

test("Shadowrocket：连续纯文字和语音转写对话只发送文本，阶段日志保持八条", async t => {
	const up = await startFakeProvider({
		chat: () => ({ body: { output: [{ type: "message", content: [{ type: "output_text", text: "可以听到" }] }] } }),
	});
	t.after(() => up.close());
	const env = createShadowrocket();
	env.route = url => url.replace("https://api.openai.com", up.url);
	saveSettings(env, { Provider: "openai", OpenAIKey: "test", OpenAIModel: "gpt-6.3-astra", ImageProvider: "openai", ImageModel: "gpt-image-2.6-flare" });
	for (let i = 0; i < 12; i++) {
		const query = "能听到吗" + i;
		const body = JSON.stringify(siriBody([{ type: "text", text: (i % 2 ? "嘿 Siri，问千问，" : "") + query }]));
		const result = await run(env, "SiriZhiLian.request.js", { body, headers: { "User-Agent": "Siri (iPhone - Version 27.3.0)" } });
		assert.equal(joinDeltas(parseFrames(result.response.body)).json.content, "可以听到");
		assert.deepEqual(up.requests.at(-1).body.input[0].content, [{ type: "input_text", text: query }]);
	}
	assert.equal(up.requests.length, 12);
	const stages = JSON.parse(env.store.get("SiriZhiLianStages"));
	assert.equal(stages.length, 8);
	assert.ok(stages.every(row => row.end === "完成" && row.steps[1].name === "收到文字"));
	assert.ok(![...env.store.keys()].some(key => key.startsWith("SiriZhiLianImage_")));
});

test("Shadowrocket：937 字和 5 个网页来源完整交给 Siri，阶段键写入失败时面板仍能还原最近一次记录", async () => {
	const env = createShadowrocket();
	saveSettings(env, { Provider: "openai", OpenAIKey: "secret-local", OpenAIModel: "gpt-6.3-astra", WebSearch: "auto" });
	const sources = Array.from({ length: 5 }, (_, i) => ({ title: "赛事" + i, url: "https://example.org/match/" + i }));
	const links = "\n\n查阅网页 " + sources.map(s => "[" + s.title + "](" + s.url + ")").join(" · ");
	const text = "赛".repeat(937 - links.length);
	const output = [
		{ type: "web_search_call", status: "completed", action: { type: "search", sources } },
		{ type: "message", content: [{ type: "output_text", text }] },
	];
	const { write } = env.globals.$persistentStore;
	env.globals.$persistentStore.write = (value, key) => key !== "SiriZhiLianStages" && write(value, key);
	let sent = 0;
	env.globals.$httpClient.post = (_, cb) => {
		sent++;
		cb(null, { status: 200, headers: {} }, JSON.stringify({ output }));
	};
	const result = await run(env, "SiriZhiLian.request.js", { body: ask });
	assert.equal(sent, 1);
	assert.equal(env.done.length, 1);
	const frames = parseFrames(result.response.body);
	assert.equal(frames.at(-1).event, "session.response.done");
	assert.equal(joinDeltas(frames).json.content, text + links);
	assert.ok(!env.store.has("SiriZhiLianStages"));
	const origin = "https://" + OAUTH_HOST;
	const entry = await run(env, "SiriZhiLian.web.js", { url: origin + ENTRY_PATH, method: "GET" });
	const token = new URL(entry.response.headers.Location).searchParams.get("t");
	const state = await panelRequest(env, token, "state");
	const view = JSON.parse(state.response.body);
	assert.equal(view.history[0].chars, 937);
	assert.deepEqual(view.history[0].sources, sources);
	assert.equal(view.history[0].search, "used");
	assert.ok(view.version && view.history[0].version === view.version);
	assert.equal(view.stages.length, 1);
	const [trace] = view.stages;
	assert.equal(trace.version, view.version);
	assert.equal(trace.end, "完成");
	assert.deepEqual(trace.steps.slice(-3).map(step => step.name), ["保存对话", "打包 Siri 回复", "回复已打包"]);
	assert.doesNotMatch(JSON.stringify(trace), /https:|secret-local|赛事|你好/);
});

test("Shadowrocket：文字请求遇到系统断连提示，剩余时间够时仅重试一次，并记录重试结果", async () => {
	for (const recover of [false, true]) {
		const env = createShadowrocket();
		saveSettings(env, { Provider: "openai", OpenAIKey: "test", WebSearch: "auto" });
		let sent = 0;
		env.globals.$httpClient.post = (_, cb) => {
			if (++sent === 1 || !recover) return cb("网络连接已中断。");
			cb(null, { status: 200, headers: {} }, JSON.stringify({ output: [{ type: "message", content: [{ type: "output_text", text: "已恢复" }] }] }));
		};
		const result = await run(env, "SiriZhiLian.request.js", { body: ask });
		assert.equal(sent, 2);
		assert.equal(env.done.length, 1);
		const text = joinDeltas(parseFrames(result.response.body)).json.content;
		assert.match(text, recover ? /已恢复/ : /连不上模型服务：网络连接已中断/);
		const [trace] = JSON.parse(env.store.get("SiriZhiLianStages"));
		assert.equal(trace.end, recover ? "完成" : "失败");
		assert.equal(trace.steps.filter(step => step.name === "模型连接中断，重试一次").length, 1);
		assert.equal(trace.steps.some(step => step.name === "模型连接中断"), !recover);
	}
});

test("Shadowrocket：识图尚未返回时重开面板，能看到最后写入的阶段，不泄露请求内容", async () => {
	const env = createShadowrocket();
	saveSettings(env, { Provider: "openai", OpenAIKey: "fake-secret-local-key" });
	let finish;
	env.globals.$httpClient.post = (_, callback) => { finish = callback; };
	const body = JSON.stringify(visionBody([{ type: "image_url", image_url: { url: "data:image/jpeg;base64,QUJDRA==" } }]));
	const pending = run(env, "SiriZhiLian.request.js", { body });
	await new Promise(resolve => setImmediate(resolve));
	assert.equal(typeof finish, "function");
	const snapshot = createShadowrocket();
	for (const [key, value] of env.store) snapshot.store.set(key, value);
	const origin = "https://" + OAUTH_HOST;
	const entry = await run(snapshot, "SiriZhiLian.web.js", { url: origin + ENTRY_PATH, method: "GET" });
	const token = new URL(entry.response.headers.Location).searchParams.get("t");
	const state = await panelRequest(snapshot, token, "state");
	const view = JSON.parse(state.response.body);
	assert.deepEqual(view.history, []);
	const [trace] = view.stages;
	assert.equal(trace.kind, "视觉");
	assert.equal(trace.end, undefined);
	assert.equal(trace.steps.at(-1).name, "发起模型请求");
	assert.equal(trace.steps.find(step => step.bytes).bytes, 4);
	assert.ok(!/QUJDRA|fake-secret|https:|jpeg|base64/i.test(JSON.stringify(trace)));
	finish(null, { status: 400, headers: {} }, JSON.stringify({ error: { message: "private-error" } }));
	await pending;
	const [failed] = JSON.parse(env.store.get("SiriZhiLianStages"));
	assert.equal(failed.end, "失败");
	assert.equal(failed.steps.find(step => step.status).status, 400);
	assert.ok(!JSON.stringify(failed).includes("private-error"));
});

test("Shadowrocket 截图版：当前屏幕、多图、中文和表情原样发给模型，回答按 UTF-8 返回，追问不存图", async t => {
	const replyText = "屏幕上的数字为 25，确认 ✅";
	const up = await startFakeProvider({ chat: () => ({ body: { output: [{ type: "message", content: [{ type: "output_text", text: replyText }] }] } }) });
	t.after(() => up.close());
	const rocket = createShadowrocket();
	rocket.route = url => url.replace("https://api.openai.com", up.url);
	saveSettings(rocket, { Provider: "openai", OpenAIKey: "test", OpenAIModel: "gpt-6.3-astra" });
	const photo = url => ({ type: "image_url", image_url: { url } });
	const a = "data:image/png;base64," + "/a+b".repeat(125000);
	const b = "data:image/jpeg;base64," + Buffer.alloc(90001, 127).toString("base64");
	const c = "data:image/webp;base64,QUJDRA==";
	const query = "看看这块屏幕，解释“怎么算” 100% 🖥️";
	const json = JSON.stringify(siriBody([photo(a), { type: "text", text: query }, photo(b), photo(c)]));
	for (const escaped of [false, true]) {
		if (escaped) Object.assign(rocket.globals, { TextEncoder, TextDecoder });
		const bytes = new TextEncoder().encode(escaped ? json.replaceAll("/", "\\/") : json);
		const part = new Uint8Array(bytes.length + 8);
		part.set(bytes, 4);
		const body = escaped ? bytes.buffer : part.subarray(4, -4);
		const result = await run(rocket, "SiriZhiLian.request.js", { body, headers: { "User-Agent": "Siri (iPhone - Version 27.3.0)" } });
		assert.ok(ArrayBuffer.isView(result.response.body));
		assert.equal(joinDeltas(parseFrames(new TextDecoder().decode(result.response.body))).json.content, replyText);
		const content = up.requests.at(-1).body.input[0].content;
		assert.ok(content[0].image_url === a && content[2].image_url === b && content[3].image_url === c);
		assert.equal(content[1].text, query);
		assert.ok(rocket.store.get("SiriZhiLianSessions").includes(replyText));
		assert.ok(![...rocket.store.keys()].some(key => key.startsWith("SiriZhiLianSessionPhoto_")));
		assert.ok(!rocket.store.get("SiriZhiLianSessions").includes("base64"));
		const [trace] = JSON.parse(rocket.store.get("SiriZhiLianStages"));
		assert.equal(trace.steps.find(step => step.name === "读取请求字节").bytes, bytes.byteLength);
		assert.equal(trace.steps.find(step => step.name === "收到图片").bytes, 375000 + 90001 + 4);
		assert.equal(trace.steps.find(step => step.name === "收到模型响应字节").status, 200);
		assert.ok(!JSON.stringify(trace).includes(query));
	}
	const text = await run(rocket, "SiriZhiLian.request.js", { body: new TextEncoder().encode(ask) });
	assert.equal(joinDeltas(parseFrames(new TextDecoder().decode(text.response.body))).json.content, replyText);
	assert.equal(up.requests.length, 3);
});

test("Shadowrocket 截图版：121 KB 截图识别区分 HTTP 200 的字节回答、空正文和接口错误，每次只提交一次", async () => {
	const url = "data:image/png;base64," + Buffer.alloc(121000, 74).toString("base64");
	const body = new TextEncoder().encode(JSON.stringify(siriBody([{ type: "image_url", image_url: { url } }, { type: "text", text: "屏幕上写了什么" }])));
	const text = "识别成功 ✅";
	const json = { output: [{ type: "message", content: [{ type: "output_text", text }] }] };
	const encoder = new TextEncoder();
	const bytes = encoder.encode(JSON.stringify(json));
	const padded = new Uint8Array(bytes.length + 8);
	padded.set(bytes, 4);
	const stream = encoder.encode('data: {"type":"response.output_text.delta","delta":"识别成功 ✅"}\n\ndata: [DONE]\n\n');
	const error = encoder.encode('{"error":{"message":"模型无法识别这张图片"}}');
	const empty = "上游返回 200，但脚本没有读到响应正文（Content-Type: application/json）。";
	for (const [data, bodyBytes, name, expected, declaredBytes] of [
		[padded.subarray(4, -4), null, "收到模型响应字节", text],
		[bytes.buffer, null, "收到模型响应字节", text],
		["", bytes, "收到模型响应字节", text],
		[stream, null, "收到模型响应字节", text],
		[JSON.stringify(json), null, "收到模型响应文本", text],
		[json, null, "收到模型响应对象", text],
		[new Uint8Array(), null, "未读到模型响应正文", empty, 0],
		["", null, "未读到模型响应正文", empty, 317],
		[undefined, null, "未读到模型响应正文", empty],
		[error, null, "收到模型响应字节", "上游报错：模型无法识别这张图片"],
	]) {
		const rocket = createShadowrocket();
		saveSettings(rocket, { Provider: "openai", OpenAIKey: "test", OpenAIModel: "gpt-6.3-astra", WebSearch: "auto" });
		const posts = [];
		rocket.globals.$httpClient.post = (opts, callback) => {
			posts.push(opts);
			const headers = { "Content-Type": data === stream ? "text/event-stream" : "application/json" };
			if (declaredBytes != null) headers["Content-Length"] = String(declaredBytes);
			callback(null, { status: 200, headers, bodyBytes }, data);
		};
		const result = await run(rocket, "SiriZhiLian.request.js", { body });
		assert.equal(posts.length, 1);
		assert.equal(posts[0]["binary-mode"], true);
		const reply = joinDeltas(parseFrames(new TextDecoder().decode(result.response.body))).json.content;
		assert.equal(reply, expected === text ? text : "请求失败\n服务商：ChatGPT · gpt-6.3-astra\n原因：" + expected);
		const [trace] = JSON.parse(rocket.store.get("SiriZhiLianStages"));
		const step = trace.steps.find(step => step.status === 200);
		assert.equal(step.name, name);
		assert.equal(step.declaredBytes, declaredBytes);
		if (name === "收到模型响应字节") assert.equal(step.bytes, (bodyBytes ?? data).byteLength);
		assert.equal(trace.end, expected === text ? "完成" : "失败");
		assert.ok(!JSON.stringify(trace).includes(expected));
	}
});

const screenArgument = renderModule({ version: "test", date: "test", screen: true }).split("\n").find(line => line.startsWith("SiriZhiLian.request =")).split("argument=")[1];
const cloudReply = (id, text = "已识别") => ({ id, status: "completed", output: [{ type: "message", content: [{ type: "output_text", text }] }] });
const samplePhoto = { type: "image_url", image_url: { url: "data:image/png;base64,QUJDRA==" } };
const query = text => ({ type: "text", text });

async function screenTurn(rocket, request, session, { bytes = true, argument = screenArgument } = {}) {
	const raw = JSON.stringify(request);
	const body = bytes ? new TextEncoder().encode(raw) : raw;
	const url = session ? SIRI_URL.replace("/sessions/", "/sessions/" + session + "/") : SIRI_URL;
	const result = await run(rocket, "SiriZhiLian.request.js", { argument, body, url });
	const frames = parseFrames(bytes ? new TextDecoder().decode(result.response.body) : result.response.body);
	const id = session ?? frames.find(f => f.event === "session.created").data["session.created"].id;
	return { id, text: joinDeltas(frames).json.content, last: JSON.parse(rocket.store.get("SiriZhiLian")).last };
}

async function settingsPanel(env) {
	const entry = await run(env, "SiriZhiLian.web.js", { url: "https://" + OAUTH_HOST + ENTRY_PATH, method: "GET" });
	const token = new URL(entry.response.headers.Location).searchParams.get("t");
	return async (action, body) => JSON.parse((await panelRequest(env, token, action, body)).response.body);
}

test("截图版隐私开关：默认保存，关闭后不复用云端标识，仍能识图，重开不接回原图", async t => {
	const up = await startFakeProvider({ chat: () => ({ body: cloudReply("resp_private_" + up.requests.length) }) });
	t.after(() => up.close());
	const rocket = createShadowrocket();
	rocket.route = url => url.replace("https://api.openai.com", up.url);
	saveSettings(rocket, { Provider: "openai", OpenAIKey: "fake-api-key", OpenAIModel: "gpt-6.3-astra" });
	const post = await settingsPanel(rocket);
	const { values } = await post("state");
	assert.deepEqual([values.CloudImages, values.BlockFallback], ["1", "1"]);
	const first = await screenTurn(rocket, siriBody([samplePhoto, query("读第一行")]));
	await screenTurn(rocket, siriBody([query("刚才那张图片第二行呢")]));
	await post("save", { set: { CloudImages: "0" } });
	await post("clear-stats");
	const list = await post("cloud-list");
	assert.equal(list.rows.length, 1);
	assert.equal(list.rows[0].count, 2);
	assert.equal(list.rows[0].model, "gpt-6.3-astra");
	assert.doesNotMatch(JSON.stringify(list), /fake-api-key|resp_private|api.openai|sess_/);
	assert.doesNotMatch(rocket.store.get("SiriZhiLianCloudImages"), /fake-api-key|QUJDRA|读第一行|第二行/);
	assert.doesNotMatch(rocket.store.get("SiriZhiLianSessions"), /resp_private/);
	const follow = siriBody([query("刚才那张图第三行呢")]);
	assert.match((await screenTurn(rocket, follow)).text, /云端图片存储已关闭/);
	await screenTurn(rocket, siriBody([query("第三行呢")]), first.id);
	assert.equal((await screenTurn(rocket, siriBody([samplePhoto, query("读第二行")]))).text, "已识别");
	await post("save", { set: { CloudImages: "1" } });
	assert.match((await screenTurn(rocket, follow)).text, /没有可接回/);
	assert.deepEqual(up.requests.map(r => r.body.store), [true, true, false, false]);
	assert.deepEqual(up.requests.map(r => r.body.previous_response_id), [undefined, "resp_private_1", undefined, undefined]);
	assert.match(JSON.stringify(up.requests.at(-1).body), /QUJDRA/);
	assert.deepEqual(await post("cloud-list"), list);
});

test("截图版关闭存储覆盖自定义的 store、conversation 和 previous_response_id", async t => {
	const up = await startFakeProvider({ chat: () => ({ body: cloudReply("resp_ignored") }) });
	t.after(() => up.close());
	const rocket = createShadowrocket();
	saveSettings(rocket, { Provider: "custom:ab12cd", CustomIds: "ab12cd", Custom_ab12cd_Format: "responses", Custom_ab12cd_URL: up.url, Custom_ab12cd_Model: "m",
		Custom_ab12cd_Body: '{"store":true,"conversation":"conv_old","previous_response_id":"resp_old"}', CloudImages: "0" });
	await screenTurn(rocket, siriBody([samplePhoto, query("看图")]));
	const body = up.requests[0].body;
	assert.deepEqual([body.store, body.conversation, body.previous_response_id], [false, undefined, undefined]);
	assert.ok(!rocket.store.has("SiriZhiLianCloudImages"));
});

test("截图版删除只向原接口发出请求，跨会话按组解除追问，未确认和失败均可重试", async t => {
	let n = 0, retry = false;
	const up = await startUpstream((req, res) => {
		if (req.method === "POST") return reply(res, cloudReply("resp_turn_" + ++n));
		const id = req.url.split("/").at(-1);
		if (!retry) {
			if (id === "resp_turn_2") return reply(res, {}, 403);
			if (id === "resp_turn_3") return reply(res, {}, 404);
			if (id === "resp_turn_4") return reply(res, "");
			if (id === "resp_turn_5") return reply(res, { deleted: true, id: "resp_other" });
		}
		reply(res, { id, object: "response.deleted", deleted: true });
	});
	t.after(() => up.close());
	const rocket = createShadowrocket();
	saveSettings(rocket, { ...relaySettings(up), RelayFormat: "responses" });
	const post = await settingsPanel(rocket);
	const first = await screenTurn(rocket, siriBody([samplePhoto, query("看图")]));
	const second = await screenTurn(rocket, siriBody([query("刚才那张图呢")]));
	for (let i = 0; i < 3; i++) await screenTurn(rocket, siriBody([query("再说一行")]), second.id);
	const other = await screenTurn(rocket, siriBody([samplePhoto, query("新的图")]));
	const rows = (await post("cloud-list")).rows;
	assert.equal(rows.length, 2);
	const { group } = rows.find(r => r.count === 5);
	const remove = (end, key = group) => post("cloud-delete", { group: key, end });
	assert.equal((await remove(1, "resp_turn_6")).ok, false);
	await post("save", { set: { RelayURL: up.url + "/other" } });
	assert.ok((await post("cloud-list")).rows.every(r => !r.available));
	assert.equal((await remove(5)).ok, false);
	assert.equal(up.requests.length, 6);
	await post("save", { set: { RelayURL: up.url + "/v1" } });
	assert.deepEqual(await remove(5), { ok: true, deleted: 0, failed: 1, unknown: 3, next: 1 });
	assert.deepEqual(await remove(1), { ok: true, deleted: 1, failed: 0, unknown: 0, next: 0 });
	const sessions = JSON.parse(rocket.store.get("SiriZhiLianSessions"));
	assert.equal(sessions[first.id].cloud, undefined);
	assert.equal(sessions[second.id].cloud, undefined);
	assert.equal(sessions[other.id].cloud.id, "resp_turn_6");
	assert.equal((await post("cloud-list")).rows.find(r => r.group === group).count, 4);
	retry = true;
	assert.deepEqual(await remove(4), { ok: true, deleted: 4, failed: 0, unknown: 0, next: 0 });
	assert.deepEqual((await post("cloud-list")).rows, rows.filter(r => r.count === 1));
	const deletes = up.requests.filter(r => r.method === "DELETE");
	assert.deepEqual(deletes.map(r => r.url), [5,4,3,2,1,5,4,3,2].map(i => "/v1/responses/resp_turn_" + i));
	assert.ok(deletes.every(r => r.body === null && r.headers.authorization === "Bearer k"));
	assert.deepEqual(rocket.blocked, []);
});

test("截图版删除记录满时仍可识图，暂停保存，保留所有已有删除标识", async t => {
	const up = await startFakeProvider({ chat: () => ({ body: cloudReply("resp_more") }) });
	t.after(() => up.close());
	const rocket = createShadowrocket();
	saveSettings(rocket, { ...relaySettings(up), RelayFormat: "responses" });
	const rows = JSON.stringify([{ group: "previous", ids: Array.from({ length: 1000 }, (_, i) => "resp_" + i) }]);
	rocket.store.set("SiriZhiLianCloudImages", rows);
	const result = await screenTurn(rocket, siriBody([samplePhoto, query("看图")]));
	assert.match(result.text, /本次仅识图/);
	assert.match(result.text, /已识别/);
	assert.equal(up.requests[0].body.store, false);
	assert.equal(rocket.store.get("SiriZhiLianCloudImages"), rows);
});

test("截图版记录未完成和强制搜索失败的响应供删除，不接回失败的会话", async t => {
	const up = await startFakeProvider({ chat: () => ({ body: { ...cloudReply("resp_unfinished"), status: "incomplete" } }) });
	t.after(() => up.close());
	const rocket = createShadowrocket();
	saveSettings(rocket, { ...relaySettings(up), RelayFormat: "responses", WebSearch: "required" });
	const result = await screenTurn(rocket, siriBody([samplePhoto, query("查一查")]));
	assert.match(result.text, /强制搜索失败/);
	const post = await settingsPanel(rocket);
	assert.equal((await post("cloud-list")).rows[0].count, 1);
	assert.ok(!rocket.store.has("SiriZhiLianSessions"));
	assert.doesNotMatch(JSON.stringify(await post("state")), /resp_unfinished/);
});

test("截图版只收录旧版仍留在本机的标识，过期和关闭存储后仍能请求删除", async t => {
	const up = await startUpstream((req, res) => reply(res, { deleted: true, id: "resp_legacy" }));
	t.after(() => up.close());
	const rocket = createShadowrocket();
	saveSettings(rocket, { ...relaySettings(up), RelayFormat: "responses" });
	rocket.store.set("SiriZhiLianSessions", JSON.stringify({ old: { t: 500, messages: [], cloud: { id: "resp_legacy", provider: "relay", baseURL: up.url + "/v1", model: "old" } } }));
	const post = await settingsPanel(rocket);
	await post("save", { set: { CloudImages: "0" } });
	const [row] = (await post("cloud-list")).rows;
	assert.deepEqual([row.legacy, row.t, row.model, row.count], [true, 500, "old", 1]);
	assert.equal((await post("cloud-delete", { group: row.group, end: 1 })).deleted, 1);
	assert.deepEqual((await post("cloud-list")).rows, []);
	assert.deepEqual(up.requests.map(r => r.url), ["/v1/responses/resp_legacy"]);
});

test("Shadowrocket 截图版：多轮只提交新消息，续接最近一次响应，纯文字新会话和主版不保存到云端", async t => {
	let n = 0;
	const up = await startFakeProvider({ chat: () => {
		const data = cloudReply("resp_cloud_" + ++n, "第" + n + "次回答");
		if (n === 2) return { type: "text/event-stream", bytes: Buffer.from('data: ' + JSON.stringify({ type: "response.completed", response: data }) + '\n\n') };
		return { body: data };
	} });
	t.after(() => up.close());
	const rocket = createShadowrocket();
	rocket.route = url => url.replace("https://api.openai.com", up.url);
	saveSettings(rocket, { Provider: "openai", OpenAIKey: "test-key", OpenAIModel: "gpt-6.3-astra", WebSearch: "auto" });
	const pic = { type: "image_url", image_url: { url: "data:image/png;base64," + Buffer.alloc(121000, 99).toString("base64") } };
	const question = siriBody([pic, query("看屏幕")]);
	const first = await screenTurn(rocket, question);
	assert.equal(first.text, "第1次回答");
	assert.ok(first.last.trace.steps.some(s => s.name === "已保存云端追问标识"));
	const next = await screenTurn(rocket, siriBody([query("左边写了什么")]), first.id, { bytes: false });
	assert.equal(next.text, "第2次回答");
	assert.ok(next.last.trace.steps.some(s => s.name === "云端图片追问"));
	const history = [...question.input, { type: "message", message: { role: "assistant", content: next.text } }];
	await screenTurn(rocket, { input: [...history, ...siriBody([query("右边呢")]).input] }, first.id);
	await screenTurn(rocket, siriBody([samplePhoto, query("和这张对比")]), first.id);
	await screenTurn(rocket, siriBody([query("新问题")]));
	await screenTurn(rocket, siriBody([samplePhoto]), undefined, { argument: "" });
	const [a, b, c, d, e, f] = up.requests.map(req => req.body);
	assert.deepEqual(up.requests.map(req => req.body.store), [true, true, true, true, false, false]);
	assert.ok(a.input[0].content[0].image_url === pic.image_url.url);
	assert.deepEqual([a, b, c, d, e, f].map(r => r.previous_response_id), [undefined, "resp_cloud_1", "resp_cloud_2", "resp_cloud_3", undefined, undefined]);
	assert.deepEqual(b.input, [{ role: "user", content: [{ type: "input_text", text: "左边写了什么" }] }]);
	assert.deepEqual(c.input, [{ role: "user", content: [{ type: "input_text", text: "右边呢" }] }]);
	assert.equal(d.input.length, 1);
	assert.equal(d.input[0].content[0].image_url, samplePhoto.image_url.url);
	assert.ok(b.instructions && b.tools.some(tool => tool.type === "web_search"));
	assert.ok(![...rocket.store.keys()].some(key => key.startsWith("SiriZhiLianSessionPhoto_")));
	assert.doesNotMatch(rocket.store.get("SiriZhiLianSessions"), /base64|test-key/);
	assert.doesNotMatch(rocket.store.get("SiriZhiLianStages") + rocket.store.get("SiriZhiLian"), /resp_cloud_/);
});

test("Shadowrocket 截图版：重新唤起 Siri 可接回上张图，后续沿用新会话，只发当前问题", async t => {
	let n = 0;
	const up = await startFakeProvider({ chat: () => ({ body: cloudReply("resp_reopen_" + ++n) }) });
	t.after(() => up.close());
	const rocket = createShadowrocket();
	rocket.route = url => url.replace("https://api.openai.com", up.url);
	saveSettings(rocket, { Provider: "openai", OpenAIKey: "local", OpenAIModel: "gpt-6.3-astra" });
	const first = await screenTurn(rocket, siriBody([samplePhoto, query("只读第一行")]));
	const other = await screenTurn(rocket, siriBody([query("今天天气怎么样")]));
	const reopened = await screenTurn(rocket, siriBody([query("嘿 Siri，问千问，继续刚才那张图片，第二行是什么？")]), undefined, { bytes: false });
	assert.notEqual(reopened.id, first.id);
	assert.ok(reopened.last.trace.steps.some(s => s.name === "已接回上次图片会话"));
	await screenTurn(rocket, siriBody([query("第三行呢")]), reopened.id);
	const question = "刚才那张图片第三行的六位数字是多少？";
	await screenTurn(rocket, siriBody([query("问千问，" + question)]), other.id);
	await screenTurn(rocket, siriBody([query("接着上次的截图，读一下标题")]));
	const bodies = up.requests.map(r => r.body);
	assert.deepEqual(bodies.map(b => b.previous_response_id), [undefined, undefined, "resp_reopen_1", "resp_reopen_3", "resp_reopen_4", "resp_reopen_5"]);
	assert.deepEqual(bodies.map(b => b.store), [true, false, true, true, true, true]);
	assert.deepEqual(bodies[4].input, [{ role: "user", content: [{ type: "input_text", text: question }] }]);
	assert.ok(bodies.slice(1).every(b => b.input.length === 1 && !JSON.stringify(b.input).includes("base64")));
	assert.doesNotMatch(rocket.store.get("SiriZhiLianSessions"), /base64/);
	assert.doesNotMatch(rocket.store.get("SiriZhiLianStages") + rocket.store.get("SiriZhiLian"), /resp_reopen_|那张图片/);
});

test("Shadowrocket 截图版：新图优先，普通提问、主版和写作工具不跨会话，原会话仍可单独追问", async t => {
	let n = 0;
	const up = await startFakeProvider({ chat: () => ({ body: cloudReply("resp_image_" + ++n) }) });
	t.after(() => up.close());
	const rocket = createShadowrocket();
	rocket.route = url => url.replace("https://api.openai.com", up.url);
	saveSettings(rocket, { Provider: "openai", OpenAIKey: "local" });
	const first = await screenTurn(rocket, visionBody([samplePhoto]));
	const ask = query("刚才那张图，右边是什么？");
	await screenTurn(rocket, siriBody([samplePhoto, ask]));
	await screenTurn(rocket, siriBody([ask]), first.id);
	await screenTurn(rocket, siriBody([query("第二行是什么？")]));
	await screenTurn(rocket, siriBody([query("不要继续刚才那张图，改聊别的")]));
	await screenTurn(rocket, siriBody([query("帮我画一张图")]));
	await screenTurn(rocket, siriBody([ask]), undefined, { argument: "" });
	await screenTurn(rocket, composeBody([ask]));
	const sessions = Object.values(JSON.parse(rocket.store.get("SiriZhiLianSessions")));
	assert.equal(sessions.length, 6);
	assert.equal(sessions.find(entry => entry.cloud?.latest)?.cloud.id, "resp_image_2");
	await screenTurn(rocket, siriBody([query("继续看上一张照片，左边是什么？")]));
	const bodies = up.requests.map(r => r.body);
	assert.equal(bodies[1].input[0].content[0].image_url, samplePhoto.image_url.url);
	assert.deepEqual(bodies.map(b => b.previous_response_id), [undefined, undefined, "resp_image_1", undefined, undefined, undefined, undefined, undefined, "resp_image_2"]);
});

test("Shadowrocket 截图版：跨会话时缺少图片、模型或地址不匹配、本机超时均提示重发，不调用模型", async t => {
	const up = await startFakeProvider({ chat: () => ({ body: cloudReply("resp_recent") }) });
	t.after(() => up.close());
	const rocket = createShadowrocket();
	rocket.route = () => up.url + "/v1/responses";
	const settings = { Provider: "relay", RelayURL: "https://a.test/v1", RelayModel: "m", RelayFormat: "responses" };
	const ask = () => screenTurn(rocket, siriBody([query("刚刚我发给你的那张截图里有什么？")]));
	saveSettings(rocket, settings);
	assert.match((await ask()).text, /重新发送图片/);
	const first = await screenTurn(rocket, siriBody([samplePhoto]));
	for (const patch of [{ RelayModel: "other" }, { RelayURL: "https://b.test/v1" }]) {
		saveSettings(rocket, { ...settings, ...patch });
		assert.match((await ask()).text, /重新发送图片/);
	}
	saveSettings(rocket, settings);
	const sessions = JSON.parse(rocket.store.get("SiriZhiLianSessions"));
	sessions[first.id].t -= 3600000;
	rocket.store.set("SiriZhiLianSessions", JSON.stringify(sessions));
	assert.match((await ask()).text, /已过期.*重新发送图片/);
	assert.equal(JSON.parse(rocket.store.get("SiriZhiLianSessions"))[first.id].cloud, undefined);
	assert.equal(up.requests.length, 1);
});

test("Shadowrocket 截图版：上游拒绝接回或新图不能保存时，不会选中更早的图片", async t => {
	let n = 0;
	const up = await startFakeProvider({ chat: ({ body }) => body.previous_response_id
		? { status: 404, body: { error: { message: "Previous response 'resp_new' not found." } } }
		: { body: cloudReply(["resp_old", "resp_new", "resp_later", undefined][n++]) } });
	t.after(() => up.close());
	const rocket = createShadowrocket();
	rocket.route = url => url.replace("https://api.openai.com", up.url);
	saveSettings(rocket, { Provider: "openai", OpenAIKey: "local" });
	const send = () => screenTurn(rocket, siriBody([samplePhoto]));
	const ask = () => screenTurn(rocket, siriBody([query("继续刚才那张图")]));
	const older = await send();
	const newer = await send();
	const failed = await ask();
	assert.match(failed.text, /云端图片会话.*重新发送/);
	assert.doesNotMatch(JSON.stringify(failed), /resp_new|已接回上次图片会话/);
	const sessions = JSON.parse(rocket.store.get("SiriZhiLianSessions"));
	assert.equal(sessions[newer.id].cloud, undefined);
	assert.equal(sessions[older.id].cloud.id, "resp_old");
	assert.match((await ask()).text, /重新发送图片/);
	await send();
	await send();
	assert.match((await ask()).text, /重新发送图片/);
	assert.deepEqual(up.requests.map(r => r.body.previous_response_id), [undefined, undefined, "resp_new", undefined, undefined]);
});

test("Shadowrocket 截图版：服务商拒绝续接时提示重发，只清除失效的关联，错误记录不含响应标识", async t => {
	const up = await startFakeProvider({ chat: ({ body }) => body.previous_response_id
		? { status: 400, body: { error: { code: "previous_response_not_found", message: "Previous response 'resp_expired' not found." } } }
		: { body: cloudReply("resp_expired") } });
	t.after(() => up.close());
	const rocket = createShadowrocket();
	rocket.route = url => url.replace("https://api.openai.com", up.url);
	saveSettings(rocket, { Provider: "openai", OpenAIKey: "local" });
	const first = await screenTurn(rocket, siriBody([samplePhoto]));
	const next = await screenTurn(rocket, siriBody([query("读一下标题")]), first.id);
	assert.match(next.text, /云端图片会话.*重新发送/);
	assert.equal(next.last.ok, false);
	assert.doesNotMatch(JSON.stringify(next), /resp_expired/);
	assert.equal(up.requests.length, 2);
	assert.equal(JSON.parse(rocket.store.get("SiriZhiLianSessions"))[first.id].cloud, undefined);
	await screenTurn(rocket, siriBody([samplePhoto]), first.id);
	assert.equal(up.requests[2].body.previous_response_id, undefined);
	assert.equal(up.requests[2].body.store, true);
});

test("Shadowrocket 截图版：本机关联过期时不发送空上下文，重新发图建立新会话，拒绝保存不重传", async t => {
	const up = await startFakeProvider({
		chat: () => up.requests.length === 1 ? { body: cloudReply("resp_old") } : { status: 400, body: { error: { message: "store is not supported" } } },
	});
	t.after(() => up.close());
	const rocket = createShadowrocket();
	rocket.route = url => url.replace("https://api.openai.com", up.url);
	saveSettings(rocket, { Provider: "openai", OpenAIKey: "local" });
	const first = await screenTurn(rocket, siriBody([samplePhoto]));
	const sessions = JSON.parse(rocket.store.get("SiriZhiLianSessions"));
	sessions[first.id].t -= 3600000;
	rocket.store.set("SiriZhiLianSessions", JSON.stringify(sessions));
	const expired = await screenTurn(rocket, siriBody([query("第二行写了什么")]), first.id);
	assert.match(expired.text, /已过期.*重新发送图片/);
	assert.equal(up.requests.length, 1);
	const refused = await screenTurn(rocket, siriBody([samplePhoto]), first.id);
	assert.match(refused.text, /拒绝保存图片会话/);
	assert.equal(up.requests.length, 2);
	assert.equal(up.requests[1].body.previous_response_id, undefined);
});

test("Shadowrocket 截图版：无响应 ID 或服务商关闭存储时仍可读回答，不把文字追问当作云端会话", async t => {
	for (const result of [cloudReply(undefined), { ...cloudReply("resp_private"), store: false }]) {
		const up = await startFakeProvider({ chat: () => ({ body: result }) });
		t.after(() => up.close());
		const rocket = createShadowrocket();
		rocket.route = url => url.replace("https://api.openai.com", up.url);
		saveSettings(rocket, { Provider: "openai", OpenAIKey: "local" });
		const first = await screenTurn(rocket, siriBody([samplePhoto]), undefined, { bytes: false });
		assert.match(first.text, /追问细节请重新发送图片。[\s\S]*已识别/);
		await screenTurn(rocket, siriBody([query("再说一遍")]), first.id);
		assert.equal(up.requests.length, 2);
		assert.equal(up.requests[1].body.store, false);
		assert.equal(up.requests[1].body.previous_response_id, undefined);
		assert.equal(up.requests[1].body.input.length, 3);
		assert.ok(!JSON.stringify(up.requests[1].body.input).includes("base64"));
	}
});

test("Shadowrocket 截图版：视觉智能支持云端追问，写作工具、切换接口或模型、明确禁存时不沿用标识", async t => {
	const up = await startFakeProvider({ chat: () => ({ body: cloudReply("resp_camera") }) });
	t.after(() => up.close());
	const rocket = createShadowrocket();
	rocket.route = () => up.url + "/v1/responses";
	const settings = { Provider: "openai", OpenAIKey: "local" };
	saveSettings(rocket, settings);
	const camera = await screenTurn(rocket, visionBody([samplePhoto]));
	await screenTurn(rocket, visionBody([query("第二行")]), camera.id);
	assert.equal(up.requests[1].body.previous_response_id, "resp_camera");
	assert.equal(up.requests[1].body.input.length, 1);
	saveSettings(rocket, { ...settings, OpenAIModel: "another" });
	await screenTurn(rocket, siriBody([query("换模型")]), camera.id);
	const relay = { Provider: "relay", RelayURL: "https://a.test/v1", RelayModel: "another", RelayFormat: "responses" };
	saveSettings(rocket, relay);
	const a = await screenTurn(rocket, siriBody([samplePhoto]));
	saveSettings(rocket, { ...relay, RelayURL: "https://b.test/v1" });
	await screenTurn(rocket, siriBody([query("换接口")]), a.id);
	await screenTurn(rocket, composeBody([samplePhoto, query("撰写")]));
	saveSettings(rocket, { Provider: "custom:ab12cd", CustomIds: "ab12cd", Custom_ab12cd_Format: "responses", Custom_ab12cd_URL: "https://r.test/v1", Custom_ab12cd_Model: "m", Custom_ab12cd_Body: '{"store":false}' });
	await screenTurn(rocket, siriBody([samplePhoto]));
	assert.deepEqual(up.requests.map(r => r.body.store), [true, true, false, true, false, false, false]);
	assert.ok(up.requests.slice(2).every(r => !r.body.previous_response_id));
});

test("Shadowrocket 截图版：识图后画图，再追问时带上工具结果，图片只传一次", async t => {
	let turn = 0;
	const up = await startFakeProvider({
		chat: () => ({ body: ++turn === 2 ? { id: "resp_drawing", output: [{ type: "function_call", name: "generate_image", call_id: "call_draw", arguments: '{"prompt":"a green apple","caption":"苹果"}' }] } : cloudReply("resp_turn_" + turn) }),
		image: () => ({ body: { data: [{ b64_json: Buffer.from(fakePng(32, 32)).toString("base64") }] } }),
	});
	t.after(() => up.close());
	const rocket = createShadowrocket();
	rocket.route = url => url.replace("https://api.openai.com", up.url);
	saveSettings(rocket, { Provider: "openai", OpenAIKey: "local", ImageProvider: "openai", ImageModel: "gpt-image-2.6-flare" });
	const first = await screenTurn(rocket, siriBody([samplePhoto]));
	const draw = await screenTurn(rocket, siriBody([query("画一张类似的")]), first.id);
	assert.equal(draw.last.kind, "image");
	assert.equal(draw.last.ok, true);
	await screenTurn(rocket, siriBody([query("原图中有什么")]), first.id);
	const next = up.requests[3].body;
	assert.equal(next.previous_response_id, "resp_drawing");
	assert.equal(next.input[0].type, "function_call_output");
	assert.equal(next.input[0].call_id, "call_draw");
	assert.equal(next.input[1].content[0].text, "原图中有什么");
	assert.doesNotMatch(JSON.stringify(next.input), /base64/);
});

test("Shadowrocket 截图版：18 MB 原图完整送达，超过一个字节在本机提示，绝不重复提交", async t => {
	const up = await startFakeProvider({ chat: () => ({ body: cloudReply("resp_large", "好的") }) });
	t.after(() => up.close());
	const rocket = createShadowrocket();
	rocket.route = url => url.replace("https://api.openai.com", up.url);
	saveSettings(rocket, { Provider: "openai", OpenAIKey: "test" });
	for (const size of [18_000_000, 18_000_001]) {
		const url = "data:image/png;base64," + Buffer.alloc(size, 1).toString("base64");
		const body = new TextEncoder().encode(JSON.stringify(siriBody([{ type: "image_url", image_url: { url } }, { type: "text", text: "看屏幕" }])));
		const result = await run(rocket, "SiriZhiLian.request.js", { body, argument: screenArgument });
		const reply = joinDeltas(parseFrames(new TextDecoder().decode(result.response.body))).json.content;
		if (size === 18_000_000) {
			assert.equal(reply, "好的");
			assert.equal(up.requests[0].body.store, true);
			assert.ok(rocket.store.get("SiriZhiLianSessions").length < 2000);
			assert.ok(up.requests[0].body.input[0].content[0].image_url === url);
		} else assert.match(reply, /超过 18 MB/);
	}
	assert.equal(up.requests.length, 1);
});

test("Shadowrocket：Siri 对话中 18 MB 原图和提问完整到达 Responses，大图不写入追问缓存", async t => {
	const up = await startFakeProvider({
		chat: () => ({ body: { output: [{ type: "message", content: [{ type: "output_text", text: "已收到图片" }] }] } }),
	});
	t.after(() => up.close());
	const rocket = createShadowrocket();
	rocket.route = url => url.replace("https://api.openai.com", up.url);
	saveSettings(rocket, { Provider: "openai", OpenAIKey: "test", OpenAIModel: "gpt-6.3-astra" });
	const png = fakePng(4096, 2048, 18_000_000 - 33);
	png[png.length - 1] = 77;
	const url = "data:image/png;base64," + Buffer.from(png).toString("base64");
	const body = JSON.stringify(siriBody([{ type: "image_url", image_url: { url } }, { type: "text", text: "看看这张图" }]));
	assert.ok(Buffer.byteLength(body) > 24_000_000);
	const out = await run(rocket, "SiriZhiLian.request.js", { body });
	assert.equal(joinDeltas(parseFrames(out.response.body)).json.content, "已收到图片");
	assert.equal(up.requests.length, 1);
	assert.equal(up.requests[0].url, "/v1/responses");
	const [image, text] = up.requests[0].body.input[0].content;
	assert.equal(image.type, "input_image");
	assert.ok(image.image_url === url, "图片内容与 MIME 类型原样保留");
	assert.equal(text.text, "看看这张图");
	assert.ok(rocket.store.get("SiriZhiLianSessions").length < 4000);
	const [trace] = JSON.parse(rocket.store.get("SiriZhiLianStages"));
	assert.equal(trace.end, "完成");
	assert.equal(trace.steps.find(step => step.bytes).bytes, 18_000_000);
	assert.ok(!JSON.stringify(trace).includes("看看这张图"));
	assert.ok(JSON.stringify(trace).length < 1200);
});

test("Shadowrocket：视觉智能单图或对话多图合计超出 1 字节时说明原因，不请求上游", async () => {
	const rocket = createShadowrocket();
	saveSettings(rocket, { Provider: "openai", OpenAIKey: "test" });
	const photo = size => ({ type: "image_url", image_url: { url: "data:image/jpeg;base64," + Buffer.alloc(size).toString("base64") } });
	for (const make of [() => visionBody([photo(18_000_001)]), () => siriBody([photo(9_000_000), photo(9_000_001)])]) {
		const out = await run(rocket, "SiriZhiLian.request.js", { body: JSON.stringify(make()) });
		assert.match(joinDeltas(parseFrames(out.response.body)).json.content, /超过 18 MB.*分次发送/);
		assert.match(JSON.parse(rocket.store.get("SiriZhiLian")).last.error, /超过 18 MB/);
	}
	assert.equal(rocket.calls.length, 0);
	assert.equal(rocket.store.has("SiriZhiLianSessions"), false);
});

test("Shadowrocket：Astra 通过 Responses 调用 GPT Image，八块图片能由取图脚本完整读回", async t => {
	const png = fakePng(4096, 2048, 18_000_000 - 33);
	png[png.length - 1] = 77;
	const up = await startFakeProvider({
		chat: () => ({ body: { output: [{ type: "function_call", name: "generate_image", arguments: JSON.stringify({ prompt: "ink landscape", caption: "水墨山水" }) }] } }),
		image: () => ({ body: { data: [{ b64_json: Buffer.from(png).toString("base64") }] } }),
	});
	t.after(() => up.close());
	const rocket = createShadowrocket();
	rocket.route = url => url.replace("https://api.openai.com", up.url);
	saveSettings(rocket, {
		Provider: "openai", OpenAIKey: "test", OpenAIModel: "gpt-6.3-astra", ImageProvider: "openai", ImageModel: "gpt-image-2.6-flare",
		ImageFormat: "png", ImageQuality: "high", ImageSize: "1536x1024", ImageCompression: "75", MaxTokens: "600",
	});
	const out = await run(rocket, "SiriZhiLian.request.js", { body: JSON.stringify(siriBody([{ type: "text", text: "问千问，画张水墨山水" }])) });
	const frames = parseFrames(out.response.body);
	assert.equal(joinDeltas(frames).json.content, "水墨山水");
	const [chat, draw] = up.requests;
	assert.equal(chat.url, "/v1/responses");
	assert.deepEqual([chat.body.model, chat.body.store, chat.body.tools[0].name, chat.body.max_output_tokens], ["gpt-6.3-astra", false, "generate_image", 600]);
	assert.equal(chat.body.reasoning_effort, undefined);
	assert.equal(draw.url, "/v1/images/generations");
	assert.deepEqual(draw.body, { model: "gpt-image-2.6-flare", prompt: "ink landscape", output_format: "png", quality: "high", size: "1536x1024" });
	assert.equal(JSON.parse(rocket.store.get("SiriZhiLian")).images[0].n, 8);
	const url = frames.find(f => f.event.endsWith("images[].added")).data["session.response.choices[].items[].image_generator_call.images[].added"].image.url;
	const served = await run(rocket, "SiriZhiLian.image.js", { url, method: "GET" });
	assert.equal(served.response.headers["Content-Type"], "image/png");
	assert.ok(Buffer.from(served.response.body).equals(Buffer.from(png)));
	const [download, generation] = JSON.parse(rocket.store.get("SiriZhiLianStages"));
	assert.deepEqual([download.kind, download.end, download.steps.at(-1).bytes], ["取图", "完成", 18_000_000]);
	assert.equal(generation.kind, "绘图");
	assert.ok(generation.steps.some(step => step.name === "收到绘图响应" && step.status === 200));
	assert.ok(generation.steps.some(step => step.name === "缓存生成图片"));
	assert.ok(!JSON.stringify(generation).includes("ink landscape"));
});

test("Shadowrocket 的 Responses 工具支持按需和固定 GIF，Siri 原样取回九帧动图", async t => {
	const gif = penguinGif();
	const up = await startFakeProvider({
		chat: req => {
			const args = { prompt: "penguin waving in a loop", caption: "挥手的小企鹅" };
			if (req.body.tools[0].parameters.properties.animated) args.animated = true;
			return { body: { output: [{ type: "function_call", name: "generate_image", arguments: JSON.stringify(args) }] } };
		},
		image: () => ({ body: { data: [{ b64_json: gif.toString("base64") }] } }),
	});
	t.after(() => up.close());
	for (const format of ["default", "gif"]) {
		const rocket = createShadowrocket();
		rocket.route = url => url.replace("https://api.openai.com", up.url);
		saveSettings(rocket, {
			Provider: "openai", OpenAIKey: "test", OpenAIModel: "gpt-6.3-astra", ImageProvider: "openai", ImageModel: "gpt-image-2.6-flare",
			ImageFormat: format, ImageCompression: "75", ImageSize: "auto",
		});
		const out = await run(rocket, "SiriZhiLian.request.js", { body: JSON.stringify(siriBody([{ type: "text", text: "问千问，画一张小企鹅挥手的 GIF 动图" }])) });
		const frames = parseFrames(out.response.body);
		assert.equal(joinDeltas(frames).json.content, "挥手的小企鹅");
		const [chat, draw] = up.requests.splice(0);
		assert.equal(chat.url, "/v1/responses");
		assert.match(chat.body.tools[0].description, /GIF/);
		assert.equal(Boolean(chat.body.tools[0].parameters.properties.animated), format === "default");
		assert.equal(draw.url, "/v1/images/generations");
		assert.deepEqual(draw.body, { model: "gpt-image-2.6-flare", prompt: "penguin waving in a loop", output_format: "gif", frame_count: 9, frame_duration_ms: 200 });
		const url = frames.find(f => f.event.endsWith("images[].added")).data["session.response.choices[].items[].image_generator_call.images[].added"].image.url;
		assert.match(url, /[0-9a-f]{32}\.gif$/);
		const served = await run(rocket, "SiriZhiLian.image.js", { url, method: "GET" });
		assert.equal(served.response.headers["Content-Type"], "image/gif");
		assert.ok(Buffer.from(served.response.body).equals(gif));
	}
});

test("同一轮 Siri 设置下，普通请求保留 JPEG 压缩，动图请求遇到静态结果提示实际格式", async t => {
	let animated = false;
	const up = await startFakeProvider({
		chat: () => ({ body: { output: [{ type: "function_call", name: "generate_image", arguments: JSON.stringify({ prompt: "a penguin", caption: "小企鹅", animated }) }] } }),
		image: () => ({ body: { data: [{ b64_json: bytesToBase64(fakePng(32, 32)) }] } }),
	});
	t.after(() => up.close());
	const rocket = createShadowrocket();
	rocket.route = url => url.replace("https://api.openai.com", up.url);
	saveSettings(rocket, { Provider: "openai", OpenAIKey: "test", ImageProvider: "openai", ImageCompression: "80" });
	const request = text => run(rocket, "SiriZhiLian.request.js", { body: JSON.stringify(siriBody([{ type: "text", text }])) });
	await request("画一只小企鹅");
	assert.deepEqual(up.requests[1].body, { model: "gpt-image-2.6-flare", prompt: "a penguin", output_format: "jpeg", output_compression: 80 });
	animated = true;
	const result = await request("画一只挥手的小企鹅，做成动图");
	assert.match(joinDeltas(parseFrames(result.response.body)).json.content, /请求了 GIF 动图，上游实际返回 PNG/);
	assert.equal(up.requests.length, 4);
	assert.equal(JSON.parse(rocket.store.get("SiriZhiLian")).images.length, 1);
});

test("Shadowrocket 先搜索再画 GIF，保留来源、绘图记录和原始动画", async t => {
	const source = { title: "企鹅资料", url: "https://example.org/penguin" };
	const gif = penguinGif();
	const up = await startFakeProvider({
		chat: () => ({ body: { output: [
			{ type: "web_search_call", status: "completed", action: { type: "search", sources: [source] } },
			{ type: "function_call", name: "generate_image", arguments: JSON.stringify({ animated: true, prompt: "penguin flapping its wings in a loop", caption: "挥动翅膀的小企鹅" }) },
		] } }),
		image: () => ({ body: { data: [{ b64_json: gif.toString("base64") }] } }),
	});
	t.after(() => up.close());
	const rocket = createShadowrocket();
	rocket.route = url => url.replace("https://api.openai.com", up.url);
	saveSettings(rocket, { Provider: "openai", OpenAIKey: "test", OpenAIModel: "gpt-6.3-astra", ImageProvider: "openai", WebSearch: "required" });
	const out = await run(rocket, "SiriZhiLian.request.js", { body: JSON.stringify(siriBody([{ type: "text", text: "联网查一下企鹅的动作，再画成 GIF" }])) });
	const frames = parseFrames(out.response.body);
	assert.equal(joinDeltas(frames).json.content, "挥动翅膀的小企鹅\n来源 [企鹅资料](https://example.org/penguin)");
	const [chat, drawing] = up.requests;
	assert.equal(chat.url, "/v1/responses");
	assert.deepEqual(chat.body.tools.map(tool => tool.name || tool.type), ["generate_image", "web_search"]);
	assert.equal(chat.body.tool_choice, "required");
	assert.equal(drawing.url, "/v1/images/generations");
	assert.equal(drawing.body.output_format, "gif");
	assert.equal(drawing.body.tools, undefined);
	const record = JSON.parse(rocket.store.get("SiriZhiLian")).history[0];
	assert.deepEqual([record.kind, record.search, record.sources], ["image", "used", [source]]);
	const url = frames.find(f => f.event.endsWith("images[].added")).data["session.response.choices[].items[].image_generator_call.images[].added"].image.url;
	const served = await run(rocket, "SiriZhiLian.image.js", { url, method: "GET" });
	assert.ok(Buffer.from(served.response.body).equals(gif));
});
