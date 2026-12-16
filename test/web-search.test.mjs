import assert from "node:assert/strict";
import { test } from "node:test";
import { setInput, surge } from "./surge-global.mjs";
import { resolveConfig } from "../src/config.mjs";
import { imageTool } from "../src/image.mjs";
import { buildRequest, parseResponse } from "../src/llm.mjs";
import { run } from "../src/main.mjs";
import { readSettings, saveSettings } from "../src/settings.mjs";
import { normalizeValues } from "../src/settings-rules.mjs";
import { readState, recordRequest } from "../src/state.mjs";
import { buildView } from "../src/web-api.mjs";
import { AGENTS, composeBody, joinDeltas, parseFrames, siriBody, startFakeProvider, visionBody } from "./helpers.mjs";
import { openPanel } from "./panel-harness.mjs";

const source = { title: "气象台", url: "https://example.org/weather" };
const search = { type: "web_search_call", status: "completed", action: { type: "search", query: "不写入请求记录的查询词" } };
const citation = { type: "url_citation", ...source, start_index: 0, end_index: 3 };
const message = (text, annotations = []) => ({ type: "message", role: "assistant", content: [{ type: "output_text", text, annotations }] });
const response = (...output) => ({ body: { output, status: "completed" } });
const searched = () => response(search, message("今天晴。明天多云。", [citation]));
const ask = text => siriBody([{ type: "text", text }]);
const openai = { Provider: "openai", OpenAIKey: "test", OpenAIModel: "gpt-6.3-astra" };
const relay = up => ({ Provider: "relay", RelayURL: up.url + "/v1", RelayModel: "astra", RelayFormat: "responses" });
const custom = up => ({
	Provider: "custom:ab12cd", CustomIds: "ab12cd", Custom_ab12cd_Name: "我的接口", Custom_ab12cd_Format: "responses",
	Custom_ab12cd_URL: up.url + "/v1", Custom_ab12cd_Model: "astra",
});
async function trigger(settings, body = ask("问千问，查一下今天的天气"), agent = AGENTS.chat) {
	surge.reset();
	saveSettings({ set: settings });
	setInput({ body, headers: { "user-agent": agent } });
	await run();
	assert.deepEqual(surge.blocked, []);
	assert.equal(surge.done.length, 1);
	return joinDeltas(parseFrames(surge.done[0].response.body)).json;
}

test("搜索只对 Responses 生效，默认关闭，模式名和面板共用校验", () => {
	assert.equal(resolveConfig(openai).webSearch, "off");
	assert.equal(resolveConfig({ ...openai, WebSearch: "auto", OpenAIFormat: "openai" }).webSearch, "off");
	assert.equal(resolveConfig({ ...openai, WebSearch: "unsupported" }).ok, false);
	assert.equal(normalizeValues({ WebSearch: " AUTO " }).values.WebSearch, "auto");
	assert.equal(normalizeValues({ WebSearch: "yes" }).errors.length, 1);
});

test("额外参数里的联合配置不会覆盖当前绘图工具，关闭搜索时旧的搜索工具也会移除", () => {
	const args = { ...custom({ url: "https://example.org" }), ImageProvider: "openai", OpenAIKey: "test", WebSearch: "auto" };
	const extra = { temperature: 0.3, tools: [{ type: "web_search" }, { type: "function", name: "generate_image" }, { type: "file_search", vector_store_ids: ["docs"] }], include: ["file_search_call.results"] };
	const cfg = resolveConfig({ ...args, Custom_ab12cd_Body: JSON.stringify(extra) });
	const tools = [imageTool(cfg.image)];
	const request = webSearch => JSON.parse(buildRequest(cfg, "s", [], { tools, webSearch }).body);
	const active = request("auto");
	assert.deepEqual(active.tools.map(t => t.type), ["function", "file_search", "web_search"]);
	assert.equal(active.tools[0].parameters.properties.animated.type, "boolean");
	assert.equal(active.temperature, 0.3);
	assert.deepEqual(active.include, ["file_search_call.results", "web_search_call.action.sources"]);
	const off = request("off");
	assert.deepEqual(off.tools.map(t => t.type), ["function", "file_search"]);
	assert.deepEqual(off.include, ["file_search_call.results"]);
	assert.equal(off.tool_choice, undefined);
});

