import assert from "node:assert/strict";
import { test } from "node:test";
import vm from "node:vm";
import { surge } from "./surge-global.mjs";
import { readSettings } from "../src/settings.mjs";
import { issueToken, panelGate } from "../src/web-auth.mjs";
import { panelPost } from "../src/web-post.mjs";
import { openPost, preparePost } from "../src/web-seal.mjs";
import { openPanel } from "./panel-harness.mjs";

const settings = { OpenAIKey: "test-credential-for-chat", RelayKey: "test-credential-for-images", Custom_abcdef_Headers: '{"X-Auth":"custom-secret"}' };
const boot = { token: "private-panel-token", gate: "ab".repeat(16) + "cd".repeat(16) };
const proof = boot.gate.slice(32);
const reply = value => new Response(JSON.stringify(value), { status: 200 });

test("断连时保存、测试、选模型和试画只发本机检查，外站普通成功响应不能解锁草稿", async () => {
	for (const action of ["save", "test", "models", "draw"]) {
		const seen = [];
		const data = action === "save" ? { set: settings } : { values: settings, prompt: "private-prompt" };
		await assert.rejects(panelPost(boot, action, data, async (url, init) => {
			seen.push({ url, ...init });
			return reply({ ok: true, proof: "not-the-panel" });
		}), /未接管/);
		assert.equal(seen.length, 1);
		assert.equal(seen[0].redirect, "error");
		assert.equal(seen[0].mode, "same-origin");
		assert.equal(seen[0].referrerPolicy, "no-referrer");
		assert.equal(seen[0].credentials, "omit");
		assert.deepEqual(Object.keys(JSON.parse(seen[0].body)), ["key"]);
		assert.doesNotMatch(JSON.stringify(seen), /test-credential-|custom-secret|private-prompt|private-panel-token/);
		assert.ok(!JSON.stringify(seen).includes(proof));
	}
});

test("检查通过后断连，外站只能收到密文，没有临时密钥、原始令牌和草稿，不自动重试", async () => {
	const requests = [];
	await assert.rejects(panelPost(boot, "save", { set: settings }, async (url, init) => {
		requests.push({ url, ...init });
		return requests.length === 1 ? reply({ proof }) : reply({ ok: true });
	}), /未收到本机确认/);
	assert.equal(requests.length, 2);
	const [first, second] = requests;
	assert.deepEqual(Object.keys(JSON.parse(second.body)), ["iv", "box"]);
	assert.ok(!JSON.stringify(second).includes(JSON.parse(first.body).key));
	assert.doesNotMatch(JSON.stringify(second), /test-credential-|custom-secret|private-panel-token|OpenAIKey|RelayKey/);
});

test("浏览器缺少 Web Crypto 时停止提交，绝不退回明文", async () => {
	let count = 0;
	const post = vm.runInNewContext(`(${panelPost.toString()})`, { crypto: {} });
	await assert.rejects(post(boot, "save", { set: settings }, () => count++), /无法加密/);
	assert.equal(count, 0);
});

test("临时密钥只能用一次，密文损坏、过期或操作名不匹配时拒绝处理", async () => {
	surge.reset();
	const token = issueToken();
	const gate = panelGate();
	const probe = gate.slice(0, 32);
	const frames = [];
	await panelPost({ token, gate }, "save", { set: settings }, async (_, init) => {
		frames.push(JSON.parse(init.body));
		return frames.length === 1 ? reply({ proof: gate.slice(32) }) : new Response("{}", { headers: { "X-SiriZhiLian-Proof": gate.slice(32) } });
	});
	const [{ key }, data] = frames;
	preparePost("save", probe, key);
	assert.deepEqual(openPost("save", probe, data), { token, action: "save", body: { set: settings } });
	assert.equal(openPost("save", probe, data), undefined);
	preparePost("test", probe, key);
	assert.equal(openPost("test", probe, data), undefined);
	preparePost("save", probe, key);
	const bytes = Buffer.from(data.box, "base64");
	bytes[0] ^= 1;
	assert.equal(openPost("save", probe, { ...data, box: bytes.toString("base64") }), undefined);
	preparePost("save", probe, key);
	const slot = "SiriZhiLianPanelOnce_save";
	surge.store.set(slot, JSON.stringify({ key, probe, t: Date.now() - 31_000 }));
	assert.equal(openPost("save", probe, data), undefined);
	assert.deepEqual(readSettings(), {});
});

test("面板编辑过程中断开，保存失败有提示，草稿留在页面且没有写入本机设置", async () => {
	const panel = await openPanel({ args: { Provider: "openai" } });
	panel.type(panel.input("对话模型", "密钥"), settings.OpenAIKey);
	panel.net.offline = true;
	const count = panel.wire.length;
	panel.button("保存").click();
	await panel.settle();
	assert.equal(panel.wire.length, count + 1);
	assert.doesNotMatch(JSON.stringify(panel.wire), /test-credential-for-chat/);
	assert.match(panel.toast().textContent, /请重连/);
	assert.equal(panel.barShown(), true);
	assert.deepEqual(readSettings(), {});
});
