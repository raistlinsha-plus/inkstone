# 砚台 · Inkstone

**简体中文** · [English](../README.md)

给 Mac 用户的本地 Markdown 笔记与 AI 工作台。用自己的模型问一篇笔记或整个空间，点开引文核对原句，再把待办排进日历。离线也能写作、搜索和管理任务。

[**v2.21.0 正式版源码与校验值**](https://github.com/raistlinsha-plus/inkstone/releases/tag/v2.21.0) · [**Mac 试用版 DMG**](https://github.com/raistlinsha-plus/inkstone/releases/tag/v2.21.0-macos-preview.1) · [快速开始](QUICKSTART.md) · [本版使用指南](DELIVERY-v2.21.0.md)

Mac 试用包适用于 macOS 13 及以上的 Apple Silicon Mac。应用采用 ad hoc 临时签名，没有 Developer ID 签名，未经 Apple 公证，macOS 可能阻止首次打开。[Apple 安全提醒说明](https://support.apple.com/zh-cn/102445) · Windows 11 x64 目前仅提供工程候选源码。

## 读书会改期了，地点也变了吗？

第一份通知写着「潮汐书店」，第二份把时间改到 **3 月 14 日 11:00**，却没提地点。发邀请前，先看看两份通知各自写了什么，再决定哪一句需要找人确认。

[![砚台 2.21.0 属性表对照两份通知，右侧显示 RD-017 改期的原文行号](assets/v2.21.0/zh-CN.png)](https://raistlinsha-plus.github.io/inkstone/?lang=zh-CN#reading)

[**在线试一试**](https://raistlinsha-plus.github.io/inkstone/?lang=zh-CN#reading) · [获取两篇 Markdown 示例](../examples/v2.21-reading/README.md)

在「文档」点击空间名称，选「属性表 → 活动通知」。先用本地规则提取，再逐条核对原句，确认可信的记录。问答中选中这个空间，输入 `查属性 RD-017`，就能查到已确认、已索引且与原文一致的记录。

| 2.21 新体验 | 可以这样试 |
| --- | --- |
| 跨会话接续 | 保存回答偏好，主动选择进度卡继续上次的工作。发送前查看本轮记忆，或另开临时聊天。 |
| 写长文、调检索 | 整节移动、批量替换前预览、编辑最大 10 MiB 的 UTF-8 文本。按标题、标识符或长度试切，同一问题对比结果。 |
| 一件事放进多张清单 | 把「确认场地」同时加入「读书会」和「本周重点」，在看板改一次状态，甘特图也能看到。 |
| 遇见阿霁 | 累计七个有效日解锁像素小龙，随时可以切回墨团。 |

## 试试同一个问题，换一组资料

问“12 月 18 日，来宾几点到哪个厅？什么时候散场？”在[网页演示](https://raistlinsha-plus.github.io/inkstone/?lang=zh-CN#qa-demo)里切换资料范围，点开引用核对原句。演示使用虚构笔记和预设答案，无需安装或密钥。

| 资料范围 | 该怎样核对 |
| --- | --- |
| 只读活动说明 | 来宾 09:40 到松厅。09:20 是上次的记录。 |
| 加入修订通知 | 来宾改为 09:50 到竹厅。志愿者仍是 09:15，活动仍在 10:00 开始。 |
| 追问散场时间 | 修订通知只说待定。不要替主办方补一个时间。 |

在桌面版中，解压[练习包](https://raistlinsha-plus.github.io/inkstone/downloads/inkstone-2.0.4-workshop.zip)，只把 `zh-CN` 下的两篇 Markdown 导入一个空白空间。连接模型后先问当前文档，再问整个空间。`START-HERE.md` 含参考答案，请留在空间外。使用远程服务时，问题和相关原文可能发给服务商。

**2.0.4 还可以这样问。** 完整编号适合查一条记录，用《完整标题》指定要比较的文档，按主题查找时可用关键词或混合检索。18 道合成开发题中，完整回答从 2.0.3 的 4 题增至 17 题。题目参与过调试，不能据此推断其他文档的准确率。[测试条件和失败案例](../evals/v2.0.4/README.md)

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

## 从笔记到行动

| 你想做什么 | 在砚台里怎么做 |
| --- | --- |
| 收集资料，写一篇笔记 | 将不同目录的 Markdown、TXT、JSON 或 Mermaid 文件复制导入一个空间。可以用正文编辑，也可以分栏对照源码。表格、脑图、流程图和数据图表都能放在正文里。 |
| 分享或找回一篇笔记 | 分享前核对 ZIP 里的文件，按需选择链接文档和原件。误删后可从已校验的备份另存单篇副本。[文档与空间指南](2.0-LIBRARY.zh-CN.md) |
| 收集照片，用文字找图 | 导入 HEIC/HEIF、JPEG 或 PNG，在空间中按名称翻看。macOS 在本机识别图中文字。需要理解画面时，可主动发送预览给视觉模型，把描述保存下来供检索和问答使用。 |
| 日常问答与改稿 | 打开「AI 问答」直接提问。点「写作」起草邮件、转为清单，或换个收件人重写。 |
| 核对一个说法 | 在编辑器点「问这篇文档」，发送前检查本轮资料范围。从回答引用跳到原段落，查看本轮实际使用的资料。需要换个话题时，进入「AI 问答」并为本轮单独添加文件。 |
| 跟进对话里的行动项 | 从对话选取原话，核对任务标题并选定目标笔记。在「任务」设截止日、安排执行时段，在「日历」拖动时段即可改期，点击来源可回到 Markdown 原行。 |
| 长期整理一个主题 | 选择允许 Wiki 使用的笔记，逐条核对拟修改的内容和引文。可以发布主题，也可以只发布已核验的摘录。笔记变化后可重新整理。 |
| 在页边留个同伴 | 选择像素角色陪读，确认一次完成的工作后可逐步解锁故事和插画。需要安静时可切到专注模式。 |

[查看任务清单](assets/v1.2.0-beta.1/zh-CN/tasks.png) · [查看日历](assets/v1.2.0-beta.1/zh-CN/calendar.png) · [产品与功能总览](PRODUCT.md)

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
