# 砚台 Inkstone · 写进笔记的事，下次直接问

[English](../README.md) · **[下载 3.5.0 正式版 · Mac](https://github.com/raistlinsha-plus/inkstone/releases/tag/v3.5.0)** · [免安装体验](https://raistlinsha-plus.github.io/inkstone/?lang=zh-CN#knowledge) · [快速开始](QUICKSTART.md) · [更新说明](DELIVERY-v3.5.0.md)

**3.5.0 正式版 · Mac 构建 10317**　适用于 Apple Silicon Mac，macOS 13 及以上。安装包采用临时签名，未经 Apple 公证，系统可能阻止打开。[升级前请备份](LOCAL-INSTALLATION.md)。

砚台是一款本地 Markdown 笔记应用。把多篇计划里的预算、负责人排成表，沿着知识图谱跨篇提问，再点开每条引用核对原文。

## 北岸阅读计划的负责人任职于哪里？

在图谱尚为空的空间里，打开「管理此空间 → 知识图谱 → 提取资料」，点「负责人在哪工作？」。《项目计划》写着负责人许青，《成员资料》写着许青任职于白鹭社。用内置笔记即可离线试问，无需配置模型。

| 提取属性 | 问图谱 |
| --- | --- |
| [![核对预算原句](assets/v331/properties-zh.png)](KNOWLEDGE.md) | [![跨两篇笔记核对负责人和任职单位](assets/v331/graph-zh.png)](KNOWLEDGE.md) |
| 核对原句里的 1200 元，锁定后可把多篇笔记中符合条件的值批量映射到图谱，确认后再保存。 | 换用自己的资料时，请先核实两处许青的身份。遇到同名，可以按出处为本次提问选人，两个档案仍各自保留。 |

## 预算改了，哪些答案还可信？

把[两篇笔记练习](KNOWLEDGE.md)中的 **1200 元** 改成 **1500 元**。旧预算会退出图谱答案。点「核对更新 → 预览变化」，核对新原句后保存图谱。属性表里锁定的值仍需单独核对。[在网页里试改一行](https://raistlinsha-plus.github.io/inkstone/?lang=zh-CN#knowledge)。

[![来源更新预览，指出需要核对第 3 行的预算](assets/v350/changes-zh.png)](DELIVERY-v3.5.0.md)

[下载练习笔记](https://raistlinsha-plus.github.io/inkstone/downloads/inkstone-3.5.0-knowledge.zip) · [中断后继续提取](DELIVERY-v3.4.0.md) · [问答如何选取证据](QA-PIPELINE.zh-CN.md)

截图均用虚构笔记。「用于空间问答」默认关闭。模型辅助提取与普通问答可能将所选内容发送给配置的服务。

## 一篇 Markdown，写清整趟行程

用**表格**列机位，勾选**任务清单**核对装备，再插入**图表、公式、图片、代码块或 Mermaid 流程图**。在正文、源码和分栏视图之间切换，拖动大纲就能移动整节内容。单篇 UTF-8 文本可编辑至 **32 MiB**。

![砚台 Markdown 编辑器，展示海边拍摄笔记、格式工具栏和多种内容组件](assets/v3/demo-editor.png)

## 两份通知，到底按哪份走？

选中原计划和改期通知，问一句「集合时间改了吗？日落拍摄呢？」从回答里的引用跳回原文，确认哪些安排要改，哪些照旧。也可以只问一篇，或选整个文档空间。

![AI 问答根据两份资料核对集合安排，并给出可追溯的来源](assets/v3/demo-qa.png)

[换一组资料，亲自核对一次 →](https://raistlinsha-plus.github.io/inkstone/?lang=zh-CN#qa-demo) 网页演示使用虚构笔记和预设回答，无需密钥。桌面版可接入自己的模型。

## 把大纲变成脑图，在白板上排路线

| 从标题展开分支 | 用便签和连线安排拍摄路线 |
| --- | --- |
| ![周末计划脑图](assets/v3/demo-map.png) | ![路线白板](assets/v3/demo-board.png) |

<details>
<summary>原稿更新后，怎样核对脑图、合并外部编辑？</summary>

| 逐条核对标题变化 | 对照底稿选择要保留的修改 |
| --- | --- |
| ![核对大纲](assets/v3/demo-review.png) | ![合并修改](assets/v3/demo-merge.png) |

</details>

## 小书房里的两位同伴

| 墨团 · 在窗边玩纸团 | 阿霁 · 在灯下读书 |
| --- | --- |
| ![日光下的墨团，窗台放着一尾纸鱼](assets/v3/study-motuan.png) | ![傍晚的阿霁，点亮一盏小灯](assets/v3/study-aji.png) |

累计七个有效日即可解锁阿霁。给喜欢的角色留张纸签，慢慢读完各自的故事。需要专注时可以关闭提示或隐藏桌宠。

## 砚台能做什么

**打开就能用。** 离线写作、搜索笔记、画图和管理任务都无需密钥。需要 AI 时再接入自己的模型。使用远程服务前请核对发送范围，服务商可能收到所选内容并计费。

| 功能 | 可以这样用 |
| --- | --- |
| [Markdown 编辑器](USER-MANUAL.zh-CN.md) | 在正文、源码和分栏间切换，整节移动，批量替换前先预览。笔记里可放表格、公式、代码和 Mermaid 图表。单篇 UTF-8 文本可编辑至 32 MiB。 |
| [AI 问答与写作](DELIVERY-v3.0.0.md) | 直接聊天、写初稿、对比不同版本。下次接着聊时，自己选择带上哪些偏好和进度卡，也能开启临时聊天。 |
| [本地知识库](https://raistlinsha-plus.github.io/inkstone/?lang=zh-CN#qa-demo) | 问一篇文档、几份资料或整个空间，点引用回原文。用同一问题对比切片方案，把分散在多篇笔记里的日期、地点等属性整理成表，逐条核对。 |
| [思维导图](USER-MANUAL.zh-CN.md) | 从大纲看全篇结构，按 Tab 加子节点，按 Enter 加同级节点。直接改节点名称，切换青竹、彩色分支或墨线样式。 |
| [白板](DELIVERY-v2.6.0.md) | 把便签、图片和原文摘录放到画布上，连线、对齐或导出选区 PNG。可以只问白板文字，也可以把选区预览交给多模态模型。 |
| [任务、看板与甘特图](DELIVERY-v3.0.0.md) | 随手记下独立待办，逐层拆成子任务。一件事能同时放进多张清单，在看板拖动状态，在甘特图上直接拖出日期范围。 |
| [日历与日程](DELIVERY-v2.6.1.md) | 周历、月历和日程清单随时切换。改计划、排时段、保留原截止日，回到甘特图就能看到调整后的日期。 |
| [像素桌宠](DELIVERY-v3.0.0.md) | 和书猫墨团一起看书，逛逛小书房。累计七个有效日解锁小龙阿霁，随时可切换或静默。 |
| [图片与视频创作](DELIVERY-v2.11.0.md) | 为文章生成配图，对比候选版本，按项目整理作品。短视频生成属于实验功能，需要兼容的服务。 |

**还可以**　[用本机 OCR 找照片](USER-MANUAL.zh-CN.md) · [整理专题 Wiki](PRODUCT.md) · [追溯原文变化](https://raistlinsha-plus.github.io/inkstone/?lang=zh-CN#brief-demo) · [备份与恢复](USER-MANUAL.zh-CN.md)

## 从 3.5.0 公开源码开始

在运行 macOS 13 或以上版本的 Apple Silicon Mac 上准备 Apple 命令行开发工具、Node **24.14.0**、npm **11.9.0** 和 Rust **1.99.1**，然后运行下面的命令。[工具版本](../toolchain.json)

```sh
git clone --branch v3.5.0 https://github.com/raistlinsha-plus/inkstone.git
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
| 把笔记串起来 | [属性提取与知识图谱](KNOWLEDGE.md) | [Properties and graph](KNOWLEDGE.en.md) |
| 3.5.0 正式版 | [安装与升级](DELIVERY-v3.5.0.md) | [Install and upgrade](DELIVERY-v3.5.0.en.md) |
| 3.4 离线练习 | [批量映射属性](DELIVERY-v3.4.0.md) | [Map properties in batches](DELIVERY-v3.4.0.en.md) |
| 3.3 模板与核对 | [核对预算与作者](DELIVERY-v3.3.0.md) | [Budget and author exercises](DELIVERY-v3.3.0.en.md) |
| 3.2 图谱与问答 | [两篇笔记练习](DELIVERY-v3.2.0.md) | [Two-note exercise](DELIVERY-v3.2.0.en.md) |
| 3.1 公开版变化与评测 | [交付与验证](DELIVERY-v3.1.0.md) | [Release notes](DELIVERY-v3.1.0.en.md) |
| 后续计划 | [路线图](ROADMAP.zh-CN.md) | [Roadmap](ROADMAP.md) |

[架构与代码索引](ARCHITECTURE-4A.md) · [问答技术详解](QA-PIPELINE.zh-CN.md) · [技术栈](TECH-STACK.md) · [已知限制](KNOWN-LIMITATIONS.md) · [分享试用感受](https://github.com/raistlinsha-plus/inkstone/discussions) · [反馈问题](https://github.com/raistlinsha-plus/inkstone/issues) · [参与贡献](../CONTRIBUTING.md)

## 许可

Inkstone 源码采用 **Apache-2.0**，依赖组件保留各自的许可。[许可证](../LICENSE) · [第三方清单](../THIRD_PARTY_NOTICES.md) · [角色素材说明](../src/companion/assets/README.md)
