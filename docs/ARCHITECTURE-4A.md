# Inkstone · 架构阅读指南

## 4.8.0 正式版

[当前架构、权限、恢复和故障排查](ARCHITECTURE-4A.zh-CN.md) · [技术栈](TECH-STACK.md) · [知识复用与书房助手](DELIVERY-v4.8.0.md)

## 3.7 及更早版本的架构记录

[正式版 v3.7.0（10324）](DELIVERY-v3.7.0.md) · [早期版本 2.21.0](DELIVERY-v2.21.0.md)

知识图谱与属性表由空间管理进入。属性映射只复用有原句支持的锁定值，关系和身份仍需核对。笔记更新后的流程由本机预览、用户决定、事务内复核三步组成。召回时再检查来源与查询范围。见[问答链路](QA-PIPELINE.zh-CN.md)和[本机评测](../evals/v3.5/README.md)。

| 视角 | 三阶段的协作方式 |
| --- | --- |
| 业务 | 在个人空间记录阅读偏好、整理活动通知、排期并拆解任务。 |
| 应用 | 问答、文档、任务、同伴共用桌面外壳。属性表负责逐项确认，问答按当前选篇读取。 |
| 数据 | 记忆按范围和修订过滤。属性以文档 ID 和原文摘要绑定。任务清单引用同一任务，解锁日只在本机记一次。 |
| 技术 | WebKit 与 React 呈现交互。Rust 复核服务目标、文件和权限。SQLite 事务保存切片与任务树，索引刷新独立于目录显示。 |

[历史 v2.12.0（10289）](DELIVERY-v2.12.0.md) · 查原文与核对范围、白板提问、任务提醒、作品迁移、同伴静默。

| 视角 | v2.12 的边界 |
| --- | --- |
| 业务 | 同一份资料可离线核对或另行授权模型阅读。 |
| 应用 | 选择器展示范围，命令端再次检查，预览与保存分开。 |
| 数据 | 盘点进度跟随分支，任务可独立存在，创作按空间分卷另存。 |
| 技术 | WebKit 和 React 负责焦点、键盘及草稿，Tauri 和 Rust 校验请求及文件。 | [上一版](DELIVERY-v2.11.0.md)

[中文 4A 架构](ARCHITECTURE-4A.zh-CN.md)　[Architecture in English](PUBLIC-ARCHITECTURE.md)　[技术栈与演进](TECH-STACK.md)　[问答技术详解](QA-PIPELINE.zh-CN.md)　[上一正式版 2.0.4](DELIVERY-v2.0.4.md)　[本机版 2.6.1](DELIVERY-v2.6.1.md)

## 从使用动作找实现

| 场景 | 读代码的顺序 | 检查什么 |
| --- | --- | --- |
| 切换空间后查找个人任务 | [本机任务表](../src-tauri/src/personal_tasks.rs) → [数据适配](../src/tasks/personal.ts) → [任务清单](../src/tasks/TaskList.tsx) | 个人任务共享本机目录库，文档任务按来源空间显示，行序只对当前空间生效 |
| 在日历改期后核对甘特图 | [日历拖动](../src/calendar/CalendarBoard.tsx) → [计划写回](../src/calendar/ProjectCalendar.tsx) → [甘特图](../src/tasks/TaskTimeline.tsx) | 全天区间结束日回写时减一天。检查来源版本、计划长度、截止和执行时段 |
| 白板选区导出与画面不一致 | [目标子图](../src/board/board.ts) → [形状和连线](../src/board/geometry.ts) → [导出](../src/board/snapshot.ts) | 核对分组框包含范围、端点侧、连线标签与缺图提示 |
| 调整甘特日期后核对日历 | [拖动](../src/tasks/TaskTimeline.tsx) → [计划注释](../src/content/tasksPlan.ts) → [日历投影](../src/tasks/project.ts) | 检查起止日期均计入，执行时段、截止与跟进保持独立 |
| 两份通知写着不同的时间 | [预判范围](../src-tauri/src/document_reading.rs) → [正式提交](../src-tauri/src/assistant_commands.rs) → [按篇选取](../src-tauri/src/candidate_reading/knowledge.rs) | 先只选说明，再加入修订。确认两次读取范围、引用对象与版本 |
| 摘要漏了长文底部的结论 | [章节与定位](../src-tauri/src/document_reading/passages.rs) → [事实引文](../src-tauri/src/document_fact_reading.rs) → [继续阅读](../src/assistant/continueReading.ts) | 分清取样位置、连续已读区间和原句验证。换分支或改动原文后复试 |
| 在空间里按编号找记录 | [精确查找](../src-tauri/src/candidate_reading/knowledge.rs) → [查询准备](../src-tauri/src/retrieval.rs) → [融合与索引](../src-tauri/src/db.rs) | 完整编号是否有独立边界，命中片段能否支持结论，涉及几篇文档 |
| 提交普通问题后一直没有正文 | [对话与网页取材](../src-tauri/src/assistant_runtime.rs) → [会话与候选](../src-tauri/src/assistant.rs) | 对照是否要求实时信息、首个正文片段、结束原因与已保存内容 |
| 把已核实的回答写成通知 | [改稿面板](../src/assistant/RevisionDesk.tsx) → [分支草稿](../src-tauri/src/answer_revision/drafts.rs) → [文件保存](../src-tauri/src/documents.rs) | 选中回答与草稿的归属、保存前的版本检查和冲突恢复 |
| 清单行拖进月历 | [项目日历](../src/calendar/ProjectCalendar.tsx) → [任务投影](../src-tauri/src/calendar_tasks.rs) → [保存命令](../src-tauri/src/calendar_commands.rs) | 执行时段和截止日分开看。移动原文后按任务标记重新定位 |
| 将回答摘录到笔记 | [摘录预览](../src/assistant/NoteClip.tsx) → [追加](../src-tauri/src/assistant_tasks.rs) | 核对文档版本、摘录标记与本机会话映射 |
| 通过白板提问 | [白板](../src/board/Whiteboard.tsx) → [索引文本](../src/content/indexing.ts) 或 [画面预览](../src/board/BoardDialogs.tsx) | 文本范围、布局排除、图片发送确认与模型地址 |
| 找回视频任务并插入笔记 | [视频页](../src/assistant/VideoStudio.tsx) → [任务状态](../src-tauri/src/studio.rs) → [附件](../src-tauri/src/studio/video_note.rs) | 检查原任务号，区分本机缓存与笔记内的 MP4 副本 |
| 从备份找回一篇 | [整库备份](../src-tauri/src/maintenance.rs) → [单篇恢复](../src-tauri/src/maintenance/note.rs) | 核对备份清单、正文与附件。确认同名文档仍然存在 |

