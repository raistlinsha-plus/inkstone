# 本机应用、版本与资料管理

## v2.0.4 · 构建 10274

[正式版源码与校验值](https://github.com/raistlinsha-plus/inkstone/releases/tag/v2.0.4) · [Apple Silicon Mac 测试包](https://github.com/raistlinsha-plus/inkstone/releases/tag/v2.0.4-macos-preview.1) · [安装步骤](QUICKSTART.md)

1. 适用于 macOS 13 及以上。先保存文档，验证备份，保留原应用和配套的资料副本。
2. 在同一发布页下载 DMG 和 SHA256SUMS.txt 并校验。Mac 测试包采用临时签名，未经 Apple 公证，系统可能阻止首次打开。
3. 安装后核对 v2.0.4 和构建号 10274。打开原空间、常用笔记和最近一次问答。若需回退，先另存升级后新增的内容，再恢复原应用和匹配的资料快照。[交付与限制](DELIVERY-v2.0.4.md)

## 旧版安装记录

## v2.0.0 · 构建 10270

在 Apple Silicon Mac 上使用 macOS 13 或更高版本。先保存工作并验证备份，保留原应用和配套资料副本。下载[未公证的 Mac 测试版](https://github.com/raistlinsha-plus/inkstone/releases/tag/v2.0.0-macos-preview.1)与同页校验文件，按[快速开始](QUICKSTART.md)操作。升级后核对版本和原空间。使用旧版前先另存新增资料，恢复配套的旧应用与升级前快照。[已知限制和回退说明](DELIVERY-v2.0.0.md)

## v1.18.1 · 构建 10269

Apple Silicon Mac 可下载独立的、未经 Apple 公证的测试版 DMG。更新前保存文档，备份并验证资料库。安装后核对标题栏的 v1.18.1，再打开原空间和最近笔记。Windows 11 x64 仍处于工程候选阶段。[Mac 测试版](https://github.com/raistlinsha-plus/inkstone/releases/tag/v1.18.1-macos-preview.1) · [版本说明](DELIVERY-v1.18.1.md)

**v1.11.3 · 构建 10257。** 更新前先保存正在编辑的文档并备份空间。Apple Silicon Mac 可从[独立测试版页面](https://github.com/raistlinsha-plus/inkstone/releases/tag/v1.11.3-macos-preview.1)下载 DMG 和 SHA256SUMS.txt。磁盘映像里的应用采用 ad hoc 签名，未经 Apple 公证。安装后可在标题栏核对 v1.11.3，打开原有空间，试着在一个对话等待时发起第二个对话。[源码与安装步骤](QUICKSTART.md) · [会议与问答操作](DELIVERY-v1.11.3.md)

## 以往版本

v1.8.3 的 Mac 构建号为 **10246**。先保存正在编辑的稿件并备份资料库。公开的 Apple Silicon DMG 是独立测试版，采用 ad hoc 签名，未经 Apple 公证。更新后可在 AI 问答检查草稿，在简报检查资料变化提醒。[操作指南](DELIVERY-v1.8.3.md)

v1.7.0 的 Mac 构建号为 10236。可在文档空间查看原有知识专题，再打开 AI 问答的「办公任务」。本机升级工具在替换应用前保存旧版应用和数据快照，校验便携备份并演练恢复。[v1.7 操作与交付](DELIVERY-v1.7.0.md)

v1.6.0 的公开 Mac 构建号为 10235。此前已在 Apple Silicon Mac 上从 v1.6.0-beta.1（10229）升级到本地验收构建 10234，保留原应用和资料快照，并验证了便携备份恢复。自行构建的应用使用本机临时签名。[获取源码与构建步骤](QUICKSTART.md) · [本版发布记录](DELIVERY-v1.6.0.md)

本机升级工具从 **v0.8.5** 起复用同一套预检、备份与回退流程。日常使用 `/Applications/Inkstone.app`，Bundle ID 为 `local.inkstone.desktop`。

**v0.9.6** 沿用同一路径和本机升级流程。重开后核对原有空间，在「书房同伴」查看已有形象、故事和经历。选择显示桌宠后，可以返回文档体验页边停靠。[本轮改动](DELIVERY-v0.9.6.md) · [macOS 公证发布手册](MACOS_RELEASE.md)

**v1.0.0-rc.4** 的 macOS 构建号为 10004。由 v0.9.6 原位升级后，标题栏应显示 v1.0.0-rc.4。打开原有空间，选择一篇笔记并点「问这篇文档」即可体验逐项取证。升级前的应用和资料快照随本次事务保存。[本轮交付与验证](DELIVERY-v1.0.0-rc.4.md)

## 核对 v1.2.0-beta.3 构建 10218

从「文档」切到「任务」或「日历」，一级入口保持原位。打开一份独立脑图，切换「样式」，将分支拖到空白处，保存并重新打开以核对配色与位置。此预发布版在 GitHub 提供源码。[源码与构建步骤](QUICKSTART.md) · [交付说明](DELIVERY-v1.2.0-beta.3.md)

## 核对 v1.2.0-beta.3 构建 10215

打开一份带有多个分支的练习脑图，右键点击其中一个节点并在同级内移动它。折叠再展开该分支，核对子节点。切到源码可查看新的同级顺序。

## 核对 v1.2.0-beta.3 构建 10214

标题栏沿用 `v1.2.0-beta.3`。在终端运行 `/usr/libexec/PlistBuddy -c 'Print :CFBundleVersion' /Applications/Inkstone.app/Contents/Info.plist` 可查看本机实际构建号。升级后用一份独立练习脑图核对：双击节点改名，把它拖入另一分支，再选「彩色分支」。保存并重新打开，核对节点层级、名称和样式。

## v1.2.0-beta.3 构建 10213

由 beta.2 构建 10212 原位更新。升级工具在应用退出后保存原有应用和资料，验证可携备份，再切换至新构建。重开后在「我的空间」选择已有空间，或打开一张图片、一份脑图；标题栏显示 `v1.2.0-beta.3`。[本机版本说明](DELIVERY-v1.2.0-beta.3.md)

## v1.2.0-beta.2 构建 10212

由 beta.1 构建 10211 升级时，沿用原应用路径、应用标识和资料目录。升级前保存旧应用与资料快照。重新打开后，核对标题栏中的 `v1.2.0-beta.2`，并在原有项目空间中找一篇熟悉的笔记。可从「文档 → 我的空间」试用就地改名，也可打开一条任务，核对「保存并拆解」带入的标题和排期。[本机版本说明](DELIVERY-v1.2.0-beta.2.md)

## v1.2.0-beta.1 构建 10207

在正文或分栏中，用鼠标悬停在数据图表上，或用 Tab 聚焦，即可切换数据表、编辑或导出。

此构建沿用原应用路径、Bundle ID 和构建 10202 的本机凭据配置。可在 Finder 选中「应用程序」中的 Inkstone 并查看简介，核对版本。打开默认空间「我的文档」，从左侧分别进入任务清单和周历，悬停图标可查看名称。

## 唯一日常入口

| 位置 | 用途 |
| --- | --- |
| `/Applications/Inkstone.app` | 唯一保留并向系统登记的日常应用；Dock、名称启动及其他程序调用均使用此入口 |
| `Inkstone` 主源码仓库 | 后续开发位置；当前编译缓存保留，避免下次开发从头编译 |
| 相邻的 `智能文本工具` 历史仓库 | 保留旧源码、Git 历史与项目文档；不再从这里打包或启动日常应用 |
| `~/Library/Application Support/local.inkstone.desktop` | 现有正式资料目录，包含受管理文档、历史、草稿、会话及同伴数据 |
| `~/Library/Application Support/local.inkstone.desktop.e2e` | 隔离测试资料，不与日常资料合并；隔离测试应用也不固定到 Dock |

多个生产应用副本原先使用相同 bundle ID 和同一资料目录。此次合并的是程序副本和启动登记，资料无需重复导入或拼接；保留原空间和文档身份。高级目录模式中的外部原件未移动。

## v0.8.5 起的本机升级流程

从 Apple Silicon Mac 上的主仓库运行。候选包由干净且已提交的源码构建，预检核对该提交、发行清单、ZIP 校验和、应用版本和签名完整性。

同一版本的本机修订用 macOS 构建号区分。预检只接受比已安装构建更高的修订，备份与回退沿用下方流程。可以把专用制品目录作为第一个参数传给 `scripts/release-manifest.mjs`，将本机修订的清单和 ZIP 放在同一目录。

```sh
npm run bundle
node scripts/release-manifest.mjs
inkstone_version=$(node -p 'require("./package.json").version')
inkstone_release_dir="artifacts/v${inkstone_version}-development"
inkstone_zip="Inkstone-v${inkstone_version}-macos-arm64.zip"
ditto -c -k --sequesterRsrc --keepParent \
  src-tauri/target/release/bundle/macos/Inkstone.app \
  "$inkstone_release_dir/$inkstone_zip"
(cd "$inkstone_release_dir" && shasum -a 256 "$inkstone_zip" > SHA256SUMS)
inkstone_installed_plist=/Applications/Inkstone.app/Contents/Info.plist
inkstone_installed_version=$(
  /usr/libexec/PlistBuddy -c 'Print :InkstoneReleaseVersion' "$inkstone_installed_plist" 2>/dev/null ||
    /usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$inkstone_installed_plist"
)
python3 scripts/local-upgrade.py preflight --artifact-dir "$inkstone_release_dir" \
  --from-version "$inkstone_installed_version"
```

将预检输出的 `state` 路径保存到变量 `inkstone_upgrade_state`。预检会先展开候选应用，并预编译便携备份验收，因此此时可以继续使用旧版。保存文档并正常退出后，执行：

```sh
python3 scripts/local-upgrade.py apply --state "$inkstone_upgrade_state"
```

在同一事务内，原始快照保存应用资料、偏好和 WebKit 界面状态。便携备份从独立工作副本生成和验证。升级原位交换应用 Contents，保留应用根目录身份。安装验证失败时会尝试换回旧版。安装成功后新应用保持关闭，可先同步项目文档，再从原路径启动并验收。

若命令中断，应用应保持退出状态，使用同一事务目录重试同一命令。快照后如有正常编辑，重新预检并建立新的事务。需要恢复旧应用和旧资料时，退出应用后执行：

```sh
python3 scripts/local-upgrade.py rollback --state "$inkstone_upgrade_state"
```

回退会把当前资料保留在私有事务的 `return-stage`，恢复后活跃资料回到升级前时点。系统偏好和 WebKit 界面状态仅随原始快照备查。该目录、原始快照和便携备份均位于本机 Git 忽略的 `artifacts` 下。从 v1.2.0-beta.1 构建 10202 起，API 密钥由 Inkstone 私有配置管理，路径为 `~/Library/Preferences/local.inkstone.desktop/credentials.json`。升级前已有的钥匙串项目可在服务设置中单独导入；旧版应用回退后仍使用原钥匙串。此私有配置独立于资料快照及便携备份。可用 `python3 scripts/local-upgrade.test.py` 在临时目录验证故障和回退。

## 2026-11-07 历史整理记录

旧 v0.6.2 应用已通过正常退出请求执行自身草稿/保存流程，没有强制结束。关闭后重新建立快照，覆盖 **336 篇**现有文档，并在副本上生成及校验完整产品备份。不能沿用前次 309 篇时点的快照代替本轮备份。

盘点共 11 个 `.app` 副本，仅保留主应用；其余 10 个副本先逐路径撤销系统登记，再清理。删除范围还包括历史仓库和 v0.6.2 临时检出目录中的生成构建缓存，以及重复保存的旧应用 Contents。源码、Git 历史、报告、截图、文档、外部原件及资料备份保留。

本次清理的分配空间约 **16.66 GiB**。同一测量窗口内，系统可用空间由 **11.44 GiB** 增至 **27.12 GiB**；APFS 共享块及系统后台活动使两者差值不等于目录统计之和。最新应用另存为一个经完整 ZIP 校验和二进制指纹核对的压缩包，压缩包不会注册成另一个可启动应用。

私有快照、备份、最新应用压缩包、逐路径清理计划和回执位于主仓库忽略的 `artifacts/local-consolidation-2026-11-07/`，不随公开源码提交。其中可能包含私人正文及本机路径，不能上传到公开 GitHub。

资料检查确认原有 336 篇文档的身份、标题、路径和状态全部保留；330 篇正文未变化，6 篇受控项目文档按来源更新。另新增本轮交付、评审、详细设计和本机管理 4 篇文档，合计 340 篇；13 份历史副本因来源或基线不可用而保留原样，没有强行覆盖。22 个 SQLite 文件完整性检查通过。

catalog 从 schema3 升至 schema4，索引仍 schema3。安装与资料迁移分开核对；旧程序无法直接读取升级后的 catalog。回退需要应用及匹配的升级前资料快照，不能仅恢复旧程序。

## 后续更新约定

1. 只从主源码仓库构建。`npm run bundle` 的输出仍是 `src-tauri/target/release/bundle/macos/Inkstone.app`，它是临时构建产物，不是第二个日常安装位置。
2. 更新前让运行中的应用正常保存退出，并建立完整资料备份。若应用取消退出，应处理其提示，不能强制结束后继续覆盖。
3. 核对构建版本、身份、签名及指纹后，更新唯一主应用；保留应用根目录身份，避免 Dock 书签指向失效对象。API 凭据及资料目录不随程序副本替换。
4. 留一份最新程序压缩包供恢复；验收完成后撤销临时/旧应用路径的系统登记并删除重复 `.app`。不要把旧目录改成 `.app` 符号链接，否则仍可能再次产生多个启动入口。
5. 将系统登记指向 `/Applications/Inkstone.app`，核对 Dock 路径，并通过 bundle ID 启动后检查实际进程路径。只核对桌面图标或版本文字不足以证明启动了正确程序。
6. 日常打开主应用；`npm run desktop` 和隔离测试仅用于开发，不能同时用旧版访问生产资料。历史交付文档中的包路径是当时记录，是否仍保留以本文件及最新回执为准。

本机包继续使用临时签名。此整理不改变 macOS 钥匙串或系统授权规则，不保存系统登录口令，也不承诺今后不会出现系统授权提示。
