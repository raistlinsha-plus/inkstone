# 砚台 · Inkstone

[English](../README.md) · [产品全览](https://raistlinsha-plus.github.io/inkstone/?lang=zh-CN) · [在线体验](https://raistlinsha-plus.github.io/inkstone/?lang=zh-CN#reading) · [参与讨论](https://github.com/raistlinsha-plus/inkstone/discussions/39)

**一款本地优先的 Mac Markdown 编辑器与 AI 工作台。** 在问答里理清想法，用脑图搭提纲、用白板摆资料，写成笔记后把待办排进日历。写作时还可以让像素桌宠墨团和阿霁在桌边陪你。

[![砚台功能示意图，周末出行笔记、日历计划和像素桌宠墨团与阿霁](https://raistlinsha-plus.github.io/inkstone/downloads/inkstone-overview-zh-CN.png)](https://raistlinsha-plus.github.io/inkstone/?lang=zh-CN)

[**v2.21.0 正式版源码与校验值**](https://github.com/raistlinsha-plus/inkstone/releases/tag/v2.21.0) · [**Mac 试用版 DMG**](https://github.com/raistlinsha-plus/inkstone/releases/tag/v2.21.0-macos-preview.1) · [快速开始](QUICKSTART.md) · [本版使用指南](DELIVERY-v2.21.0.md)

Mac 试用包适用于 macOS 13 及以上的 Apple Silicon Mac。应用采用 ad hoc 临时签名，没有 Developer ID 签名，未经 Apple 公证，macOS 可能阻止首次打开。[Apple 安全提醒说明](https://support.apple.com/zh-cn/102445) · Windows 11 x64 目前仅提供工程候选源码。

## 砚台能做什么

**打开就能用。** 离线写作、搜索笔记、画图和管理任务都无需密钥。需要 AI 时再接入自己的模型。使用远程服务前请核对发送范围，服务商可能收到所选内容并计费。

| 功能 | 可以这样用 |
| --- | --- |
| [Markdown 编辑器](USER-MANUAL.zh-CN.md) | 在正文、源码和分栏间切换，整节移动，批量替换前先预览。笔记里可放表格、公式、代码和 Mermaid 图表。单篇 UTF-8 文本可编辑至 10 MiB。 |
| [AI 问答与写作](DELIVERY-v2.21.0.md) | 直接聊天、写初稿、对比不同版本。下次接着聊时，自己选择带上哪些偏好和进度卡，也能开启临时聊天。 |
| [本地知识库](https://raistlinsha-plus.github.io/inkstone/?lang=zh-CN#qa-demo) | 问一篇文档、几份资料或整个空间，点引用回原文。用同一问题对比切片方案，把分散在多篇笔记里的日期、地点等属性整理成表，逐条核对。 |
| [思维导图](USER-MANUAL.zh-CN.md) | 从大纲看全篇结构，按 Tab 加子节点，按 Enter 加同级节点。直接改节点名称，切换青竹、彩色分支或墨线样式。 |
| [白板](DELIVERY-v2.6.0.md) | 把便签、图片和原文摘录放到画布上，连线、对齐或导出选区 PNG。可以只问白板文字，也可以把选区预览交给多模态模型。 |
| [任务、看板与甘特图](DELIVERY-v2.21.0.md) | 随手记下独立待办，逐层拆成子任务。一件事能同时放进多张清单，在看板拖动状态，在甘特图上直接拖出日期范围。 |
| [日历与日程](DELIVERY-v2.6.1.md) | 周历、月历和日程清单随时切换。改计划、排时段、保留原截止日，回到甘特图就能看到调整后的日期。 |
| [像素桌宠](DELIVERY-v2.21.0.md) | 和书猫墨团一起看书，逛逛小书房。累计七个有效日解锁小龙阿霁，随时可切换或静默。 |
| [图片与视频创作](DELIVERY-v2.11.0.md) | 为文章生成配图，对比候选版本，按项目整理作品。短视频生成属于实验功能，需要兼容的服务。 |

**还可以**　[用本机 OCR 找照片](USER-MANUAL.zh-CN.md) · [整理专题 Wiki](PRODUCT.md) · [追溯原文变化](https://raistlinsha-plus.github.io/inkstone/?lang=zh-CN#brief-demo) · [备份与恢复](USER-MANUAL.zh-CN.md)

## 读书会改期了，地点也变了吗？

第一份通知写着「潮汐书店」，第二份把时间改到 **3 月 14 日 11:00**，却没提地点。发邀请前，先看看两份通知各自写了什么，再决定哪一句需要找人确认。

[![砚台 2.21.0 属性表对照两份通知，右侧显示 RD-017 改期的原文行号](assets/v2.21.0/zh-CN.png)](https://raistlinsha-plus.github.io/inkstone/?lang=zh-CN#reading)

[**在线试一试**](https://raistlinsha-plus.github.io/inkstone/?lang=zh-CN#reading) · [获取两篇 Markdown 示例](../examples/v2.21-reading/README.md)

在「文档」点击空间名称，选「属性表 → 活动通知」。先用本地规则提取，再逐条核对原句，确认可信的记录。问答中选中这个空间，输入 `查属性 RD-017`，就能查到已确认、已索引且与原文一致的记录。

## 试试同一个问题，换一组资料

问“12 月 18 日，来宾几点到哪个厅？什么时候散场？”在[网页演示](https://raistlinsha-plus.github.io/inkstone/?lang=zh-CN#qa-demo)里切换资料范围，点开引用核对原句。演示使用虚构笔记和预设答案，无需安装或密钥。

| 资料范围 | 该怎样核对 |
| --- | --- |
| 只读活动说明 | 来宾 09:40 到松厅。09:20 是上次的记录。 |
| 加入修订通知 | 来宾改为 09:50 到竹厅。志愿者仍是 09:15，活动仍在 10:00 开始。 |
| 追问散场时间 | 修订通知只说待定。不要替主办方补一个时间。 |

在桌面版中，解压[练习包](https://raistlinsha-plus.github.io/inkstone/downloads/inkstone-2.0.4-workshop.zip)，只把 `zh-CN` 下的两篇 Markdown 导入一个空白空间。连接模型后先问当前文档，再问整个空间。`START-HERE.md` 含参考答案，请留在空间外。使用远程服务时，问题和相关原文可能发给服务商。

**如何提问。** 完整编号适合查一条记录，用《完整标题》指定要比较的文档，按主题查找时可用关键词或混合检索。在 2.0.4 的 18 道合成开发题中，完整回答从 2.0.3 的 4 题增至 17 题。题目参与过调试，不能据此推断其他文档的准确率。[测试条件和失败案例](../evals/v2.0.4/README.md)

[中文手册](USER-MANUAL.zh-CN.md) · [通知、配图和排期](WORKBENCH-v2.0.zh-CN.md) · [文档与空间指南](2.0-LIBRARY.zh-CN.md)

## 一份周报，只改一句

周报末尾写着「验收清单提交期限延至 12 月 14 日」。演示日期和上线日期也要改吗？

1. 打开旧简报，点「文件操作 → 用新资料更新」。选择实施周报，跳到「末尾」，先看要发送的原文。
2. 对照原稿、建议和出处，只采用清单那段。演示仍在 11 日，上线仍待确认。
3. 下周再改一次周报。打开「依据有更新」，从已采纳的段落回到新原句。可以保留手稿，也可以重新核对。

[浏览器里试一次并撤销](https://raistlinsha-plus.github.io/inkstone/?lang=zh-CN#brief-demo) · [下载同一组 Markdown 练习](../examples/v1.8-workbench/README.md) · [v1.8.3 使用与验证](DELIVERY-v1.8.3.md)

![从变化的资料找到简报中已采用的段落](assets/v1.8.3/02-impact.png)

**还没有资料？** 在「AI 问答」写一份通知，点「继续改这版」，让模型把内部通知改成来宾邀请函。逐句比较，保留手改，随时恢复历史版本。[看看改稿界面](assets/v1.8.3/01-revision.png) · [试试改稿演示](https://raistlinsha-plus.github.io/inkstone/?lang=zh-CN#draft-demo)

网页用虚构材料和预设回答，无需密钥。桌面版截图使用示例数据。

## 从源码开始

在运行 macOS 13 或以上版本的 Apple Silicon Mac 上准备 Apple 命令行开发工具、Node **24.14.0**、npm **11.9.0** 和 Rust **1.99.1**，然后运行下面的命令。[工具版本](../toolchain.json)

```sh
git clone --branch v2.21.0 https://github.com/raistlinsha-plus/inkstone.git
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
| 版本变化与评测 | [交付与验证](DELIVERY-v2.21.0.md) | [Release notes](DELIVERY-v2.21.0.en.md) |
| 后续计划 | [路线图](ROADMAP.zh-CN.md) | [Roadmap](ROADMAP.md) |

[架构与代码索引](ARCHITECTURE-4A.md) · [问答技术详解](QA-PIPELINE.zh-CN.md) · [技术栈](TECH-STACK.md) · [已知限制](KNOWN-LIMITATIONS.md) · [分享试用感受](https://github.com/raistlinsha-plus/inkstone/discussions) · [反馈问题](https://github.com/raistlinsha-plus/inkstone/issues) · [参与贡献](../CONTRIBUTING.md)

## 许可

Inkstone 源码采用 **Apache-2.0**，依赖组件保留各自的许可。[许可证](../LICENSE) · [第三方清单](../THIRD_PARTY_NOTICES.md) · [角色素材说明](../src/companion/assets/README.md)
