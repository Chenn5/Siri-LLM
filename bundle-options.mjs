import { readFileSync } from "node:fs";
import { deflateRawSync } from "node:zlib";
import { transform } from "esbuild";
import { MODULE_ID } from "./src/constants.mjs";
import { client } from "./src/web-client.mjs";

const { version } = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));

// 网页代码只在打开设置面板时才需要。压缩后放进单文件，给本机解密留出空间。
const panelSource = {
	name: "panel-source",
	setup(build) {
		build.onLoad({ filter: /[/\\]web-client\.mjs$/ }, async () => {
			const { code } = await transform(client.toString(), { target: "es2022", minify: true, legalComments: "none" });
			const packed = deflateRawSync(code, { level: 9 }).toString("base64");
			return { contents: `import { inflateSync } from "fflate";
				import { base64ToBytes, decodeUtf8 } from "./bytes.mjs";
				export const clientSource = () => decodeUtf8(inflateSync(base64ToBytes("${packed}")));` };
		});
	},
};

/**
 * esbuild 打包选项。build.mjs 和测试共用，保证测试跑的就是最终发布的那份代码。
 * 输出到 dist/，每个入口一个文件：SiriZhiLian.request.js、SiriZhiLian.account.js、SiriZhiLian.image.js、SiriZhiLian.panel.js、SiriZhiLian.web.js。
 */
export const bundleOptions = {
	plugins: [panelSource],
	entryPoints: {
		[`${MODULE_ID}.request`]: "src/request.entry.mjs",
		[`${MODULE_ID}.account`]: "src/account.entry.mjs",
		[`${MODULE_ID}.image`]: "src/image.entry.mjs",
		[`${MODULE_ID}.panel`]: "src/panel.entry.mjs",
		[`${MODULE_ID}.web`]: "src/web.entry.mjs",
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
	define: { __SIRI_ZHILIAN_VERSION__: JSON.stringify(version) },
};
