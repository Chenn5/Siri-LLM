<p align="center">
  <img src="docs/icon.png" width="128" alt="Siri 智联 · 1.9.1">
</p>

<h1 align="center">Siri 智联 · 1.9.1</h1>

在 iPhone 上用自己的 API 为 Siri 提供问答和绘图。写作工具、视觉智能和千问设置页里的账号名都能单独开关。脚本在设备本地运行，模型请求发给你选择的服务商。

## 小火箭安装

这是以 [1.9.1](https://github.com/Chenn5/Siri-LLM/tree/84deafe6de088525611af132d112b2d3a6946f82) 为基础的独立版，保留该版的请求处理和 4 MiB 请求体上限。五份脚本均从本分支加载。

1. 在「配置 → 模块」停用智联主版、4 MiB 对照版及原版「Siri 大模型」。保留已安装的模块，切换时只启用一个。
2. 点「+」添加下方地址，启用「Siri 智联 · 1.9.1」。

```text
https://raw.githubusercontent.com/Chenn5/Siri-LLM/classic-1.9.1/SiriZhiLian19.sgmodule
```

3. 重新连接，在 **iOS 设置 → 千问 → 反馈与申诉 → 设置 → 关于** 确认版本为 1.9.1。先用一句简短的语音或文字提问。

本版与智联 2.x 共用面板设置，修改或重置设置会同时影响两版。只写在模块参数里的值需要单独填写。会话、请求记录、图片缓存和面板令牌相互独立。切回 [主版](https://github.com/Chenn5/Siri-LLM/tree/main) 时先停用本版。

4 MiB 包含文字、JSON 和图片的 Base64 数据，无法发送 18 MB 原图。绘图输出仍为单张 18 MB。本版可在「概览 → 最近请求」查看已结束的请求，阶段日志仅在 2.2 起提供。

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

[Surge 模块](https://raw.githubusercontent.com/Chenn5/Siri-LLM/classic-1.9.1/SiriZhiLian19.sgmodule) · [Loon 插件](https://raw.githubusercontent.com/Chenn5/Siri-LLM/classic-1.9.1/SiriZhiLian19.lpx) · [Quantumult X 重写](https://raw.githubusercontent.com/Chenn5/Siri-LLM/classic-1.9.1/SiriZhiLian19.quanx.conf) · [Stash 覆写](https://raw.githubusercontent.com/Chenn5/Siri-LLM/classic-1.9.1/SiriZhiLian19.stoverride)

[使用说明](docs/USAGE.md) · [开发与构建](docs/DEVELOPMENT.md)

## 已知限制

- 模型和中转需支持 [Responses 联网搜索](https://developers.openai.com/api/docs/guides/tools-web-search)。搜索可能单独计费。Siri 卡片中的链接样式由 iOS 决定，面板提供可点开的来源。
- 绘图输出支持 PNG、JPEG、WebP 和 GIF。每个文件最多 18,000,000 字节，动图按整个文件计算。大图还受设备内存和代理工具存储能力影响。
- OpenAI 账号需具备所选模型的 [GIF 预览权限](https://developers.openai.com/api/reference/resources/images/methods/generate)，中转需支持 [GIF 参数](https://developers.openai.com/api/docs/guides/image-generation?model=gpt-image-2.6#generate-animated-gif-output)。
- 绘图模型决定可用尺寸和质量。Grok 与 Google 原生绘图使用各自的参数。
- 需要 iOS 已能把 Siri 请求交给千问。完全关闭接管的功能会继续使用千问，未识别的请求也可能放行。
- Shadowrocket 的本地模拟测试覆盖联网搜索、先搜索再画 GIF 和 18 MB 图片的存取。Siri 卡片能否播放动图、设备能否处理接近上限的大图，仍需在 iPhone 上确认。

## 来源与许可

Chenn5 独立维护，基于 baby（Yu9191）的 [Siri 大模型 1.6.2](https://github.com/githubdulong/Script/tree/0269e9de4ee4ccc120a6fe1585b68e760e9c0c45/BabyBackup/siri-llm)。感谢 [@Rabbit-Spec](https://github.com/Rabbit-Spec) 对续聊、Gemini 原生绘图、断流重试和设置面板的贡献，以及 [@macdaox](https://github.com/macdaox) 对 Quantumult X 导入的修复。

[MIT License](LICENSE) · 第三方依赖 `@nsnanocat/util` 的授权见 [NOTICE](NOTICE) 和 [Apache-2.0](licenses/NSNanoCat-util.txt)。
