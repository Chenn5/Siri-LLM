import { readFileSync } from "node:fs";

const { version } = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));

/**
 * esbuild 打包选项。build.mjs 和测试共用，保证测试跑的就是最终发布的那份代码。
 * 输出到 dist/，每个入口一个文件：SiriZhiLian19.request.js、SiriZhiLian19.account.js、SiriZhiLian19.image.js、SiriZhiLian19.panel.js、SiriZhiLian19.web.js。
 */
export const bundleOptions = {
	entryPoints: {
		"SiriZhiLian19.request": "src/request.entry.mjs",
		"SiriZhiLian19.account": "src/account.entry.mjs",
		"SiriZhiLian19.image": "src/image.entry.mjs",
		"SiriZhiLian19.panel": "src/panel.entry.mjs",
		"SiriZhiLian19.web": "src/web.entry.mjs",
	},
	outdir: "dist",
	bundle: true,
	// Surge 把脚本当普通脚本执行（不是 ES 模块），所以打成自执行函数
	format: "iife",
	// 取 util 的通用入口，不会带进 Node 专用的 node-fetch
	platform: "browser",
	target: "es2022",
	minify: true,
	legalComments: "none",
	// 固定严格模式，产物不随上级目录里的 tsconfig 变
	tsconfigRaw: { compilerOptions: { alwaysStrict: true } },
	// 设置面板的「关于」里显示版本号（src/web-api.mjs 里读它）
	define: { __SIRI_LLM_VERSION__: JSON.stringify(version) },
};
