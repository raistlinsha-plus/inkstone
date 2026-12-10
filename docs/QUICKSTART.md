# 在 Mac 上开始使用 Inkstone v1.7.0

面向 macOS 13 及以上的 Apple Silicon Mac，界面可选择简体中文或英语，也可以跟随系统语言。v1.7.0 稳定发布页提供源码归档和 SHA-256 校验文件。已经安装 Inkstone 的读者可以从下文的离线样例开始，也可以直接打开[用户操作手册](USER-MANUAL.zh-CN.md)。

[English quick start](QUICKSTART.en.md) · [本版发布说明](DELIVERY-v1.7.0.md)

## 试用 Mac 测试版 DMG

打开预发布页，在 **Assets** 下下载 DMG。若已安装砚台，先备份现有空间，再打开磁盘映像，把 Inkstone 拖进「应用程序」。测试包适用于 macOS 13 及以上的 Apple Silicon Mac。[Mac 测试版 DMG](https://github.com/raistlinsha-plus/inkstone/releases/tag/v1.7.0-macos-preview.1)

包内应用采用 ad hoc 临时签名，没有 Developer ID 签名，也未经 Apple 公证。macOS 可能阻止首次打开；请根据系统显示的具体提醒查阅 Apple 的说明。[在 Mac 上安全地打开 App](https://support.apple.com/zh-cn/102445)

## 运行稳定版源码

先安装 Apple 命令行开发工具、Node 24.14.0、npm 11.9.0 和 Rust 1.99.1。工具链版本及目标架构记录在[工具链配置](../toolchain.json)。

```sh
git clone --branch v1.7.0 https://github.com/raistlinsha-plus/inkstone.git
cd inkstone
npm ci --registry=https://registry.npmjs.org
npm run desktop
```

首次安装和编译需要联网下载依赖。看到 Inkstone 窗口后，保持开发命令运行即可开始试用。需要独立的本机应用时，运行 `npm run bundle`。生成的应用位于 `src-tauri/target/release/bundle/macos/Inkstone.app`。本机构建使用临时签名。[源码发布页](https://github.com/raistlinsha-plus/inkstone/releases/tag/v1.7.0) · [本机安装与升级](LOCAL-INSTALLATION.md)

## 先完成一次离线练习

1. 在左侧打开「我的文档」。空间首页的「从资料到第一条回答」提供「用示例体验」。已有文档的空间，需要先点标题展开。
2. 进入独立样例空间后，搜索“阅读活动”，从结果打开原文。到「离线问答练习」点击「体验模拟问答」，选择一道题，核对出处并保存示例回答。样例使用预设回答，无需模型密钥。
3. 切回自己的空间。点「导入文档 → 选择文件（可多选）」，核对「导入到空间」后点「复制导入」。可以试用[阅读活动方案](../examples/v0.7/阅读活动方案.md)或[内容块演示](../examples/v0.7/内容块演示.md)。打开副本，切换「正文」和「源码」，修改并保存一处内容。

## 用自己的模型改一份稿

在「模型与设置」配置并测试问答服务。打开「AI 问答」，输入「周五下午两点在工作室有一场工作坊，请给参加者写条简短邀请」。接着说「改发给主持人，保留时间地点」。发送前核对每个人要做的事。[工作台双语练习](../examples/v1.6-workbench/README.md)

## 用自己的笔记完成一次真实问答

1. 打开导入的文档，点「问这篇文档」。若首次发送时提示配置模型，点「连接问答模型」，填写兼容服务的地址、模型名称和所需密钥，测试后保存。回到原来的问题并发送。密钥随 Inkstone 私有配置保存在本机。升级用户可以在该服务的设置中导入旧钥匙串密钥，也可以输入新密钥后保存。
2. 想比较多份笔记，可以从左侧「AI 问答 → 添加资料」勾选同一空间中的文档，或附加临时文件。例如选用[阅读活动计划](../examples/v0.7.3/阅读活动计划.md)和[活动复盘](../examples/v0.7.3/阅读活动复盘.md)，问“计划几场、完成几场？能确定满意度吗？”
3. 打开「本轮依据」核对原文。两份示例分别写了计划 4 场、完成 2 场，满意度尚无记录。点「保存为文档」可以留下回答。借助「问这篇文档」从写作进入问答时，展开问答并核对引文后点「返回编辑」继续写作。

真实问答会把问题、所需上下文和选定证据发送到你配置的问答服务。关键词搜索在本机工作，向量、重排及 Brave 网页搜索可以分别配置。[两份样例的完整练习](../examples/v0.7.3/README.md)

## 接下来可以做什么

- **给笔记中的工作排期。** 在「任务 → 今天」填标题，按 Enter 添加，打开详情安排执行时段。点左侧「日历」核对时间，点来源文档回到 Markdown 里的同一项任务。
- **维护一个知识主题。** 在「知识 Wiki → 资料范围」选定主题和文档，保存后点「整理所选资料」。整理将获准的文本发送至问答模型。首次可选「发布前全部审阅」，再到「待审阅」逐条核对并发布。[Wiki 审阅说明](DELIVERY-v0.9.4.md)
- **让同伴陪读。** 从「书房同伴」选择角色，在「桌宠」点「显示桌宠」，回到文档后试试拖到另一侧。保存一篇修改过的文档后，点页边角色可以预览并确认一条经历。[同伴使用说明](DELIVERY-v0.9.6.md)
- **留一份可验证的备份。** 在空间首页点「备份与恢复预演」，选择父目录，生成并校验备份，再用全新目录做一次恢复预演。[用户操作手册](USER-MANUAL.zh-CN.md)

遇到问题时，可在 GitHub 反馈所用标签、macOS 和芯片、具体步骤及最小虚构示例。[已知限制](KNOWN-LIMITATIONS.md) · [反馈入口](https://github.com/raistlinsha-plus/inkstone/issues)
