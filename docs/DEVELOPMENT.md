# 开发说明

## 命令和目录

构建与测试使用 Node.js 20.19.0 或更高版本。

```bash
npm ci                           # 安装锁定的依赖
npm test                         # 全部测试（不会访问外网）
npm run build                    # 打包脚本并生成四个工具的配置
npm run dev                      # 在电脑上预览设置面板
```

`npm run dev` 之后打开 <http://localhost:5191/>（需要 Node 22.2 以上）。它把浏览器的请求交给真正的 `src/web.mjs`，模型、画图、模型列表、余额由一个本地的假服务代答，所以「测试」「选择」「画一张试试」都有结果；数据只存在内存里。看手机上的效果，把浏览器窗口调成手机宽度即可。改了 `src/web-style.mjs` 里的样式或 `src/web-glass.mjs` 里的主题脚本，刷新页面就能看到，不用重启（改 `src/web-client.mjs` 要重启）。

对照真实抓包样本（前三个指向抓到的 SSE 响应文件，视觉智能的是整段 HAR；没设置时对应的测试会跳过）：

```bash
SIRI_SAMPLE=/路径/文字回答样本 SIRI_IMAGE_SAMPLE=/路径/画图回答样本 SIRI_COMPOSE_SAMPLE=/路径/创作回答样本 SIRI_VISION_HAR=/路径/视觉智能的抓包.har npm test
```

在电脑上用打包好的脚本真实调用一次，不用等手机上的 Siri（会依次演示对话、账号名、面板，生成了图片的话还会把图取回来存到临时目录）：

```bash
E2E_PROVIDER=deepseek E2E_KEY=你的密钥 node e2e.mjs
E2E_PROVIDER=deepseek E2E_KEY=对话密钥 E2E_IMAGE_PROVIDER=openai E2E_IMAGE_KEY=画图密钥 node e2e.mjs "画一只小企鹅"
```

目录：

