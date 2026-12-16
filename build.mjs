import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { build } from "esbuild";
import { bundleOptions } from "./bundle-options.mjs";
import { DISPLAY_NAME, MODULE_ID } from "./src/constants.mjs";
import { renderLoon, renderModule, renderQuanX, renderStash } from "./src/module.mjs";

/**
 * 构建：把入口打成各个代理工具都能直接加载的单文件脚本（dist/），
 * 并生成各工具配置、截图版和 4 MiB 对照模块：SiriZhiLian.sgmodule（Shadowrocket、Surge）、.lpx（Loon）、.quanx.conf（Quantumult X）、.stoverride（Stash）。
 *
 * 默认使用 package.json 的 scriptCommit 锁定全部远程脚本。--scripts-only 只生成待发布的脚本。
 * 环境变量 SCRIPT_BASE 可指定自己的脚本前缀
 *   - 设置了：配置里的脚本路径是完整网址，装的时候各个工具自动下载脚本；
 *   - 显式留空：脚本路径是文件名，把 Surge 模块和 dist 里的 .js 放进 Surge 配置目录即可（其余三个工具要用网址）。
 */
const { version, scriptCommit } = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));

mkdirSync("dist", { recursive: true });
await build({ ...bundleOptions, logLevel: "info" });
if (process.argv.includes("--scripts-only")) process.exit(0);

if (process.env.SCRIPT_BASE === undefined && !/^[0-9a-f]{40}$/.test(scriptCommit)) {
	throw new Error("请把已发布脚本的完整提交 ID 写入 package.json 的 scriptCommit。");
}
const scriptBase = process.env.SCRIPT_BASE ?? `https://raw.githubusercontent.com/Chenn5/Siri-LLM/${scriptCommit}/dist`;

const pad = n => String(n).padStart(2, "0");
const now = new Date();
const date = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
const options = { version, date, scriptBase };
const files = { [`${MODULE_ID}.sgmodule`]: renderModule(options), [`${MODULE_ID}.lpx`]: renderLoon(options), [`${MODULE_ID}.quanx.conf`]: renderQuanX(options), [`${MODULE_ID}.stoverride`]: renderStash(options) };
files[`${MODULE_ID}-Screen.sgmodule`] = renderModule({ ...options, displayName: DISPLAY_NAME + " · 截图版", screen: true });
files[`${MODULE_ID}-4MiB.sgmodule`] = renderModule({ ...options, displayName: DISPLAY_NAME + " · 4 MiB 对照", requestLimit: 4194304 });
for (const [file, text] of Object.entries(files)) writeFileSync(file, text);
console.log(`配置：${Object.keys(files).join("、")}（脚本路径：${scriptBase ? `${scriptBase}/…` : "文件名"}）`);
