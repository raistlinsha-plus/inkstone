# <img src="../src-tauri/icons/icon.png" width="44" alt="" align="absmiddle"> 砚台 Inkstone

**Mac 上的开源 Markdown 笔记应用，内置 AI 问答、任务和日历。笔记保存在本机。**

**[下载 Mac 版 4.0.0](https://github.com/raistlinsha-plus/inkstone/releases/tag/v4.0.0)** · [免安装试问](https://raistlinsha-plus.github.io/inkstone/zh.html#photo) · [看应用截图](https://raistlinsha-plus.github.io/inkstone/zh.html#screens) · [English](../README.md)

Apple Silicon · macOS 13+ · [构建 10341](DELIVERY-v4.0.0.md) · 临时签名，未经 Apple 公证。[安装说明](QUICKSTART.md#安装-400-正式版-mac-应用)

- **写笔记，画脑图。** 插入表格和公式，把照片摆上白板，也能用 AI 改图。
- **AI 问答。** 聊想法、改稿，或选几篇笔记一起问。点开引用就能读原文。
- **整理和搜索。** 在本机搜关键词。向量检索、属性提取、知识图谱和 Wiki 按需启用。
- **任务和日历。** 把笔记里的「给相机充电」排到周五晚上，充完打个勾。
- **还有桌宠。** 写累了，摸摸小黑猫墨团。

[![在砚台里写《周末去海边拍日落》，同一页有装备清单、拍摄时间表和插入菜单](assets/v3/demo-editor.png)](https://raistlinsha-plus.github.io/inkstone/zh.html#screens)

## 「周六到底是三点，还是三点半？」

朋友改了集合时间。选中原来的行程和新通知，问一句就知道了。

> 三点半，在车站大厅的钟下等。傍晚六点十分，照旧去灯塔拍日落。

[用这两篇笔记试一下 →](https://raistlinsha-plus.github.io/inkstone/zh.html#photo)　网页使用虚构笔记和预设回答，无需密钥。

[![问答把两份安排并排列出，并在右侧显示改时间和地点的原文](assets/v3/demo-qa.png)](https://raistlinsha-plus.github.io/inkstone/zh.html#photo)

## 笔记攒多了，怎么找？

还记得「灯塔」这个词？直接用本地关键词搜索（BM25）。只记得「有一次去海边拍照」？可以加上向量检索，按意思找。

写了几年读书笔记，想看看自己读过哪些作家的书？用[属性表](USER-MANUAL.zh-CN.md#提取与核对属性)提取书名和作者。核对后，在[知识图谱](USER-MANUAL.zh-CN.md#知识图谱)里把作家和作品连起来。还可以让 AI 把几篇读后感整理成带出处的[专题 Wiki](USER-MANUAL.zh-CN.md#维护知识专题)。

## 开始使用

- **先写一篇。** 第一次打开会进入「AI 问答」。点「文档 → 我的文档」就能新建笔记。离线也能写作、搜关键词、管理任务和日历。
- **需要 AI 时。** 在「模型与设置」连接服务。问答、向量检索、Wiki 起草和 AI 改图会按需使用相应模型。远程服务可能收到相关文字或图片并计费。[查看发送范围](USER-MANUAL.zh-CN.md#服务与隐私)

[使用手册](USER-MANUAL.zh-CN.md#首次使用) · [功能一览](PRODUCT.md#主要工作区) · [开发历程](HISTORY.zh-CN.md) · [更新记录](../CHANGELOG.md) · [反馈](https://github.com/raistlinsha-plus/inkstone/issues)

[看一段短片](https://raistlinsha-plus.github.io/inkstone/downloads/inkstone-zh-CN.mp4) · [分享素材包](https://raistlinsha-plus.github.io/inkstone/downloads/inkstone-press.zip)

<details>
<summary>从源码运行 · 开发与验证</summary>

在运行 macOS 13 或以上版本的 Apple Silicon Mac 上准备 Apple 命令行开发工具、Node **24.14.0**、npm **11.9.0** 和 Rust **1.99.1**，然后运行下面的命令。[工具版本](../toolchain.json)

```sh
git clone --branch v4.0.0 https://github.com/raistlinsha-plus/inkstone.git
cd inkstone
npm ci --registry=https://registry.npmjs.org
npm run desktop
```

[架构](PUBLIC-ARCHITECTURE.md) · [问答与检索](QA-PIPELINE.zh-CN.md) · [已知限制](KNOWN-LIMITATIONS.md) · [参与贡献](../CONTRIBUTING.md)

</details>

[Apache 2.0](../LICENSE) · [第三方声明](../THIRD_PARTY_NOTICES.md) · [素材说明](../src/companion/assets/README.md)