test("自动搜索按完成记录标注。Siri 正文含行内链接，最近请求保存来源，不记录搜索词", async t => {
	const up = await startFakeProvider({ chat: searched });
	t.after(() => up.close());
	const result = await trigger({ ...relay(up), WebSearch: "auto" });
	assert.equal(result.content, "今天晴 [气象台](https://example.org/weather)。明天多云。");
	const req = up.requests[0];
	assert.equal(req.url, "/v1/responses");
	assert.deepEqual(req.body.tools, [{ type: "web_search" }]);
	assert.equal(req.body.tool_choice, "auto");
	assert.equal(req.body.store, false);
	const entry = buildView().history[0];
	assert.equal(entry.search, "used");
	assert.deepEqual(entry.sources, [source]);
	assert.ok(!JSON.stringify(readState()).includes(search.action.query));
});

test("自动模式未调用搜索时正常回答，不把回答里的网址当成搜索证据", async t => {
	const up = await startFakeProvider({ chat: () => response(message("见 https://example.org")) });
	t.after(() => up.close());
	const result = await trigger({ ...relay(up), WebSearch: "auto" });
	assert.match(result.content, /^见 /);
	assert.equal(readState().last.search, "skipped");
	assert.equal(readState().last.sources, undefined);
});

test("强制模式仅接受搜索成功的结果，缺记录、搜索失败和工具被拒都不降级", async t => {
	const cases = [
		response(message("未核实的内容", [citation])),
		response({ ...search, status: "failed" }, message("未核实的内容")),
		{ status: 400, body: { error: { message: "web_search unsupported" } } },
	];
	const up = await startFakeProvider({ chat: () => cases.shift() });
	t.after(() => up.close());
	for (const reason of [/强制搜索失败/, /联网搜索失败/, /搜索请求失败.*web_search unsupported/]) {
		const result = await trigger({ ...relay(up), WebSearch: "required", ImageProvider: "relay", ImageModel: "img" });
		assert.match(result.content, reason);
		assert.doesNotMatch(result.content, /未核实的内容/);
		assert.equal(readState().last.search, "failed");
		assert.equal(readState().last.ok, false);
	}
	assert.equal(up.requests.length, 3);
	assert.ok(up.requests.every(req => req.body.tool_choice === "required"));
});

test("服务商明确拒绝 web_search 后，自动模式的重试保留绘图工具并提示未联网", async t => {
	const up = await startFakeProvider({ chat: req => req.body.tools?.some(tool => tool.type === "web_search")
		? { status: 400, body: { error: { message: "unsupported web_search" } } } : response(message("普通回答")) });
	t.after(() => up.close());
	const result = await trigger({ ...custom(up), WebSearch: "auto", ImageProvider: "relay", ImageModel: "img", RelayURL: up.url });
	assert.match(result.content, /本次未联网.*\n普通回答/);
	assert.equal(up.requests.length, 2);
	assert.deepEqual(up.requests[1].body.tools.map(tool => tool.name), ["generate_image"]);
	assert.equal(up.requests[1].body.include, undefined);
	assert.equal(up.requests[1].body.tool_choice, undefined);
	assert.equal(readState().last.search, "failed");
});

test("写作和相机识图不带联网工具，包括自定义服务商中的旧联合配置", async t => {
	const up = await startFakeProvider({ chat: () => response(message("内容")) });
	t.after(() => up.close());
	const settings = { ...custom(up), WebSearch: "required", Custom_ab12cd_Body: JSON.stringify({ tools: [{ type: "web_search" }, { type: "function", name: "generate_image" }] }) };
	await trigger(settings, composeBody([{ type: "text", text: "写一首诗" }]), AGENTS.compose);
	await trigger(settings, visionBody([{ type: "image_url", image_url: { url: "data:image/jpeg;base64,QUJD" } }]), AGENTS.vision);
	assert.equal(up.requests.length, 2);
	for (const req of up.requests) {
		assert.equal(req.body.tools, undefined);
		assert.equal(req.body.tool_choice, undefined);
	}
});

