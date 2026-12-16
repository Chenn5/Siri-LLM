import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { build } from "esbuild";
import { bundleOptions } from "./bundle-options.mjs";
import { DISPLAY_NAME, MODULE_ID } from "./src/constants.mjs";
import { renderLoon, renderModule, renderQuanX, renderStash } from "./src/module.mjs";

/**
 * 构建：把入口打成各个代理工具都能直接加载的单文件脚本（dist/），
 * 并生成各工具配置、截图版和 4 MiB 对照模块：SiriZhiLian.sgmodule（Shadowrocket、Surge）、.lpx（Loon）、.quanx.conf（Quantumult X）、.stoverride（Stash）。
 *
 * 环境变量 SCRIPT_BASE：脚本所在网址的前缀，例如 https://raw.githubusercontent.com/你/仓库/main/dist
 *   - 设置了：配置里的脚本路径是完整网址，装的时候各个工具自动下载脚本；
 *   - 显式留空：脚本路径是文件名，把 Surge 模块和 dist 里的 .js 放进 Surge 配置目录即可（其余三个工具要用网址）。
 */
const { version } = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));
const scriptBase = process.env.SCRIPT_BASE ?? "https://raw.githubusercontent.com/Chenn5/Siri-LLM/main/dist";

mkdirSync("dist", { recursive: true });
await build({ ...bundleOptions, logLevel: "info" });

const pad = n => String(n).padStart(2, "0");
const now = new Date();
const date = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
const options = { version, date, scriptBase };
const files = { [`${MODULE_ID}.sgmodule`]: renderModule(options), [`${MODULE_ID}.lpx`]: renderLoon(options), [`${MODULE_ID}.quanx.conf`]: renderQuanX(options), [`${MODULE_ID}.stoverride`]: renderStash(options) };
files[`${MODULE_ID}-Screen.sgmodule`] = renderModule({ ...options, displayName: DISPLAY_NAME + " · 截图版", screen: true });
files[`${MODULE_ID}-4MiB.sgmodule`] = renderModule({ ...options, displayName: DISPLAY_NAME + " · 4 MiB 对照", requestLimit: 4194304 });
for (const [file, text] of Object.entries(files)) writeFileSync(file, text);
console.log(`配置：${Object.keys(files).join("、")}（脚本路径：${scriptBase ? `${scriptBase}/…` : "文件名"}）`);
