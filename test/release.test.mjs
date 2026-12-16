import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = file => readFileSync(new URL("../" + file, import.meta.url), "utf8");
const { scriptCommit, version } = JSON.parse(read("package.json"));

test("公开发布的六份配置使用同一次提交的脚本和图标", () => {
	assert.match(scriptCommit, /^[a-f0-9]{40}$/);
	const base = `https://raw.githubusercontent.com/Chenn5/Siri-LLM/${scriptCommit}/`;
	for (const suffix of [".sgmodule", "-Screen.sgmodule", "-4MiB.sgmodule", ".lpx", ".quanx.conf", ".stoverride"]) {
		const config = read("SiriZhiLian" + suffix);
		const module = suffix.endsWith(".sgmodule");
		const names = ["request", "account", "image", "web"];
		if (module || suffix === ".stoverride") names.push("panel");
		const urls = config.match(/https?:\/\/[^\s,'"]+\.js(?:\?[^\s,'"]+)?/g) ?? [];
		const expected = names.map(name => `${base}dist/SiriZhiLian.${name}.js` + (module ? "?v=" + version : ""));
		assert.deepEqual(urls.sort(), expected.sort(), suffix);
		if (suffix !== ".quanx.conf") assert.ok(config.includes(base + "docs/icon.png"), suffix);
	}
});