test("从最终流式事件保留行内引用，去掉重复来源和非网页地址，缺少标注时保留查阅网页", () => {
	const annotations = [citation, citation, { ...citation, url: "javascript:void(0)" }];
	const final = { type: "response.completed", response: response(search, message("今天晴。", annotations)).body };
	const result = parseResponse(200, 'data: {"type":"response.output_text.delta","delta":"今天晴。"}\n\ndata: ' + JSON.stringify(final) + "\n\n");
	assert.equal(result.search, "used");
	assert.deepEqual(result.sources, [source]);
	assert.equal(result.text, "今天晴 [气象台](https://example.org/weather)。");
	const fallback = parseResponse(200, JSON.stringify(response({ ...search, action: { sources: [source, source] } }, message("晴")).body));
	assert.match(fallback.text, /查阅网页 .*example.org/);
	assert.deepEqual(fallback.sources, [source]);
});

test("对话模型面板仅在 Responses 下显示联网搜索，内置、普通中转、自定义均可切换", async () => {
	const panel = await openPanel({ args: openai });
	assert.equal(panel.value("对话模型", "联网搜索"), "关闭");
	panel.choose(panel.select("对话模型", "联网搜索"), "auto");
	panel.button("保存").click();
	await panel.settle();
	assert.equal(readSettings().WebSearch, "auto");
	panel.choose(panel.select("对话模型", "对话接口"), "openai");
	assert.equal(panel.hasRow("对话模型", "联网搜索"), false);
	panel.choose(panel.select("对话模型", "服务商"), "relay");
	panel.cardButton("对话模型", "Responses").click();
	assert.equal(panel.value("对话模型", "联网搜索"), "自动");
});

test("面板按草稿测试强制搜索，回答包含行内链接，空白测试不触发搜索", async t => {
	const up = await startFakeProvider({ chat: req => req.body.tools ? searched() : response(message("pong")) });
	t.after(() => up.close());
	const panel = await openPanel({ seed: () => saveSettings({ set: custom(up) }) });
	panel.choose(panel.select("对话模型", "联网搜索"), "required");
	panel.cardButton("测试连接", "发送测试").click();
	await panel.settle();
	assert.equal(up.requests[0].body.tools, undefined);
	panel.type(panel.area("测试连接"), "查一下天气");
	panel.cardButton("测试连接", "发送测试").click();
	await panel.settle();
	assert.equal(up.requests[1].body.tool_choice, "required");
	const result = panel.section("测试连接").querySelector(".result");
	assert.match(result.textContent, /已搜索/);
	const link = result.querySelector(".reply").querySelector("a");
	assert.equal(link.attrs.href, source.url);
	assert.equal(link.attrs.rel, "noopener noreferrer");
	assert.equal(link.textContent, source.title);
	assert.equal(readState().test.sources, undefined);
});

test("最近请求中能直接打开来源，清除统计时一并删除本机记录", async () => {
	const panel = await openPanel({ args: openai, seed() {
		const base = { ok: true, kind: "text", feature: "chat", ms: 2000, chars: 42 };
		recordRequest({ ...base, search: "skipped" });
		recordRequest({ ...base, search: "failed", warning: "服务商拒绝了搜索" });
		recordRequest({ ...base, search: "used", sources: [source] });
	} });
	const card = panel.section("最近请求");
	assert.match(card.textContent, /已搜索/);
	assert.match(card.textContent, /未见搜索记录/);
	assert.match(card.textContent, /搜索失败/);
	assert.match(card.querySelector("summary").textContent, /网页来源（1）/);
	assert.equal(card.querySelector("a").attrs.href, source.url);
	panel.cardButton("最近请求", "清除").click();
	panel.answer("清除");
	await panel.settle();
	assert.ok(!JSON.stringify(readState()).includes(source.url));
});
