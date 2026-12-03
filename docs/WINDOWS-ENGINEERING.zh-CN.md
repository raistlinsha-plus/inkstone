# Windows 工程验证 · v1.6 开发版

目标是让同一份 Inkstone 源码在 Windows x64 原生环境完成一次写作闭环。v1.5 的日常安装和已发布版本记录适用于 Mac。Windows 11 x64 的普通用户交付计划在 v1.6 验收。

## 如何复验

仓库的 `Windows engineering preview` 工作流使用 Windows Server 2025 x64 GitHub 托管运行器。将版本提交到托管仓库后，可由涉及桌面代码的 PR 或手动触发。它依次执行以下操作。

1. 安装项目指定的 Node、npm 与 Rust 工具链，使用 MSVC 目标和 LLVM 编译 SQLite 向量扩展。检查生产桌面与 CLI 的编译，再运行文件路径范围、UTF-8 原子覆盖保存、浏览器链接和空间文件夹目标校验测试。
2. 使用 Windows 平台配置构建一次隔离的 Tauri NSIS 安装包。使用当前测试用户安装，独立的 E2E 标识与配置使测试资料和日常应用分开。
3. 实际启动安装后的应用，通过 WebView2 操作创建中文名笔记、修改内容并保存，再用 Windows 原生关窗请求退出。重新启动后打开同一份笔记核对内容，卸载后再核对资料保留。
4. 记录失败的具体阶段。CI 构建仅用于工程验证，签名和公开安装包另行验收。

也可在有 WebView2 与 Visual Studio C++ 工具的临时 Windows 测试账户上，按 [.github/workflows/windows-engineering.yml](../.github/workflows/windows-engineering.yml) 的步骤复验。脚本会检查测试账户中是否已有 Inkstone E2E 的注册安装或旧资料，并为每次运行创建独立的临时资料库。完成保存、重启、卸载和文件保留核对后会清理本次临时目录。

在实际的 Windows 11 x64 客户端上构建同一份隔离安装包后，运行 `python scripts/windows-smoke.py --require-windows11-x64 --report windows11-x64.json`。脚本在安装前读取 Windows 内核版本、客户端或服务器产品类型，以及操作系统的原生架构。报告同时记录安装包 SHA-256 和每个已完成的阶段。Server 运行器可省略 `--require-windows11-x64`，其报告单独记录为服务器证据。

## 在 Windows 上打开链接和空间文件夹

正文或引用预览中的网页地址交给系统默认浏览器。「打开空间文件夹」会用系统文件管理器打开当前空间对应的本地目录。两个入口都将目标作为独立的 UTF-16 字符串交给 Windows，带空格、中文或符号的路径和带多个参数的链接不会被拼入命令行。网页入口只接受带主机名的 HTTP/HTTPS 链接。文件夹入口通过资料库中的空间 ID 定位并校验目录。

在 Windows 验收机上，可以打开含两个查询参数的 HTTPS 链接，检查默认浏览器地址栏中参数是否完整。再从空间菜单打开文件夹，核对资料所在目录。可以使用含中文及空格的测试账户目录验证路径传递。这两项可见行为仍待 Windows 桌面实测。

## 从只读 CLI 使用桌面资料

Windows 的桌面应用和生产 CLI 均从当前用户的 Roaming AppData 定位同一目录 `local.inkstone.desktop`。在应用设置的「外部工具」中给指定空间创建凭据，再用这一空间的 ID 检索和读取原句。CLI 按空间核对授权，跨空间读取与撤销场景纳入回归。

## 验收边界

本机开发环境为 macOS，当前没有 Windows 虚拟机或 Windows 原生运行记录。工程验证需在上述 Windows 环境执行后再记录通过状态。托管 Windows Server 的自动化也需另补独立 Windows 11 普通用户、微软拼音、显示缩放与实际升级回退的验收。

v1.6.0-beta.1 已接入当前账户的 DPAPI 密钥存储、Windows 图像解码和系统语言 OCR。缺少 HEIC 编解码器时仍保留原件供导出。新增平台模块已交叉编译为 Windows x64 MSVC 库，相应测试已完成类型检查。NSIS 安装、系统编解码器与语言包组合、双向资料迁移和签名分发仍需 Windows 实机验收。