```
src/main.mjs         对话脚本：解析 Siri 请求 → 问模型 → （画图）→ 生成 Siri 响应
src/account.mjs      账号信息脚本：生成账号名
src/serve-image.mjs  本地图片脚本：返回存好的图片
src/panel.mjs        Surge 面板脚本
src/notify.mjs       发通知（$notification，Quantumult X 用 $notify；发不出去也不影响脚本）
src/web.mjs          设置面板脚本：路由、入口跳转、令牌和跨站检查
src/web-api.mjs      设置面板的后端接口（状态、保存、测试、模型列表、画图测试、余额……）
src/web-auth.mjs     设置面板的访问令牌
src/web-post.mjs     浏览器检查本机接管并加密提交
src/web-seal.mjs     本机接收一次性密钥、验证并解密请求
src/web-page.mjs     设置面板的页面外壳、响应头（内容安全策略）、提示页
src/web-client.mjs   设置面板的网页端程序（在手机浏览器里运行；页面直接用它的源码）
src/web-glass.mjs    设置面板的主题切换和 Safari 顶栏颜色（在手机浏览器里运行；页面直接用它的源码）
src/web-style.mjs    设置面板的样式（高斯模糊 / 简约两套主题，手机底部标签栏 / 宽屏侧栏）
src/web-icon.mjs     设置面板的应用图标（浅色 / 深色两张，data URI）
src/settings.mjs     面板里保存的设置，和模块参数合并
src/settings-rules.mjs  面板提交的值的校验规则（每个模块参数一条）
src/models.mjs       向服务商要模型列表
src/test-model.mjs   测试模型（Surge 面板和设置面板共用）
src/now.mjs          「当前时间」说明
src/compose.mjs      创作（写作工具里的「撰写」）：内置提示词、输出格式、把回答拆成正文和三条建议
src/vision.mjs       视觉智能（相机识图）：内置提示词、不能识图时的说明、标题
src/features.mjs     接管项：按 User-Agent 认出是哪个功能发的请求、各自的开关和说明
src/headers.mjs      读请求头（名字不分大小写）
src/config.mjs       参数解析与校验
src/providers.mjs    服务商表（想再兼容一家，在这里加一行；`textOnly` 标出不能识图的型号，`body` 是对话请求里固定带的参数）
src/custom.mjs       自定义服务商：设置项的名字、接口格式和模板、请求头 / 请求体参数的校验、整理成配置
src/urls.mjs         服务商地址的整理（自动补 /v1、Azure 的资源地址和 api-version、认 Google 的地址）
src/llm.mjs          构造请求、解析 OpenAI / Claude 两种格式的返回（含工具调用）、请求被对方断开、上游回 503 时重发一次（fetchWithRetry）
src/image.mjs        画图工具、画图接口（Google 地址走 Gemini 原生 :generateContent，其余是 /images/generations）、把图片存到本地；生成加下载共用一份时间额度
src/balance.mjs      余额查询（带缓存）
src/siri.mjs         Siri（千问协议）的请求解析与响应事件生成（文字、画图）
src/state.mjs        请求结果和请求记录、余额缓存、本地图片的持久化
src/stages.mjs       单独持久化脚本处理进度，保留最近 8 次执行
src/cloud.mjs        按图片会话登记服务商响应标识
src/cloud-delete.mjs 按服务商及原接口分批删除，汇总确认结果
src/privacy.mjs      清理诊断记录和搜索来源中的敏感信息
src/session.mjs      追问的前文：回答后存下对话，追问时按会话号取回
src/bytes.mjs        base64（解码不复制长字符串，省手机内存）与图片格式 / 尺寸识别
src/budget.mjs       一次问话里共用的时间额度
src/log.mjs          不带 emoji 的日志；脚本结束时交出结果（Quantumult X、Stash 的格式不同）
src/platform.mjs     当前是哪个代理工具，及报错里对应的说法
src/forward.mjs      Quantumult X 的「原样放行」：脚本重发原请求
src/constants.mjs    要拦截的主机名与 pattern
src/arguments.mjs    模块参数表（各工具的配置文件由它生成）
src/module.mjs       生成四个配置：.sgmodule（Surge）、.lpx（Loon）、.quanx.conf（Quantumult X，给远程重写用，不带段头）、.stoverride（Stash）
src/deps.mjs         统一从 util 取用工具；补上 Loon / Stash / Shadowrocket 清理存储、Quantumult X 取二进制
dev/panel-server.mjs 在电脑上预览设置面板（npm run dev）
test/fake-dom.mjs、test/panel-harness.mjs  在 Node 里运行设置面板网页端程序的假浏览器和测试台
test/glass-env.mjs   主题脚本的假浏览器（假 localStorage、matchMedia、theme-color 标签、滚动事件）和假的 siriGlass
test/platform-env.mjs  Loon / Quantumult X / Stash 的假运行环境（Surge 的是 surge-env.mjs）
test/platforms.test.mjs  四个配置文件的写法和互相一致；platform-runtime.test.mjs 在三个假环境里跑打包后的脚本
test/stash-arguments.test.mjs  按官方文档核对 Stash 覆写参数的声明和代入；yaml-subset.mjs 是配套的严格 YAML 解析器
```

