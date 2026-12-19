# 砚台 Inkstone · 写进笔记的事，下次直接问

[English](../README.md) · **[下载 3.0 Beta 1 · Mac](https://github.com/raistlinsha-plus/inkstone/releases/tag/v3.0.0-beta.1)** · **[在线试用，不用密钥](https://raistlinsha-plus.github.io/inkstone/?lang=zh-CN#qa-demo)** · [三分钟上手](QUICKSTART.md) · [新版亮点](DELIVERY-v3.0.0-beta.1.md)

你有一份出游计划、一张路线图，还有几条反复改期的通知。到底几点集合？在砚台里选中这些笔记提问，点开引用核对原文，把最终安排拖进日历。写下的 Markdown 文件留在自己的 Mac 上。

[![砚台的本地笔记、脑图与像素同伴](assets/v3/zh.png)](https://raistlinsha-plus.github.io/inkstone/?lang=zh-CN)

**先试一件小事**　[比较两份通知](https://raistlinsha-plus.github.io/inkstone/?lang=zh-CN#qa-demo)，切换资料范围，找出集合时间为什么从 09:40 改成了 09:50。网页使用虚构样例和预设回答。桌面版可连接你自己的模型。

**安装前**　适用于 Apple Silicon、macOS 13 及以上。测试包采用临时签名，未经 Apple 公证，系统可能阻止启动。升级请先备份并验证资料。也可选择 [2.21 稳定版源码](https://github.com/raistlinsha-plus/inkstone/releases/tag/v2.21.0)。

## 从一句想法，到一份能执行的计划

| 在大纲和脑图之间切换 | 在白板上排路线、折叠分组 |
| --- | --- |
| ![周末计划脑图](assets/v3/demo-map.png) | ![路线白板](assets/v3/demo-board.png) |
| **重看原稿改了哪几处** | **外部编辑冲突时逐段取舍** |
| ![原稿核对](assets/v3/demo-review.png) | ![合并修改](assets/v3/demo-merge.png) |

**合上计划，还有两个小伙伴。** 书猫墨团和小龙阿霁陪你读书、收集纸签。你也可以让它们安静待着。

![原本的大像素墨团和同一画风的阿霁](assets/v3/companions.png)

## 砚台能做什么

**打开就能用。** 离线写作、搜索笔记、画图和管理任务都无需密钥。需要 AI 时再接入自己的模型。使用远程服务前请核对发送范围，服务商可能收到所选内容并计费。

| 功能 | 可以这样用 |
| --- | --- |
| [Markdown 编辑器](USER-MANUAL.zh-CN.md) | 在正文、源码和分栏间切换，整节移动，批量替换前先预览。笔记里可放表格、公式、代码和 Mermaid 图表。单篇 UTF-8 文本可编辑至 32 MiB。 |
| [AI 问答与写作](DELIVERY-v3.0.0-beta.1.md) | 直接聊天、写初稿、对比不同版本。下次接着聊时，自己选择带上哪些偏好和进度卡，也能开启临时聊天。 |
| [本地知识库](https://raistlinsha-plus.github.io/inkstone/?lang=zh-CN#qa-demo) | 问一篇文档、几份资料或整个空间，点引用回原文。用同一问题对比切片方案，把分散在多篇笔记里的日期、地点等属性整理成表，逐条核对。 |
| [思维导图](USER-MANUAL.zh-CN.md) | 从大纲看全篇结构，按 Tab 加子节点，按 Enter 加同级节点。直接改节点名称，切换青竹、彩色分支或墨线样式。 |
| [白板](DELIVERY-v2.6.0.md) | 把便签、图片和原文摘录放到画布上，连线、对齐或导出选区 PNG。可以只问白板文字，也可以把选区预览交给多模态模型。 |
| [任务、看板与甘特图](DELIVERY-v3.0.0-beta.1.md) | 随手记下独立待办，逐层拆成子任务。一件事能同时放进多张清单，在看板拖动状态，在甘特图上直接拖出日期范围。 |
| [日历与日程](DELIVERY-v2.6.1.md) | 周历、月历和日程清单随时切换。改计划、排时段、保留原截止日，回到甘特图就能看到调整后的日期。 |
| [像素桌宠](DELIVERY-v3.0.0-beta.1.md) | 和书猫墨团一起看书，逛逛小书房。累计七个有效日解锁小龙阿霁，随时可切换或静默。 |
| [图片与视频创作](DELIVERY-v2.11.0.md) | 为文章生成配图，对比候选版本，按项目整理作品。短视频生成属于实验功能，需要兼容的服务。 |

**还可以**　[用本机 OCR 找照片](USER-MANUAL.zh-CN.md) · [整理专题 Wiki](PRODUCT.md) · [追溯原文变化](https://raistlinsha-plus.github.io/inkstone/?lang=zh-CN#brief-demo) · [备份与恢复](USER-MANUAL.zh-CN.md)

## 从源码开始

在运行 macOS 13 或以上版本的 Apple Silicon Mac 上准备 Apple 命令行开发工具、Node **24.14.0**、npm **11.9.0** 和 Rust **1.99.1**，然后运行下面的命令。[工具版本](../toolchain.json)

```sh
git clone --branch v3.0.0-beta.1 https://github.com/raistlinsha-plus/inkstone.git
cd inkstone
npm ci --registry=https://registry.npmjs.org
npm run desktop
```

1. 新安装默认进入「AI 问答」。打开「文档 → 我的文档」，在空间首页选择「从资料到第一条回答 → 用示例体验」。即使还没配置模型，也可以用关键词搜索笔记并打开原段落。
2. 使用 AI 时，在「模型与设置」添加兼容的问答服务。导入一份活动计划和一份复盘，提问“实际与计划差在哪里？”，点开引用核对。界面可切换简体中文或英文，回答语言可另行设置。
3. 运行 `npm run bundle` 可在本机构建独立应用，构建采用临时签名。已有日常安装时，先备份并校验资料，再进行替换。[安装、备份与回退](LOCAL-INSTALLATION.md)

## 哪些资料留在本机

编辑、任务、关键词检索和同伴故事均可离线使用。文档、索引、Wiki 和会话保存在这台 Mac。调用问答、Wiki 整理、向量和重排时，配置的服务会收到相应任务所需的问题或资料。启用 Brave Search 后可向 Brave 发送公开查询。使用参考图编辑时，服务可能收到整张图片。发送前请确认本轮资料范围与接收服务。费用取决于所用的服务账号。

服务密钥存放在仅本机账号可读写的配置文件中，便携备份会排除密钥。旧安装可在设置中按服务从钥匙串导入。若需在终端或其他 AI 工具中检索，可单独授权其只读访问指定空间。[安全策略](../SECURITY.md) · [外部工具接入](EXTERNAL-TOOLS.zh-CN.md)

## 手册、版本与反馈

| | 简体中文 | English |
| --- | --- | --- |
| 入门 | [快速开始](QUICKSTART.md) | [Quickstart](QUICKSTART.en.md) |
| 日常操作 | [操作手册](USER-MANUAL.zh-CN.md) | [User manual](USER-MANUAL.en.md) |
| 产品功能 | [产品介绍](PRODUCT.md) | [Product tour](PRODUCT.en.md) |
| 版本变化与评测 | [交付与验证](DELIVERY-v3.0.0-beta.1.md) | [Release notes](DELIVERY-v3.0.0-beta.1.en.md) |
| 后续计划 | [路线图](ROADMAP.zh-CN.md) | [Roadmap](ROADMAP.md) |

[架构与代码索引](ARCHITECTURE-4A.md) · [问答技术详解](QA-PIPELINE.zh-CN.md) · [技术栈](TECH-STACK.md) · [已知限制](KNOWN-LIMITATIONS.md) · [分享试用感受](https://github.com/raistlinsha-plus/inkstone/discussions) · [反馈问题](https://github.com/raistlinsha-plus/inkstone/issues) · [参与贡献](../CONTRIBUTING.md)

## 许可

Inkstone 源码采用 **Apache-2.0**，依赖组件保留各自的许可。[许可证](../LICENSE) · [第三方清单](../THIRD_PARTY_NOTICES.md) · [角色素材说明](../src/companion/assets/README.md)
