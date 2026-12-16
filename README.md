<p align="center">
  <img src="docs/icon.png" width="128" alt="Siri 智联">
</p>

<h1 align="center">Siri 智联</h1>

在 iPhone 上用自己的 API 为 Siri 提供问答和绘图。写作工具、视觉智能和千问设置页里的账号名都能单独开关。脚本在设备本地运行，模型请求发给你选择的服务商。

## 小火箭安装

从 2.0 开始，「Siri 智联」和原版「Siri 大模型」可以同时安装，各自保存模型、密钥、会话和图片。两者都会接管 Siri 请求和「反馈与申诉」入口，**每次只启用一个**。

1. 在 Shadowrocket 的「配置 → 模块」里停用原版或智联 1.x。先保留旧模块，方便复制设置。
2. 点「+」添加下方地址并启用「Siri 智联」。从 1.x 升级也要添加新地址，旧订阅无法更新到 2.0。确认 HTTPS 解密已开启且证书已受信任。

```text
https://raw.githubusercontent.com/Chenn5/Siri-LLM/main/SiriZhiLian.sgmodule
```

3. 进入 **iOS 设置 → 千问 → 反馈与申诉**，在面板的「设置 → 关于」确认版本。首次使用可直接在「模型」页配置服务商。

**升级到 2.6.0** 时，请关闭旧面板，更新正在使用的模块和脚本，重连小火箭，再从「反馈与申诉」打开新面板。已有设置可以沿用。

### 隐私保护

在「iOS 设置 → 千问 → 反馈与申诉 → 设置」管理两项默认开启的开关。

| 开关 | 用途 |
|---|---|
| 禁止异常回退 | 已接管的请求无法解析或脚本执行异常时，在手机上返回错误。在「概览 → 阶段日志」可见「已阻止异常回退」 |
| 云端图片存储 | 截图版通过 Responses 保存图片会话，支持跨会话追问。关闭后仍会上传图片识别，请求服务商不保存本轮响应 |

