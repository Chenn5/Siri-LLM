<p align="center">
  <img src="docs/icon.png" width="128" alt="Siri 大模型">
</p>

<h1 align="center">Siri-LLM</h1>

在 iPhone 上用自己的 API 为 Siri 提供问答和绘图。写作工具、视觉智能和千问设置页里的账号名都能单独开关。脚本在设备本地运行，模型请求发给你选择的服务商。

## 小火箭安装

在 Shadowrocket 中先停用旧的 Siri 大模型模块，添加下面的订阅地址，确认 HTTPS 解密已经开启且证书已受信任。

```text
https://raw.githubusercontent.com/Chenn5/Siri-LLM/main/Siri.LLM.sgmodule
```

进入 **iOS 设置 → 千问 → 反馈与申诉**，打开面板。已有的面板设置保存在同一代理工具的本地存储中。升级后可在「设置 → 关于」确认版本。只在本机填写 API 密钥，公开仓库和订阅地址中都不要放密钥。

## 使用 OpenAI 绘图

进入「模型」页，按下面的例子设置。已有的自定义 OpenAI Responses 服务商可以继续用。

| 位置 | 选项 | 示例 |
| --- | --- | --- |
| 对话模型 | 服务商 / 对话接口 | ChatGPT / Responses |
| 对话模型 | 模型 | `gpt-6.3-astra` |
| 绘图 | 服务商 / 模型 | ChatGPT / `gpt-image-2.6-flare` |
| 绘图 | 输出格式 | JPEG、PNG 或 WebP |
| 绘图 | 生成质量 | 自动、低、中或高 |
| 绘图 | 尺寸（宽×高） | `auto`、`1536x1024` 或 `1024x1536` |
| 绘图 | 压缩参数 | JPEG 或 WebP 可填 0 到 100，留空采用服务商默认值 |

点「保存」，对 Siri 说「问千问，画一只站在冰面上的小企鹅」。生成图片耗时较长时，可在「设置」把「最多等待」调到 110 秒。绘图可能产生 API 费用。

- 「画一张试试」直接请求绘图服务，显示实际返回的格式、像素和大小，最多等待 55 秒。
- Siri 先问对话模型，再根据工具调用请求图片。到「概览 → 最近请求」看结果。「绘图」表示进入绘图流程，「仅文字」会说明对话服务拒绝工具调用的原因。
- 内置 ChatGPT 默认通过 Responses 对话。绘图仍走 `/v1/images/generations`，使用中转时请确认它支持这两个接口。

## 其他客户端

[Surge 模块](https://raw.githubusercontent.com/Chenn5/Siri-LLM/main/Siri.LLM.sgmodule) · [Loon 插件](https://raw.githubusercontent.com/Chenn5/Siri-LLM/main/Siri.LLM.lpx) · [Quantumult X 重写](https://raw.githubusercontent.com/Chenn5/Siri-LLM/main/Siri.LLM.quanx.conf) · [Stash 覆写](https://raw.githubusercontent.com/Chenn5/Siri-LLM/main/Siri.LLM.stoverride)

[使用说明](docs/USAGE.md) · [开发与构建](docs/DEVELOPMENT.md)

## 已知限制

- 本地只接收 PNG、JPEG 和 WebP，单张最多 18,000,000 字节。图片较大时还受设备内存和代理工具存储能力影响。
- 绘图模型决定可用尺寸和质量。Grok 与 Google 原生绘图使用各自的参数。
- 需要 iOS 已能把 Siri 请求交给千问。完全关闭接管的功能会继续使用千问，未识别的请求也可能放行。
- 版本 1.7.0 的 Shadowrocket 脚本经过本地模拟测试。18 MB 图片在 iPhone 上的实际表现待验证。

## 来源与许可

Chenn5 独立维护，基于 baby（Yu9191）的 [Siri 大模型 1.6.2](https://github.com/githubdulong/Script/tree/0269e9de4ee4ccc120a6fe1585b68e760e9c0c45/BabyBackup/siri-llm)。感谢 [@Rabbit-Spec](https://github.com/Rabbit-Spec) 对续聊、Gemini 原生绘图、断流重试和设置面板的贡献，以及 [@macdaox](https://github.com/macdaox) 对 Quantumult X 导入的修复。

[MIT License](LICENSE) · 第三方依赖 `@nsnanocat/util` 的授权见 [NOTICE](NOTICE) 和 [Apache-2.0](licenses/NSNanoCat-util.txt)。