- 为什么不用 util 的包入口：它在加载时会解析整个 `$argument`，日志开到 `DEBUG` 会把密钥打出来，它的 `qs.parse` 还会截断含 `=` 的值、遇到单独的 `%` 直接抛错。所以参数由 `src/config.mjs` 自己解析，只按需引入 util 的具体模块，见 `src/deps.mjs`。
- 测试跑的是最终打包出来的脚本：放进一个只有 Surge（或 Loon / Quantumult X / Stash）全局变量的沙盒里，没有 Node 的 `require` / `process`。打包结果必须是纯 ASCII，所以源码里正则里的中文要写成 Unicode 转义。
- 四个工具的差别只在三处：配置文件的写法（`src/module.mjs`）、脚本交出结果的方式（`src/log.mjs` 的 `complete`）、存储删除和二进制请求（`src/deps.mjs`）。本地回复统一写成 Surge 的 `{response:{…}}`，放行统一写成 `{}`，由 `complete` 转成各工具认的格式。
- 模块参数、`argument=`、代码三处都由 `src/arguments.mjs` 保持一致，测试会检查。设置面板能保存的项也必须和模块参数一一对应（`src/settings-rules.mjs`），少一项、多一项都会让测试失败。
- Stash 的覆写参数（`arguments`）同样由参数表生成：只有 `1` / `0` 的做成 `switch`，有固定选项的做成 `select`，其余是 `input`。Stash 脚本的 `argument` 是字符串，所以每个脚本和磁贴写成 `{"名称":${args.名称|json},…}`，Stash 代入后脚本拿到一段 JSON 文本，`parseArgument` 解开它（开关的 `true` / `false` 变成 `1` / `0`）。万一 Stash 没有代入（模板原样留在 `$argument` 里），`parseArgument` 解析出来是空，设置面板里存的设置照常生效。
- 设置面板把 `src/web-client.mjs` 的页面函数和 `src/web-post.mjs` 的加密提交函数嵌入 `<script>`。测试在隔离的沙盒里用假浏览器运行它（也运行打包压缩后的版本），所以它引用了模块里的任何变量都会当场失败；同时检查它不使用 `innerHTML` 之类会把文字当成网页代码的接口。
- 主题脚本（`src/web-glass.mjs`）同样是自给自足的函数，页面把它放在网页端程序前面运行。它管三件事：主题（高斯模糊 / 简约，存在 `localStorage` 的 `siri-zhilian-look` 里，简约时给 `<html>` 加 `theme-minimal` 类）、滚动状态（滚过一点就给 `<html>` 加 `scrolled` 类，顶栏据此从透明变成磨砂）、把 `theme-color` 元标签改成当前主题和浅 / 深色对应的颜色（iOS Safari 的顶栏靠它）。它还向网页端程序暴露全局的 `siriGlass`（`look` / `set` / `reset` / `subscribe`）。磨砂和背景动效都是纯 CSS（`src/web-style.mjs`），没有 WebGL；颜色变量改了，`test/web-style.test.mjs` 会重新核对文字对比度。样子要在真浏览器里看：`npm run dev` 打开面板，调窗口尺寸、切浅色 / 深色、切主题。
- 本地图片：Surge 单个存储值最大 4MB，所以按每块 3,000,000 个 base64 字符拆开存（`SiriZhiLianImage_<id>`、`SiriZhiLianImage_<id>_<序号>`，第一块带 `parts`）。单张最多 8 块（18 MB），所有图合计最多 12 块，最多保留 5 张图；只有一块的图和旧格式相同。
- 追问：Siri 接着问时发往 `/v1/sessions/<会话号>/responses`（抓包确认），请求里只有新的一句话和 `previous_choice_id`；这个地址不拦的话，请求会原样发给千问，千问返回 `session not exist or expired`，Siri 显示「无法从千问获得回答」。前文存在 `SiriZhiLianSessions`（`src/session.mjs`），整块读写，所以有条数、字数、段数和时间的上限。照片分开保存在 `SiriZhiLianSessionPhoto_<ref>`，会话仅保存位置和字符数。在追问时按需恢复，过期或淘汰后随会话清理。所有会话共用 `KEEP_PHOTO_CHARS`（240 万个 Base64 字符）。文字新会话无需加载其他会话的照片。追问的响应沿用地址里的会话号，开头不发 `session.created`：这一点是照首次回答推的，没抓到千问对追问的真实响应，只有 @Rabbit-Spec 在 iOS 和 Mac 上测试过这种写法。要对照，在设置里关掉「Siri 对话」接管，让千问真的答一次首问和一次追问，抓下来看。
- 断流重发：连接被复用时，如果对方已经把它关掉，会报 `EOF`、`Connection reset by peer` 之类的错，原样重发一次通常就通（`src/llm.mjs` 的 `fetchWithRetry`，对话、画图、下载都走它）。只认这类错误：超时、DNS、证书不重发；剩下的时间不到 10 秒也不重发。不加 `Connection: close`，HTTP/2 不允许这个头。
- 上游忙：抓包里 Gemini 回过一次 503（`UNAVAILABLE`，「This model is currently experiencing high demand」）。`fetchWithRetry` 对 503 隔 1 秒（util 的 `wait`，Surge 手册确认脚本支持 `setTimeout`）再发一次，同样只一次、剩不到 10 秒不发，重发的超时是剩下的秒数减去等的 1 秒。只认 503：429（限流）、502 / 504（网关）、529（Claude 过载）不重发，要加再说。日志里会有「上游回 503（太忙），1 秒后重发一次」。
- Quantumult X 的请求超时：官方 `sample.conf` 写明 `$task.fetch` 默认 10 秒超时，文档没有给调大的办法。util 的 `fetch` 把 `Timeout` 换算成毫秒放进请求对象的 `timeout` 字段，并另设定时器兜底；QX 认不认这个字段没验证过，所以 `Timeout` 在 QX 上只确定能缩短。下载图片的二进制请求（`src/deps.mjs`）不带这个字段。要验证：QX 里用一个答得超过 10 秒的模型，`Timeout` 设 60，看是不是 10 秒左右断开，断开时报「连不上模型服务」。