## 查一次架构决策的来历

| 阶段 | 当时解决的问题 | 原始材料 |
| --- | --- | --- |
| 立项至 0.6 | 本地文本和索引怎样协作，中文检索如何验收 | [早期记录](../CHANGELOG.md) · [0.6 问答评测](../evals/v0.6/README.md) · [0.6.6 首发](PUBLIC-RELEASE-v0.6.6.md) |
| 0.7 至 0.9 | 独立会话如何选择原文和 Wiki，怎样处理问题中的条件 | [当时的架构](ARCHITECTURE-v0.7.md) · [Wiki 对照](../evals/v0.7.2/RESULTS.md) · [留出题](../evals/v0.8.6/README.md) |
| 1.0 至 1.6 | 引用如何回到原句，清单和图片如何保存，怎样核实多轮取证 | [取证评测](../evals/v1.0/rc5/README.md) · [集成设计](design/v1.2-integration.zh-CN.md) · [连续追问](DELIVERY-v1.5.0.md) · [选区与补读](DELIVERY-v1.6.0.md) |
| 1.7 至 1.12 | 从问答回到正文，支持专题、并行会话和会议跟进 | [工作台](DELIVERY-v1.7.0.md) · [简报](DELIVERY-v1.8.3.md) · [统一入口](DELIVERY-v1.10.0.md) · [双入口](DELIVERY-v1.12.2.md) |
| 1.12.3 至 1.18.1 | 办公文档、单空间取材、带来源写作与任务回跳如何落地 | [四阶段交付](DELIVERY-v1.16.0.md) · [后六阶段交付](DELIVERY-v1.18.1.md) |
| 2.0 至 2.0.4 | 改善普通回答稳定性和操作一致性，核对指定资料的覆盖范围 | [2.0 候选](DELIVERY-v2.0.0.md) · [版本增量](../CHANGELOG.md) · [2.0.4 实测](../evals/v2.0.4/README.md) |
| 2.1 至 2.4 | 连接问答、笔记、白板和作品，划分可备份的内容与暂存数据 | [Mac 本机交付](DELIVERY-v2.4.0.md) · [技术栈](TECH-STACK.md) |
| 2.5 至 2.6 | 甘特区间复用原任务，白板文本与选区图像各有取材范围 | [Mac 本机交付](DELIVERY-v2.6.0.md) · [技术栈](TECH-STACK.md) |
| 2.6.1 | 个人任务独立存储，两类任务共用三态与排期，白板原位输入 | [使用与复核](DELIVERY-v2.6.1.md) · [进度标记](../src/content/taskProgress.ts) |

复现时把[两篇练习笔记](../examples/v1.18-workbench/README.md)放进空白空间。保留第一次回答、服务记录和引文。只在固定同一题组、入口、模型和检索设置时比较改动前后的差异。


### 3.7 implementation notes

Bounded ID lookups use the active scope. The decisions module stores versioned personal notes and validated source anchors in SQLite. Answer cards derive from a limited Markdown syntax tree and typed local citations. KaTeX emits MathML on the device.
