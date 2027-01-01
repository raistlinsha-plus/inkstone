# 本机应用、版本与资料管理

**正式版 v4.9.6 · 构建 10360**　[交付说明](DELIVERY-v4.9.6.md) · [源码、Apple Silicon Mac 安装包与校验值](https://github.com/raistlinsha-plus/inkstone/releases/tag/v4.9.6) · [安装与首次运行](QUICKSTART.md)

升级前请保存工作、验证整库备份，保留旧应用和配套资料副本。升级后在[安装位置](#唯一日常入口)核对版本号与构建号。抽查笔记、附件、已锁定属性、专题草稿和决定。在「管理此空间」打开工作台，用两篇笔记试一次本机比较。

**选择迁移方式。** 如果目标空间已有相同原文，可以[导入知识迁移包](USER-MANUAL.zh-CN.md#把知识带到另一个空间)，先只读预演，再确认可用项。迁移包只带所选知识和出处，不包含完整文库。整库换机或回退请使用[备份与恢复预演](#备份与恢复预演)。个人任务随资料库备份迁移，作品需带走清单和全部分卷。回退前请另存升级后的新内容。

在「我的数据与备份」先估算体积，导出后校验 ZIP，并在临时位置预演恢复。需要用其他编辑器打开资料时，选择带附件的空间导出，先看导出目录根部的阅读索引。见[用户手册](USER-MANUAL.zh-CN.md#my-data)。

## 安装与升级

本页适用于 macOS 13 或更高版本的 Apple Silicon Mac。已有资料库时，先保存工作并[校验备份、预演恢复](#备份与恢复预演)。完整备份可以找回文稿。要退回某次升级前的状态，还需保留旧应用和同一时间点的资料快照。

| 目标 | 从这里开始 |
| --- | --- |
| 首次安装或用 DMG 手动更新 | [安装 Mac 版](#安装-mac-版) |
| 确认 Dock 启动的是哪一版 | [唯一日常入口](#唯一日常入口) |
| 找回一篇旧稿或退回旧版 | [备份与恢复预演](#备份与恢复预演) · [手动更新后的回退](#手动更新后的回退) |
| 升级本机自行构建的应用 | [预检、安装与回退命令](#v085-起的本机升级流程) |
| 追溯早期安装、重复副本清理和资料迁移 | [旧版安装记录](LOCAL-INSTALLATION-HISTORY.md) |

## 安装 Mac 版

可以[用 Homebrew 安装和更新](QUICKSTART.md#通过-homebrew-安装)，也可以按下列步骤手动安装。两种方式使用同一份经过 Apple 公证的磁盘映像。

1. 打开 [Mac 正式版发布页](https://github.com/raistlinsha-plus/inkstone/releases/tag/v4.9.6)，从同一页的 Assets 下载 `Inkstone-v4.9.6-macos-arm64-notarized.dmg`和 `SHA256SUMS-notarized.txt`。放进同一新目录，保留原文件名。在这个目录打开终端，执行 `shasum -a 256 -c SHA256SUMS-notarized.txt`。确认对应的 DMG 文件名后显示 `OK`。如不匹配，先停止安装，核对文件和下载来源。
2. **已有安装时**，先按下文完成备份和预演。按 ⌘Q 正常退出，保留旧版应用及整个资料根目录的配套副本，另行备份外部原件。若提示还有未保存内容，请处理提示后再退出。
3. 打开磁盘映像，将 Inkstone 拖到「应用程序」，推出映像，从安装位置启动。核对版本与原有资料，具体检查项见[后续更新约定](#后续更新约定)。

从旧版切换到 Developer ID 签名版时，macOS 可能再次询问自动化或辅助功能权限。按需授权。遇到安全提醒时请查阅 [Apple 对安全提醒的说明](https://support.apple.com/zh-cn/102445)。

## 唯一日常入口

| 位置 | 用途 |
| --- | --- |
| `/Applications/Inkstone.app` | 日常安装位置。Dock、按名称启动和其他程序调用均应指向这里 |
| `~/Library/Application Support/local.inkstone.desktop` | 日常资料根目录，包括受管文档和附件、历史、恢复草稿、会话、知识专题和同伴数据 |
| `~/Library/Preferences/local.inkstone.desktop/credentials.json` | 当前 Mac 用户的服务凭据配置。与资料根目录和便携备份分开保管，勿分享文件内容 |
| `~/Library/Application Support/local.inkstone.desktop.e2e` | 隔离测试应用的默认资料。不要与日常资料合并 |
| `src-tauri/target/release/bundle/macos/Inkstone.app` | 源码仓库中 `npm run bundle` 的默认产物，仅供构建和验收 |

点红色关闭按钮或按 ⌘W 会最小化主窗口，点 Dock 图标可恢复。按 ⌘Q 或在 Dock 菜单选「退出」才能正常结束应用。多个使用 `local.inkstone.desktop` 标识的程序副本可能访问同一份资料，`npm run desktop` 也沿用这个标识。切换版本前先退出正在运行的副本。隔离测试包的标识为 `local.inkstone.desktop.e2e`。

可用以下只读命令检查安装包。前两项应为 `4.9.6` 和 `10360`，第三项为 `local.inkstone.desktop`。最后一行查询正在运行的程序，主进程路径应为 `/Applications/Inkstone.app/Contents/MacOS/inkstone`。

```sh
app=/Applications/Inkstone.app
plist="$app/Contents/Info.plist"
/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$plist"
/usr/libexec/PlistBuddy -c 'Print :CFBundleVersion' "$plist"
/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$plist"
codesign --verify --deep --strict "$app"
ps -axo pid=,comm= | grep -i '/Contents/MacOS/inkstone$'
```

## 备份与恢复预演

从本机空间首页进入「备份与恢复预演」。先保存正文、任务与日历表单，应用或取消内容块编辑。等待生成中或排队中的回答结束，或明确停止。备份期间保持窗口打开。

「附加工作存档」允许分别勾选本机工作历史和个人工作模板，默认均关闭。请核对存档数量并妥善保管未加密的 ZIP。工作存档上限为 128 MiB。恢复后历史记录只读，模板可另存副本。外部工作、授权、提醒、执行队列和本机撤销信息不随存档迁移。

1. **生成完整备份。** 选择应用资料目录以外的父目录，填入新的 `.inkstone.zip` 文件名，点「生成并校验备份」。记录文件路径、文件数及容量。
2. **校验准备保留的文件。** 在「校验已有备份」中选中备份 ZIP，点「校验清单与文件」。如果已复制到备份盘，请选备份盘上的那份。确认「备份校验通过」，阅读提示中列出的包含项和缺失项。
3. **预演整库恢复。** 选择资料根目录以外的恢复父目录，填写一个尚不存在的新文件夹名，点「生成恢复预演副本」。完成后检查报告路径、文件数和容量，抽查正文及附件。此操作只生成隔离副本，当前工作库保持原样。
4. **如只需找回一篇文档**，先选好接收副本的可写空间，执行第 2 步。到「找回单篇文档」按标题或空间筛选，核对来源、正文预览和附件数，再点「另存为新文档」。同名文档不会被覆盖。副本只带本篇正文与附件，请再核对跨文档链接、任务和索引。

完整备份覆盖全部受管空间的目录、正文、附件、历史与恢复草稿。会话、办公记录、同伴、知识专题和手工切片规则以校验报告为准。备份可含私密内容和历史记录，请妥善保管。单篇导出和空间导出只用于资料交换。备份上限按未压缩内容计算，合计 2 GiB，单文件 128 MiB，最多 50,000 个文件。

「打开本地目录（编辑原件）」下的外部文件、未应用的表单、系统设置、API 密钥和系统口令不随便携备份迁移。索引和日历投影可以重建。重新向量化可能调用服务并产生费用。换机后请重新配置所需的模型和外部工具连接。详见[文档与空间指南](2.0-LIBRARY.zh-CN.md)和[用户操作手册](USER-MANUAL.zh-CN.md)。

## 手动更新后的回退

通过 DMG 或 Homebrew 更新均不会创建下方本机升级脚本的事务记录。先另存更新后新增或修改的文稿及附件，验证当前库的备份，再正常退出。保留当前资料根目录的完整副本，使用旧应用及其配套的升级前快照恢复原安装与资料位置。切勿让旧版程序直接打开新版已经迁移的数据库。

若只有便携备份，先校验并预演，再按需找回单篇。不要把预演目录直接覆盖到日常资料目录。若原来使用下方脚本完成安装，请使用同一事务的回退命令。

## v0.8.5 起的本机升级流程

本节面向从源码维护本机安装的开发者。自 [v0.8.5](DELIVERY-v0.8.5.md) 起，升级工具将预检、备份、安装和回退分开。以下命令对应当前版本的 [local-upgrade.py](../scripts/local-upgrade.py)，需要已有日常安装和资料根目录。脚本使用本机构建的应用 ZIP，公开下载的 DMG 与备份 ZIP 不能作为候选应用传入。

### 准备候选并预检

在 Apple Silicon Mac 的普通用户会话中，按[源码构建步骤](QUICKSTART.md)准备依赖，确认 `~/.cargo/bin/cargo` 可用。使用干净、已提交的 Git 工作树，从仓库根目录运行。应用与升级事务需在同一磁盘卷，回退交换资料时也要求同卷。使用默认构建路径，勿启用 `desktop-e2e`。

下面的命令会生成应用、[制品清单](../scripts/release-manifest.mjs)、ZIP 和 `SHA256SUMS`。同一版本另做本机修订时，先保留原制品，再使用新的专用目录。可把目录作为 `node scripts/release-manifest.mjs` 的第一个参数，并将下方 `inkstone_release_dir` 指向同一位置。每条命令成功后再继续。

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

预检核对 Git 提交、构建输入、归档校验和、应用版本、标识、架构、签名完整性和制品指纹。同版本修订的 macOS 构建号必须高于已安装版本。预检还会展开候选并预编译备份验证程序，此时旧应用可以继续运行。

保存成功输出的 `state` 路径。这是本次私有事务目录，保留在仓库忽略的 `artifacts` 下。不要移动目录、改权限或上传回执。执行下面一行后，粘贴 `state` 的完整目录路径并回车，不带 JSON 引号。换终端或重新登录后需重新设置此变量。

```sh
read -r inkstone_upgrade_state
```

### 备份并原位安装

先保存工作，正常退出日常、开发及隔离验收程序。确认 `inkstone_upgrade_state` 属于本次预检，再执行安装。该命令会改变「应用程序」中的 Inkstone。

```sh
python3 scripts/local-upgrade.py apply --state "$inkstone_upgrade_state"
```

工具保存原始资料快照，并在存在时保存系统偏好与 WebKit 界面状态。在单独工作副本上生成 `before-update.inkstone.zip`，校验清单，预演恢复并比对文档身份。随后重新核对资料指纹，原位交换应用 `Contents`，保留应用根目录身份。安装验证失败会尝试换回旧版。成功后状态为 `installed`，应用仍关闭，随后从日常入口启动并验收。

### 处理中断与回退

命令中断后先保持应用关闭，核对 `upgrade.json` 的阶段和提示，在同一事务目录重试相应操作。安装前已建立快照，之后又发生正常编辑时，重新预检并建立新事务。若提示快照、应用身份或指纹不符，先查清原因，保留现有数据与回执。

**只有决定退回旧版时才执行下面的命令。** 先另存升级后的新增和修改内容，正常退出应用，确认变量指向此次安装成功的事务。

```sh
python3 scripts/local-upgrade.py rollback --state "$inkstone_upgrade_state"
```

回退将升级后的资料保留在事务目录的 `return-stage/data`，恢复升级前的应用和配套数据。成功状态为 `rolled-back`。系统偏好与 WebKit 状态只留作备查。凭据配置独立于这份快照和便携备份。切回使用钥匙串的历史版本时，该版本仍沿用原有钥匙串方式。

可单独运行 `python3 scripts/local-upgrade.test.py`，在临时目录验证故障与回退逻辑。模拟测试不涉及真实安装的替换。

## 后续更新约定

1. 从 `/Applications/Inkstone.app` 启动，按上文核对版本、构建、应用标识和进程路径。检查按名称或 Bundle ID 启动时，也应确认打开的是同一位置。
2. 打开原空间的常用笔记、附件和最近会话。用一份练习文档验证保存、正常退出和重新打开。若空间或引用异常，先核对启动入口与「恢复与诊断」，避免重复导入。
3. 确认验收结果及回退材料可用后，再整理多余的程序副本与系统登记。旧程序可压缩归档。请勿以 `.app` 符号链接代替已撤销的入口。发现 Dock 指向临时路径时，从正确的安装位置重新固定应用。

## 较早版本的安装记录

### 本机 v2.6.1 · 构建 10281

[个人任务与日历](DELIVERY-v2.6.1.md)沿用本机资料库。个人任务保存在 `library/catalog.sqlite3` 的 `personal_tasks_v1` 表中，完整便携备份包含这份目录库。单独导出笔记或复制空间文件时，个人任务仍留在原机。文档任务继续保存在原文，手工迁移时保留清单行和相应的进度、计划注释。甘特手动排序属于 WebView 本机偏好，按空间分别保存，迁机后需重新排列。

### 本机 v2.6.0 · 构建 10280

[个人甘特、文档创建与白板](DELIVERY-v2.6.0.md)随本次 Mac 更新一并提供。升级前保留包含原文和引用图片的完整空间备份。新版可读旧白板，新增样式依赖新版编辑器。手工迁移任务需连同原文中的计划注释一起复制。空间外数据仍需单独保存。

### 本机 v2.4.0 · 构建 10278

[四阶段本机交付](DELIVERY-v2.4.0.md)沿用原应用标识。便携备份不含资料目录中的 `studio-v1` 创作缓存，也不含 WebView 暂存的快记、摘录回跳、创作模板与书房摆设。迁移前先将重要作品和快记存入托管空间、导出 MP4，并另存模板文字。

## 旧版安装记录

<a name="v200--构建-10270"></a><a name="v1181--构建-10269"></a><a name="以往版本"></a>
<a name="核对-v120-beta3-构建-10218"></a><a name="核对-v120-beta3-构建-10215"></a><a name="核对-v120-beta3-构建-10214"></a>
<a name="v120-beta3-构建-10213"></a><a name="v120-beta2-构建-10212"></a><a name="v120-beta1-构建-10207"></a>
<a name="2026-11-07-历史整理记录"></a>

旧版操作和当时的验收结果按构建时间倒序收录在[安装历史](LOCAL-INSTALLATION-HISTORY.md)。可直接查阅 [v2.0.0](LOCAL-INSTALLATION-HISTORY.md#v200--构建-10270)、[v1.18.1](LOCAL-INSTALLATION-HISTORY.md#v1181--构建-10269)、[v1.2.0 多次修订](LOCAL-INSTALLATION-HISTORY.md#核对-v120-beta3-构建-10218)和 [2026 年 11 月的副本清理与迁移](LOCAL-INSTALLATION-HISTORY.md#2026-11-07-历史整理记录)。