## 图片输入

`src/constants.mjs` 的 `MAX_INPUT_IMAGE_BYTES` 限定一次请求带入的图片合计最多 18,000,000 字节。主版 `SiriZhiLian.sgmodule` 的对话规则使用 `max-size=-1`，避免在每次文字请求的规则里指定 26 MB。[Surge 的参数说明](https://manual.nssurge.com/scripting/http-request.html#max-size)适用于 Surge，Shadowrocket 的缓冲策略和容量需要在真机上确认。`SiriZhiLian-4MiB.sgmodule` 仅调整显示名并将同一规则的上限恢复为 4,194,304 字节。Stash 使用 26,000,000 字节，包含 24,000,000 字节的 Base64 数据和 2,000,000 字节的正文余量。设置面板的请求体上限仍为 262,144 字节。

`src/main.mjs` 只统计 `request.messages` 中的图片。`base64ByteLength` 根据有效字符数计算原文件大小，无需额外分配图片缓冲区。超限时返回本地提示并记录失败。追问的照片缓存和绘图输出仍分别由 `src/session.mjs` 和 `src/image.mjs` 控制。

`parseImageJSON` 先分离无转义的大图字段，其他字段仍由标准 JSON 解析器处理。发往模型的请求先序列化文字和参数，再放回图片。生成的标准 Base64 可以直接读取尺寸和 GIF 帧数。取图时用尾块计算总长度，在最终字节数组内逐块解码。

### 截图版

`SiriZhiLian-Screen.sgmodule` 的对话规则设置 `binary-body-mode=1` 和固定脚本参数 `ScreenCloud="1"`。同一条规则也处理视觉智能和写作工具。参考 [Surge 请求脚本的二进制正文接口](https://manual.nssurge.com/scripting/http-request.html#binary-body-mode)。Shadowrocket 是否按字节交付正文以「读取请求字节」阶段为准。

`src/screen.mjs` 分离超过 64 KiB 的 Base64 字段，保留字节视图，解码其余 JSON。`src/llm.mjs` 先序列化文字和参数，按图片出现顺序将原始 Base64 写入最终的 UTF-8 请求体，保留 JSON 中已转义的斜杠。`src/main.mjs` 按 UTF-8 字节返回事件流。`ScreenCloud` 标识截图版，即使代理工具按字符串交付某轮消息，仍能在同一个会话内追问。

截图版开启云端图片存储后，Siri 对话、视觉智能在首张图片进入 Responses 时设置 `store: true`。`src/session.mjs` 在 `SiriZhiLianSessions` 对应会话中保存文字和 `cloud`，不保存输入图片。`cloud` 记录服务商、接口地址、模型和上游响应 ID。下一轮 `previous_response_id` 指向最近成功的响应，`input` 仅包含新增消息和需要交还的 `function_call_output`。普通 JSON 和流式 `response.completed` 都从完整响应对象读取 ID。上游 ID 不写入阶段日志、最近请求或 Siri 回复。

最近的图片会话带有 `cloud.latest` 标记，在现有 6 段会话中保留一个位置。一小时没有成功回答就过期。新会话未附图、问题开头明确提到上张图时，`src/main.mjs` 检查服务商、接口地址和模型，匹配后只提交当前问题及必要的工具结果。成功时把标记移到新会话。原会话仍可单独追问，失效时只解除对应关联。新图未返回标识时清除旧标记，避免选中更早的图。

`SiriZhiLianCloudImages` 独立于一小时的追问缓存。`cloud.group` 在重新唤起 Siri 时沿用，解析 Responses 响应时登记每轮标识。`cloud-list` 返回本机分组号和摘要。`cloud-delete` 从当前生效设置读取接口与认证信息，核对原服务商和地址后，每批从后向前处理最多四条，客户端用 `next` 继续上一批。仅移除 2xx 且 `deleted: true` 和 `id` 匹配的响应。失败或未确认的条目可再次请求删除。

同一会话连续追问、重新唤起 Siri、删除和重试、服务商拒绝存储和 18 MB 边界可用 `node --test --test-name-pattern="截图版" test/platform-runtime.test.mjs` 验证。

模型请求体为字节时，`callModel` 同时启用 `$httpClient` 的 `binary-mode`。`responseText` 从 `body` 或 `bodyBytes` 读取正文，按 UTF-8 解码字节，再交给 JSON 或事件流解析器。阶段日志记录正文类型、HTTP 状态码和可用的字节数。

## 阶段日志

`BlockFallback` 默认开启。未识别请求和处理异常时交出本机响应，Quantumult X 因此也不会调用 `forward`。`src/privacy.mjs` 在写入和读取请求记录时处理错误摘要与来源链接。控制台仅输出固定事件和必要的运行数据。

`SiriZhiLianStages` 独立于请求统计。每次脚本执行生成一个本机编号，按阶段写入时间、固定名称、字节数和 HTTP 状态码。模型响应无正文时，`declaredBytes` 只记录响应头中明确给出的 `Content-Length`。终态只表示脚本完成处理、失败或放行。`last.trace` 随最后一次结果保存，面板用它补全缺失的阶段。`last-answer` 仅在用户点击时读取最近保存的助手消息，普通状态查询不读取会话。`test/platform-runtime.test.mjs` 在模拟的模型请求尚未返回时拷贝持久化存储，用新面板读取，验证没有最终结果时仍能查到进度。

## 模块标识和本机存储

`src/constants.mjs` 中的 `MODULE_ID` 为 `SiriZhiLian`，用于配置文件、脚本、面板名称和本机存储。统计、设置、会话、图片及令牌分别使用 `SiriZhiLian`、`SiriZhiLianSettings`、`SiriZhiLianSessions`、`SiriZhiLianImage_*` 和 `SiriZhiLianPanelToken`。只有空白面板确认复制时，`copy-settings` 才会读取 `SiriLLMSettings`，校验后写入智联的设置。

面板使用 `/siri-zhilian/`、`X-SiriZhiLian-Token` 和独立的浏览器外观设置 `siri-zhilian-look`。图片路径使用 `/yabuli/image-generation/prod/final/siri-zhilian/`。iOS 发出的对话、账号和「反馈与申诉」请求仍与原版相同，两份模块应切换启用。

## 面板提交

`src/web-post.mjs` 与页面程序一同嵌入 HTML。浏览器为每次操作生成独立的 32 字节临时密钥，先向同源接口发送临时密钥和检查标识。只有响应中的确认值与本机页面预置值一致，才用 Web Crypto 和新的 12 字节随机 IV 加密令牌、操作名及提交数据。两次 POST 都禁止重定向、缓存、Cookie 和来源地址。

`src/web-seal.mjs` 通过 `@noble/ciphers` 解密 AES-256-GCM。代理工具按操作名暂存密钥，30 秒后失效，验证前即取出并清除。密文、操作名和访问令牌均通过验证后才调用业务接口。`test/panel-disconnect.test.mjs` 覆盖检查前后断连、浏览器无法加密、密文损坏、超时和重复提交。`bundle-options.mjs` 在构建时分别压缩网页程序和样式，打开面板时用 `fflate` 解压。

## 构建和发布

`npm run build` 生成四个主配置、截图版、4 MiB 对照模块和 `dist/` 下的五份脚本。所有公开配置默认使用 `package.json` 的 `scriptCommit` 指定的完整提交 ID。`.sgmodule` 地址末尾的版本号用于区分缓存。

1. 同步更新 `package.json` 和 `package-lock.json` 的版本号，运行 `npm run build -- --scripts-only`。将源码、测试和 `dist/` 提交到同一个提交。
2. 把上一步的完整提交 ID 填入 `scriptCommit`，执行 `npm run build` 和 `npm test`。确认 `dist/` 与上一步一致，把六份配置和 `package.json` 提交到下一次提交。
3. 一次推送这两个提交。发布后检查远程脚本内容和各工具的订阅地址。订阅文件仍从 `main` 更新，已安装配置中的脚本只从指定提交下载。

部署到自己的仓库时指定脚本前缀，末尾的 `/dist` 会用于定位 `/docs/icon.png`。

```bash
SCRIPT_BASE=https://raw.githubusercontent.com/你的用户名/仓库名/完整提交ID/dist npm run build
```

如需 Surge 本地安装，执行 `SCRIPT_BASE= npm run build`，将模块和五个脚本放到同一个配置目录。

## 绘图参数

内置 ChatGPT 用 `OpenAIFormat` 区分 Responses 和 Chat Completions。中转用 `RelayFormat`。工具名是 `generate_image`，对话模型提供画面描述和说明文字。绘图配置由 `src/config.mjs` 中的 `resolveImageConfig` 统一处理，面板测试与 Siri 都调用它。

来自 OpenAI 的标准 Base64 数据可直接分块保存，图片的格式和实际大小仍按解码后的字节判断。分块大小和数量在 `src/state.mjs` 定义，设置页从接口读取单张上限。Shadowrocket 模拟环境用 `$rocket` 识别平台，测试覆盖从 Responses 调用到图片读取的全过程。

固定 `ImageFormat=gif` 时，绘图请求始终带 `output_format`、`frame_count` 和 `frame_duration_ms`。默认模式下，GPT Image 2.6 Flare 和 Sunburst 的 `generate_image` 工具额外声明布尔参数 `animated`。只有工具返回 `true` 时才采用 GIF 参数。两种模式共用 `quality` 和 `size`，动图请求均省略 `output_compression`。

`src/bytes.mjs` 从 GIF 逻辑画布读取尺寸，按图像描述符统计帧数。`src/state.mjs` 在缓存索引中记录动图帧数，面板通过 `last-gif` 按需读取最新一张动图。`npm run dev` 的本地绘图服务和测试共用 [9 帧示例](penguin.gif)。Shadowrocket 测试逐字节比对原图与取图脚本的响应。

## 联网搜索

`src/web-search.mjs` 负责组合 Responses 工具、提取网页引用。`WebSearch` 在 `src/config.mjs` 中解析为 `off`、`auto` 或 `required`。搜索开启时，请求同时携带 `web_search` 和已配置的 `generate_image`，通过 `include` 请求 `web_search_call.action.sources`。自定义 JSON 中的同名工具只保留一份。

`tool_choice: "required"` 要求至少调用一种工具。绘图函数也能满足这个条件，因此 `src/llm.mjs` 还检查是否存在状态为 `completed` 的 `web_search_call`。强制模式未通过检查就返回错误。自动模式遇到服务商拒绝搜索时，由 `src/main.mjs` 在剩余时间内去掉搜索重试一次。

`url_citation` 按每段 `output_text` 的位置插入链接。面板将标注的来源显示为可点击的网页链接。请求记录只保存搜索状态和去重的来源标题、网址，不另外保存检索词。`test/web-search.test.mjs` 覆盖三种模式、来源和异常处理，`test/platform-runtime.test.mjs` 验证 Shadowrocket 先搜索再生成 GIF。
