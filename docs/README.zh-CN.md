# 砚台 Inkstone · 从一篇笔记到一次有据可查的决定

**[下载 4.0.0 正式版 · Mac](https://github.com/raistlinsha-plus/inkstone/releases/tag/v4.0.0)** · [免安装试用工作台](https://raistlinsha-plus.github.io/inkstone/?lang=zh-CN#workbench) · [用户手册](USER-MANUAL.zh-CN.md) · [更新说明](DELIVERY-v4.0.0.md) · [English](../README.md)

**4.0.0 正式版 · Mac 构建 10341**　适用于 Apple Silicon Mac，macOS 13 及以上。安装包采用临时签名，未经 Apple 公证，系统可能阻止打开。[安装与升级前备份](QUICKSTART.md)

北岸活动预算 1,200 元，南岸多花 400 元，但有室内场地。为了防雨，多花这笔钱值得吗？在**工作台**选中两份方案，先看差额，再对照支持理由和异议，最后把要核实的事变成任务。这个例子全程在 Mac 本机完成，无需模型密钥。

[![两份阅读活动方案相差 400 元，预算、反对意见和支持理由均可打开原句](assets/v400/workbench-zh-CN.png)](https://raistlinsha-plus.github.io/inkstone/?lang=zh-CN#workbench)

**跟着试一次**　将[两篇示例](USER-MANUAL.zh-CN.md#用工作台比较两个方案)保存在同一空间，在「文档 → 空间设置 → 工作台」依次勾选。点文档名和行号就地查看上下文。在要跟进的待办旁点「加入任务」，预览 Markdown 后确认新建笔记。原文保持不变，打开笔记前可在回执页撤回。

[详细功能说明](PRODUCT.md) · [从 0.x 到 4.0 的开发历程](HISTORY.zh-CN.md) · [版本记录](../CHANGELOG.md) · [下载与验证](DELIVERY-v4.0.0.md)

## 让下一次整理更省事

| 遇到的事 | 可以这样处理 |
| --- | --- |
| 接手一个装满旧资料的文件夹 | 先预演范围，每批核对 20 篇，复用已确认的属性、关系和带出处的专题草稿，中途可暂停、续做 |
| 想找回上一次讨论的原话 | 搜索所选分支的历史，挑出这次要用的内容。回答偏好能纠正，也能临时不用 |
| 隔几天回来，有人改了原文 | 开启「自上次以来」，按关注词查看受影响的已跟踪决定、专题和任务，将可见条目起草为周报 |
| 想把整理好的知识带到另一个空间 | 先迁原文，在目标空间预演知识包。核对缺失与冲突后再写入，凭据和持续授权留在原处 |

[功能导览](PRODUCT.md)串起日常写作与研究，[知识指南](KNOWLEDGE.md)讲解图谱和专题 Wiki，[检索对照](../evals/v3.7.2/RESULTS.md)区分找齐原文和回答正确。

## 用回答做一次决定

比较阅读日的两条路线，点卡片选不同组合，再点「原文」查看完整表格。打开回答的更多操作，选择「记下这次决定」。填写自己的选择、理由、反对意见和待确认事项。回到**管理此空间 → 决定与比较**，查看原句、复查变化或保存新版本。

[![分支选择卡片，逐行试选阅读日路线](assets/v370/branches-zh-CN.gif)](DELIVERY-v3.7.0.md)

Markdown 支持行内和独立公式。界面新增繁體中文、日本語、한국어、Español、Français、Deutsch。[3.7 使用指南](DELIVERY-v3.7.0.md) · [六组检索对照](../evals/v3.7/RESULTS.md)

## 先问两篇笔记，再决定是否建图

「北岸阅读计划的负责人在哪里工作？」一篇笔记写了负责人，另一篇记录了任职单位。用相同的人员编号核对身份，点开两处引用查原文。符合条件的短笔记可以在本机直接查找，无需先设置图谱或模型。[照着两篇笔记试一次](DELIVERY-v3.7.0.md)。

[![比较项目预算、查看缺项和原文](assets/v360/lookup-compare-zh.png)](DELIVERY-v3.7.0.md)

## 让已核对的值继续发挥作用

| 属性表与知识图谱 | 知识专题（LLM Wiki） |
| --- | --- |
| [![核对字段并允许复用](assets/v360/mapping-zh.png)](KNOWLEDGE.md) | [![在空间里设置自动起草](assets/v360/wiki-zh.png)](DELIVERY-v3.7.0.md) |
| 提取预算、核对原句、锁定单值。一次批准字段对应，后续符合条件的值可直接沿用。原文更正时，能一并更新图谱和表格。 | 在「管理此空间 → 知识专题」选择按需整理、自动起草或常规更新自动发布。日常阅读与审稿仍在文档区。 |

**预算改了，哪里还要跟着改？** 在空间概览点「检查影响」，按来源查看带版本引用的笔记、任务、专题、属性和图谱。手写内容与任务状态保持原样。

[下载练习笔记](https://raistlinsha-plus.github.io/inkstone/downloads/inkstone-4.0.0-knowledge.zip) · [图谱练习](KNOWLEDGE.md) · [问答如何选取证据](QA-PIPELINE.zh-CN.md)

截图使用虚构资料。普通问答、模型提取和专题整理可能向配置的服务发送所选内容，发送前请核对范围。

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

## 从 4.0.0 公开源码开始

在运行 macOS 13 或以上版本的 Apple Silicon Mac 上准备 Apple 命令行开发工具、Node **24.14.0**、npm **11.9.0** 和 Rust **1.99.1**，然后运行下面的命令。[工具版本](../toolchain.json)

```sh
git clone --branch v4.0.0 https://github.com/raistlinsha-plus/inkstone.git
cd inkstone
npm ci --registry=https://registry.npmjs.org
npm run desktop
```

1. 新安装默认进入「AI 问答」。打开「文档 → 我的文档」，在空间首页选择「从资料到第一条回答 → 用示例体验」。即使还没配置模型，也可以用关键词搜索笔记并打开原段落。
2. 使用 AI 时，在「模型与设置」添加兼容的问答服务。导入一份活动计划和一份复盘，提问“实际与计划差在哪里？”，点开引用核对。界面支持八种语言，回答语言可另行设置。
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
| 4.0.0 正式版 | [安装与升级](DELIVERY-v4.0.0.md) | [Install and upgrade](DELIVERY-v4.0.0.en.md) |
| 3.7 历史版本 | [安装与升级](DELIVERY-v3.7.0.md) | [Install and upgrade](DELIVERY-v3.7.0.en.md) |
| 3.4 离线练习 | [批量映射属性](DELIVERY-v3.4.0.md) | [Map properties in batches](DELIVERY-v3.4.0.en.md) |
| 3.3 模板与核对 | [核对预算与作者](DELIVERY-v3.3.0.md) | [Budget and author exercises](DELIVERY-v3.3.0.en.md) |
| 3.2 图谱与问答 | [两篇笔记练习](DELIVERY-v3.2.0.md) | [Two-note exercise](DELIVERY-v3.2.0.en.md) |
| 3.1 公开版变化与评测 | [交付与验证](DELIVERY-v3.1.0.md) | [Release notes](DELIVERY-v3.1.0.en.md) |
| 后续计划 | [路线图](ROADMAP.zh-CN.md) | [Roadmap](ROADMAP.md) |

[架构与代码索引](ARCHITECTURE-4A.md) · [问答技术详解](QA-PIPELINE.zh-CN.md) · [技术栈](TECH-STACK.md) · [已知限制](KNOWN-LIMITATIONS.md) · [分享试用感受](https://github.com/raistlinsha-plus/inkstone/discussions) · [反馈问题](https://github.com/raistlinsha-plus/inkstone/issues) · [参与贡献](../CONTRIBUTING.md)

## 许可

Inkstone 源码采用 **Apache-2.0**，依赖组件保留各自的许可。[许可证](../LICENSE) · [第三方清单](../THIRD_PARTY_NOTICES.md) · [角色素材说明](../src/companion/assets/README.md)
