# <img src="../src-tauri/icons/icon.png" width="44" alt="" align="absmiddle"> 砚台 Inkstone

**Mac 上的本地书房。** 摊开一本 EPUB，边读边写 Markdown 笔记。让 AI 对照资料回答，点开引用核对原文，再把下一步排进日历。

**[下载 Mac 版 4.9.6](https://github.com/raistlinsha-plus/inkstone/releases/tag/v4.9.6)** · [免安装试问两篇笔记](https://raistlinsha-plus.github.io/inkstone/zh.html#photo) · [完整功能](PRODUCT.md) · [用户手册](USER-MANUAL.zh-CN.md) · [English](../README.md)

Apple Silicon · macOS 13+ · [构建 10360](DELIVERY-v4.9.6.md) · 以 `-notarized.dmg` 结尾的安装包采用 Developer ID 签名，已通过 Apple 公证。[安装与校验](QUICKSTART.md#install-mac)

**全新安装** · [砚台 Homebrew 软件源](https://github.com/raistlinsha-plus/homebrew-tap) · [从手动安装切换](QUICKSTART.md#通过-homebrew-安装)

```sh
brew install --cask raistlinsha-plus/tap/inkstone
```

笔记保存在你的 Mac 上。**阅读、写作、关键词搜索、任务和日历都能离线使用。** 想让 AI 参与时，再接入自己选择的模型。可以直接从已有的文件开始。

## 4.9.6 新功能 · 接着上次的工作

- **改期时更新原日程。** 打开「AI 助手 → 工作 → 收到改期通知」，粘贴新通知，核对模型列出的变化。点「关联已有事项」选定原日程，核对时间、地点和备注，再确认更正。要改报告中的一段，可以选择「用新资料改稿」。
- **离线整理笔记。** 多选已保存的笔记，点「整理知识库」。对照原文和行号，选择要保存的 Wiki 草稿和图谱事实。重启砚台后，可以在这台 Mac 上接着核对同一批资料。
- **按需备份工作。** 整库备份可单独勾选本机工作历史和个人模板，默认均关闭。请妥善保管未加密的存档。恢复后工作记录只读，电脑操作授权不会迁移。

[从 4.9.4 升级有哪些变化](DELIVERY-v4.9.6.md) · [升级前备份](USER-MANUAL.zh-CN.md#my-data)

## 核对来源与控制电脑操作

打开 **AI 助手 → 工作**，输入「本机的磁盘容量情况」，再问「还能存下 30 GB 吗？」。两次都直接读取这台 Mac 的启动磁盘，不用配置模型。容量条显示读取时间和可用空间。

- **接着问。** 在同一条工作里追加要求、插话或停止。展开步骤查看用过的工具，点开来源回读原文。
- **沿线索找原文。** 想知道项目为什么延期？试试「本地多跳」，从会议纪要里的事项编号找到另一篇笔记。需要进一步核对时可选择多轮重排。
- **让 Mac 动手。** 默认逐步确认。选定模型后，可以让它查看窗口、在临时浏览器里操作网页，或在指定目录执行命令。仅对可信工作开启「完全授权」，它可以直接改动空间外的文件、联网及操作应用。可在标题栏收回，按 ⌃⌥⌘. 急停。
- **查证和执行分别授权。** CLI 与 MCP 支持本地多跳检索，沿用连接的文档范围。外部连接无法取得工作对话的电脑授权。

![工作对话中的启动盘容量，示例数据](assets/v494/work-zh-CN.png)

[在对话中核对原文，查看示例](assets/v494/sources-zh-CN.png) · [授权范围、限制与示例](DELIVERY-v4.9.4.md)

## 从书架到初稿

在「书架」读完一节，切到「文档 → 全部文件」打开同一本书，会回到刚才的位置。想清理在读清单，选「移出书架」，文件和读书笔记都留着。

- **找资料。** 在文档侧栏展开空间和目录，也可以从最近打开、收藏开始。点当前空间的齿轮查看设置。
- **接着问。** 历史会话独立放在导航右侧，可以原位切换回答版本。迷你助手接续草稿，需要核对资料或写入时回到主窗口。
- **选模型。** 先选服务商，再按用途筛选模型。跨组选择后一起核对、添加和保存。

<details>
<summary>看新版界面 · 书架、文件列表、问答与模型选择</summary>

**从上次读到的章节继续**

![从上次读到的章节继续](assets/v491/shelf-zh-CN.png)

**在全部文件中查找 EPUB 和文稿**

![在全部文件中查找 EPUB 和文稿](assets/v491/files-zh-CN.png)

**在独立会话栏切换问题，正文留给回答**

![在独立会话栏切换问题，正文留给回答](assets/v491/chat-zh-CN.png)

**跨模型分组选取要添加的服务模型**

![跨模型分组选取要添加的服务模型](assets/v491/discover-zh-CN.png)

*截图使用演示资料和示例模型目录。*

</details>

## 阅读、写作和个人计划

- **离线读 EPUB。** 找到书里的一句话，高亮、批注，存成带出处的笔记或知识卡片。想问 AI 时，先看清要发送哪段文字。[从打开到摘录](USER-MANUAL.zh-CN.md#epub)
- **把两篇文档并排打开。** 左边核对资料，右边写稿，可以交换位置，也能将快照放到独立只读窗口。只改一个本地文本文件时，无需导入所在文件夹。[双栏和原件编辑](USER-MANUAL.zh-CN.md#two-documents)
- **记下日程，无需先选空间。** 直接新建个人任务或日程，一起查看各个使用中空间的安排。修改文档任务会写回原笔记。[查看我的计划](USER-MANUAL.zh-CN.md#personal-plan)
- **看清「无需通知」里的「无需」。** 可让助手自己挑选只读工具，在指定资料里找依据。每项行动旁显示完整原行，模型建议默认不勾选。挑好内容，预览后再确认写入。[试用帮我做](USER-MANUAL.zh-CN.md#review-actions)

## 从写作到复用

- **把常用段落存成卡片。** 通知里的时间改了，查看新原文，决定里仍保留当时的快照。也可复制为独立正文。[试试改期后的引用](https://raistlinsha-plus.github.io/inkstone/zh.html#whats-new)
- **在正文里完成更多编辑。** 从电子表格粘贴一片数据，预览后整次撤销。离线给图片画箭头和框，选择要换图的位置。脑图能按关键词定位，Mermaid 增加实体关系图和时间线。
- **让书房助手帮忙整理。** 选取一至五篇笔记，核对原句，把采纳的内容写成笔记、知识卡片或带日期的文档任务。可手动整理，写入后能查看记录和撤销。
- **用同一问题比较模型。** 保存常用提示词。选两到三个问答模型，分别查看回复，保留输入框里的原稿。只发送对比窗口里的问题。

[跟着实例动手试一遍](USER-MANUAL.zh-CN.md#new-in-48)

[![正文配图上的本地箭头与矩形批注，示例笔记](assets/v480/annotate.png)](USER-MANUAL.zh-CN.md#new-in-48)

## 从一篇笔记到一次周末拍摄

**「周六到底是三点，还是三点半？」** 原来的行程和朋友的新通知写得不一样。选中两篇笔记一起问，点开引用，就能看到改时间的那句话。确认三点半在车站大厅的钟下集合，再改行程。

[在网页里试一下](https://raistlinsha-plus.github.io/inkstone/zh.html#photo)，用虚构笔记和预设回答体验核对过程。也可以[下载这两篇 Markdown](https://raistlinsha-plus.github.io/inkstone/downloads/inkstone-photo-zh-CN.zip)，导入砚台自己提问。

**接下来安排拍摄。** 在白板上画路线，用脑图列镜头，把「给相机充电」放到周五。要多留一天踩点，拖动计划条的末端。要把整段行程后移，拖中间。截止日期仍保持原样。

[![砚台 4.7.2 甘特图中的六项任务，从查潮汐时间到选片调色](assets/v472/gantt-zh-CN.png)](USER-MANUAL.zh-CN.md#gantt)

## 问答与计划

- **在原处管理问答。** 会话行末可以改名或删除。点「修改问题」就地改写，重新发送会保留原来的回答和分支。问答里的 Mermaid 图表兼容常用换行写法。[修改历史问题](USER-MANUAL.zh-CN.md#edit-question)
- **在问答里读网页。** 贴入公开 HTTPS 链接和问题，发送前核对域名，回答后展开来源。贴入 GitHub 公开仓库首页，可读取仓库信息、最新正式发布、README 和根目录。直读链接需要问答模型，无需搜索密钥。[查看范围与限制](USER-MANUAL.zh-CN.md#direct-links)
- **在甘特图里拖动排期。** 拖动时预览落点日期，拖行首排序，在已有计划的空白处平移时间轴。也可以用键盘操作，按 Esc 取消，保存后可撤销。[查看操作方法](USER-MANUAL.zh-CN.md#gantt)
- **从 4.0 升级？** 这次还带来了书桌、带出处的摘录、选区改写、多篇起草、旧稿对照和备份恢复预演。[查看升级步骤](DELIVERY-v4.9.6.md)

## 砚台可以做什么

| 从什么开始 | 可以怎样用 |
| --- | --- |
| 一本电子书 | 打开可重排的 EPUB 2 或 3，搜索全书、收藏章节、接着上次的位置读，导出 Markdown 摘录。 |
| 一批已有文件 | 分空间导入副本，或打开本地目录直接编辑原件。在 Mac 上从文字 PDF、Word 导入可编辑内容，管理最近文档、归档和回收站。 |
| 阅读时的一个想法 | 用快记收下灵感，按 F8 专注阅读。选一段话，写下自己的理解，日后回到原文。可开启案头实验，把文档、脑图、白板和会话放在一起。 |
| 一篇长文 | 在源码、正文、分栏和大纲视图间切换，插入表格、清单、图片、链接、公式和代码。发现旧草稿时先对照，再选择恢复或另存。 |
| 一张草图 | 用脑图梳理层次，在白板摆照片、连思路。整理图片，按需接入图像服务生成或修改图片。 |
| 一条记不清的线索 | 本机按关键词查找，也可加上向量检索和重排。选定文档提问，核对引用，回到对应的对话分支。 |
| 一份写作任务 | 只改选中的文字，对照前后差异，或从一至五篇笔记起草。发送前核对段落和接收方，看过结果再保存。 |
| 越积越多的资料 | 提取属性，按原文核对事实，用知识图谱看关系，维护带引用的专题 Wiki。复查变化、分批整理、迁移选定的知识。 |
| 一次讨论或决定 | 在工作台比较方案、预算和不同意见，保留依据，记录决定，创建跟进任务。准备会议、整理纪要和周报。 |
| 一个截止日期 | 个人任务与文档待办都能管理。清单、子任务、看板、甘特图和日历各有用途，计划、执行时段、截止日与跟进日分开记录。 |
| 上次没做完的事 | 从书桌继续，回顾资料变动，选择是否使用记忆。切换阅读主题、界面语言，或让书房同伴安静地待在旁边。 |
| 自己的工具和资料 | 选择模型服务，[连接本地工具](EXTERNAL-TOOLS.zh-CN.md)，导出带附件的空间，校验备份并预演恢复。 |

[完整功能与使用条件](PRODUCT.md) · [分步用户手册](USER-MANUAL.zh-CN.md) · [已知限制](KNOWN-LIMITATIONS.md)

## 第一次用，从一篇笔记开始

1. [安装砚台](QUICKSTART.md)，点「快记」或导入一篇 Markdown。已有旧版的用户，请先做好整库备份并验证可恢复。
2. 搜索笔记里的一句话，回到原文，加一条待办，再排进日历。
3. 想用 AI 时，连接模型，选好资料再提问。**远程服务可能收到相关文字或图片，并按用量收费。** 读取公开链接会访问对应网站。[服务与隐私](USER-MANUAL.zh-CN.md)

[一路走来的开发历程](HISTORY.zh-CN.md) · [更新日志](../CHANGELOG.md) · [路线图](ROADMAP.zh-CN.md) · [问题反馈](https://github.com/raistlinsha-plus/inkstone/issues) · [短片](https://raistlinsha-plus.github.io/inkstone/downloads/inkstone-zh-CN.mp4) · [推广素材](https://raistlinsha-plus.github.io/inkstone/downloads/inkstone-press.zip)

<details>
<summary>从源码运行 · 开发与验证</summary>

在运行 macOS 13 或以上版本的 Apple Silicon Mac 上准备 Apple 命令行开发工具、Node **24.14.0**、npm **11.9.0** 和 Rust **1.99.1**，然后运行下面的命令。[工具版本](../toolchain.json)

```sh
git clone --branch v4.9.6 https://github.com/raistlinsha-plus/inkstone.git
cd inkstone
npm ci --registry=https://registry.npmjs.org
npm run desktop
```

[架构](PUBLIC-ARCHITECTURE.md) · [问答与检索](QA-PIPELINE.zh-CN.md) · [已知限制](KNOWN-LIMITATIONS.md) · [参与贡献](../CONTRIBUTING.md)

</details>

[Apache 2.0](../LICENSE) · [第三方声明](../THIRD_PARTY_NOTICES.md) · [素材说明](../src/companion/assets/README.md)