在「设置 → 云端图片记录 → 查看记录」查看时间、模型和已记录的响应数。可删除一个会话，也可清空当前服务商的已知记录。每次都需确认。关闭存储或清除统计会保留删除入口。[管理与删除说明](docs/USAGE.md#云端图片记录)

模块日志不再输出请求正文或上游报错原文。「最近请求」中的来源链接去掉网址参数，Siri 回答中的链接保持完整。

### 密钥和脚本更新

面板提交前先确认本机脚本仍在接管，再把密钥、提示词和其他设置加密提交。断开时请先重连，重新打开面板核对保存结果。测试和试画不会自动重试。

所有发布配置都将远程脚本固定到完整的 GitHub 提交 ID。只更新脚本会下载同一份代码。要升级，请先更新模块，再更新脚本。`main` 下的订阅地址会随发布更新。若要固定整个版本，使用对应发布提交下的模块地址。[面板安全说明](docs/USAGE.md#面板安全)

**沿用旧配置**时，请在新版面板首次保存前点「设置 → 维护 → 复制旧版设置」。确认后会在本机复制旧面板保存的设置，包括 API 密钥。原数据保留，两边之后的修改互不影响。只填在旧模块参数里的值需手动填写。请勿把密钥放入仓库或订阅地址。

如果智联 1.x 曾覆盖原版，复制完设置后可重新添加[原版订阅](https://raw.githubusercontent.com/githubdulong/Script/master/BabyBackup/siri-llm/Siri.LLM.sgmodule)。切换时先停用当前模块，再启用另一份，重新打开「反馈与申诉」。

## 让 Siri 看图

在「模型」页选择支持识图的对话模型。智联 2.1 起，Siri 对话和视觉智能每次请求可发送合计 **18 MB** 的图片，按原文件字节数计算。已安装 2.x 的用户请在小火箭更新「Siri 智联」模块和脚本，订阅地址和设置不变。

### 截图版与云端图片追问

在小火箭中停用其他 Siri 模块，单独添加 [Siri 智联 · 截图版](https://raw.githubusercontent.com/Chenn5/Siri-LLM/main/SiriZhiLian-Screen.sgmodule)。它与智联 2.x 共用面板设置。选择发送当前屏幕前，先确认画面可以发给已配置的模型服务商。

**截图版 2.4.0 起支持重新唤起 Siri 后继续问图。** 更新截图版模块和脚本，重新连接，在「模型 → 对话模型」选择支持识图和存储的 Responses 接口。首次使用跨会话追问前先发一次图片。

1. 分享当前屏幕，问「只读第一行的数字」。在「概览 → 阶段日志」确认有「已保存云端追问标识」。
2. 退出 Siri，换到其他画面。再次唤起 Siri，说「问千问，刚才那张图片第三行的数字是多少？」无需再分享屏幕。成功时日志会显示「已接回上次图片会话」。
3. 在这次对话里可以直接问「第二行呢？」。再次退出后，用「刚才那张图」或「上次的截图」开头即可接回。

普通新问题不会带上旧图。跨会话只接回最近一张图所在的对话，一小时没有成功追问就失效。服务商保存图片和对话，历史输入可能计费。每次新增图片合计最多 18 MB，绘图输出每张最多 18 MB。

在「概览 → 阶段日志」展开新记录。「读取请求字节」表示已按字节读到整份请求，「收到图片」显示原图合计大小。「收到模型响应字节」显示模型返回的字节数和 HTTP 状态码。若连「解析请求」都没有，说明没有可用的脚本进度，无法从面板判断断开原因。[截图版说明](docs/USAGE.md#截图版)

## 排查 Siri 调用时断开

更新模块和脚本后，重新打开「反馈与申诉」。在「设置 → 关于」确认面板版本，新请求下方的「脚本 2.6.0」表示实际处理该次对话的版本。

- Siri 没显示回答时，在「概览 → 最近请求」点「回看最近保存的回答」。按显示的时间确认是哪次回答。仅查看本机一小时内保存的最后一条，不会再次调用模型。
- 小火箭断开后，重连并在「最近请求」下方的「阶段日志」点「刷新」。展开对应时间的记录，查看中断前保存到了哪一步。「回复已打包」表示脚本已准备好响应，无法确认 Siri 是否显示。[查看阶段说明](docs/USAGE.md#阶段日志)。
- 需要对比时，先停用主版，仅启用下列一版。它们共用 2.x 的面板设置，修改或重置设置会影响其他版本。两版的请求体上限都是 4 MiB，无法发送 18 MB 原图，绘图输出仍为每张 18 MB。

| 可选订阅 | 适用情况 |
| --- | --- |
| [4 MiB 对照版](https://raw.githubusercontent.com/Chenn5/Siri-LLM/main/SiriZhiLian-4MiB.sgmodule) | 与主版共用脚本和本机数据，沿用 2.0 的请求体上限 |
| [1.9.1 独立版](https://raw.githubusercontent.com/Chenn5/Siri-LLM/classic-1.9.1/SiriZhiLian19.sgmodule) | 使用 1.9.1 的请求处理，单独保存会话、请求记录和图片，缺少阶段日志和回答回看 |

## 让 Siri 联网搜索

进入「模型 → 对话模型」，选择 ChatGPT 的 Responses 接口，或使用支持 Responses 的中转和自定义服务商。将「联网搜索」设为「自动」并保存。使用 `gpt-6.3-astra` 时可以直接问「问千问，联网查一下今天上海的天气，附上来源」。

| 模式 | Siri 的行为 |
| --- | --- |
| 关闭（默认） | 不向模型提供搜索工具 |
| 自动 | 模型按需搜索，普通聊天和绘图可以直接完成 |
| 强制搜索 | 每次 Siri 对话都要求先搜索。没有搜索完成记录时提示失败 |

在「概览 → 最近请求」查看搜索状态，展开「网页来源」打开原文。想先试用设置，可以在「模型 → 测试连接」输入问题并发送。留空只测试连接。

搜索和绘图可以同时启用。使用自定义 Responses 时无需另外填写工具 JSON。详见[联网搜索说明](docs/USAGE.md#联网搜索)。

## 使用 OpenAI 绘图

进入「模型」页，按下面的例子设置。已有的自定义 OpenAI Responses 服务商可以继续用。

| 位置 | 选项 | 示例 |
| --- | --- | --- |
| 对话模型 | 服务商 / 对话接口 | ChatGPT / Responses |
| 对话模型 | 模型 | `gpt-6.3-astra` |
| 绘图 | 服务商 / 模型 | ChatGPT / `gpt-image-2.6-flare` |
| 绘图 | 输出格式 | 默认、JPEG、PNG、WebP 或 GIF 动图 |
| 绘图 | 生成质量 | 自动、低、中或高 |
| 绘图 | 尺寸（宽×高） | `auto`、`1536x1024` 或 `1024x1536` |
| 绘图 | 压缩参数 | JPEG 或 WebP 可填 0 到 100，留空采用服务商默认值 |

点「保存」，对 Siri 说「问千问，画一只站在冰面上的小企鹅」。生成图片耗时较长时，可在「设置」把「最多等待」调到 110 秒。绘图可能产生 API 费用。

- 「画一张试试」直接请求绘图服务，显示实际返回的格式、像素和大小，最多等待 55 秒。
- Siri 先问对话模型，再根据工具调用请求图片。到「概览 → 最近请求」看结果。「绘图」表示进入绘图流程，「仅文字」会说明对话服务拒绝工具调用的原因。
- 内置 ChatGPT 默认通过 Responses 对话。绘图仍走 `/v1/images/generations`，使用中转时请确认它支持这两个接口。

### 让 Siri 生成 GIF 动图

使用 `gpt-image-2.6-flare` 或 `gpt-image-2.6-sunburst` 时，保留「输出格式 → 默认」，对 Siri 说「问千问，画一张小企鹅挥手的 GIF 动图，挥完回到原来的姿势，循环播放」。对话模型识别到动图请求才会切换格式，普通绘图仍用静态图。

想让每次绘图都生成动图，进入「模型 → 绘图 → 输出格式」，选择「GIF 动图」并保存。建议尺寸用 `auto`。默认 9 帧，每帧 200 毫秒，一轮 1.8 秒。可以调到 2–16 帧、每帧 20–2000 毫秒。

![挥手的小企鹅，9 帧循环样图](docs/penguin.gif)

如果 Siri 只显示首帧，重新打开面板，点「模型 → 绘图 → 查看最近的 Siri 动图」，长按原图保存。回看直接读取本机缓存，不会产生新的绘图费用。

## 其他客户端

[Surge 模块](https://raw.githubusercontent.com/Chenn5/Siri-LLM/main/SiriZhiLian.sgmodule) · [Loon 插件](https://raw.githubusercontent.com/Chenn5/Siri-LLM/main/SiriZhiLian.lpx) · [Quantumult X 重写](https://raw.githubusercontent.com/Chenn5/Siri-LLM/main/SiriZhiLian.quanx.conf) · [Stash 覆写](https://raw.githubusercontent.com/Chenn5/Siri-LLM/main/SiriZhiLian.stoverride)

[使用说明](docs/USAGE.md) · [开发与构建](docs/DEVELOPMENT.md)

## 已知限制

- 模型和中转需支持 [Responses 联网搜索](https://developers.openai.com/api/docs/guides/tools-web-search)。搜索可能单独计费。Siri 卡片中的链接样式由 iOS 决定，面板提供可点开的来源。
- 启用云端图片存储后，服务商会保存截图版的图片及同一会话的上下文。[OpenAI 默认保留响应至少 30 天](https://developers.openai.com/api/docs/guides/your-data)，[追问时历史输入参与计费](https://developers.openai.com/api/docs/guides/conversation-state)。本机关联在一小时无新回答后失效。希望只用本地追问缓存时，请使用主版。
- 输入图片按原格式转发，支持的格式取决于模型和中转。主版大图可能超出[追问缓存](docs/USAGE.md#追问)，需要看原图时请重新发送。
- 绘图输出支持 PNG、JPEG、WebP 和 GIF。每个文件最多 18,000,000 字节，动图按整个文件计算。
- OpenAI 账号需具备所选模型的 [GIF 预览权限](https://developers.openai.com/api/reference/resources/images/methods/generate)，中转需支持 [GIF 参数](https://developers.openai.com/api/docs/guides/image-generation?model=gpt-image-2.6#generate-animated-gif-output)。
- 绘图模型决定可用尺寸和质量。Grok 与 Google 原生绘图使用各自的参数。
- 需要 iOS 已能把 Siri 请求交给千问。手动关闭接管的功能会继续使用千问。代理断开、规则未命中或脚本未运行时，模块无法拦截请求。
- Shadowrocket 的本地模拟测试覆盖联网搜索、先搜索再画 GIF、18 MB 图片输入和绘图结果存取。真机上的大图处理能力受设备内存、代理工具和服务商限制，动图播放效果取决于 iOS。

## 来源与许可

Chenn5 独立维护，基于 baby（Yu9191）的 [Siri 大模型 1.6.2](https://github.com/githubdulong/Script/tree/0269e9de4ee4ccc120a6fe1585b68e760e9c0c45/BabyBackup/siri-llm)。感谢 [@Rabbit-Spec](https://github.com/Rabbit-Spec) 对续聊、Gemini 原生绘图、断流重试和设置面板的贡献，以及 [@macdaox](https://github.com/macdaox) 对 Quantumult X 导入的修复。

[MIT License](LICENSE) · 第三方依赖 `@nsnanocat/util` 的授权见 [NOTICE](NOTICE) 和 [Apache-2.0](licenses/NSNanoCat-util.txt)。
