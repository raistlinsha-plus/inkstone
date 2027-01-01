# 将 Inkstone 接入本机 AI 工具

[4.9.6](DELIVERY-v4.9.6.md) 的更新安排与修订旧稿仍在桌面端使用。CLI 与 MCP 不接收电脑授权，无法恢复执行旧工作。

CLI 查询可用 Ctrl+C 中止。MCP 支持按请求 ID 取消，区分 `cancelled`、`timed_out`、`search_failed` 和 `index_not_ready`。外部连接只使用授权文档，不能继承桌面控制权限。

[English](EXTERNAL-TOOLS.en.md) · [中文操作手册](USER-MANUAL.zh-CN.md)

Inkstone 4.9.6 的 Mac 安装包内置 `inkstone-cli`。可以在终端使用它，也可以让支持 MCP 的客户端通过标准输入输出调用它。每个连接只授权一个受管空间。建议为每个工具单独创建连接，先用一篇测试笔记验证。

## 选好授权范围

打开「设置 → 外部工具」。为连接命名并选择空间。可只勾选指定文档，并设置到期时间。整空间授权包含以后就绪的文档，按文档授权不包含之后新增的文档。

| 入口 | 允许的操作 |
| --- | --- |
| 创建只读连接 | 查看连接权限、搜索关键词、读取指定版本的原文片段。索引就绪后，桌面关闭也能查。 |
| 勾选「允许提交只读工作」，再点「创建工作连接」 | 额外允许提交目标、列出、查看和停止本连接的工作。每次新请求都会暂停，等待你在桌面同意。 |

**连接不能操作电脑。** 即使在 Inkstone 内为其他工作开启了授权自动执行，外部请求也无法借用该授权。创建后保存空间 ID 和只展示一次的连接凭据。请勿将模型 API 密钥填入此处。

## 先用终端核对

以下示例使用 macOS 的 zsh。输入连接凭据时终端不回显。若把应用安装在其他位置，请调整路径。

```zsh
cli='/Applications/Inkstone.app/Contents/MacOS/inkstone-cli'
read -r 'INKSTONE_SPACE?空间 ID '
read -rs 'INKSTONE_CLI_TOKEN?连接凭据 '
echo
export INKSTONE_SPACE INKSTONE_CLI_TOKEN
"$cli" status
"$cli" search --query '阅读活动'
```

检查 `result.space` 和 `result.work`。搜索词要换成笔记中出现过的词。选取 `result.results` 里的一个 `ref`，读取原文与行号。原文变更后需要重新搜索。

```zsh
read -r 'REF_ID?搜索结果中的 ref '
"$cli" read --ref "$REF_ID"
```

## 连接 MCP 客户端

在「外部工具 → 接入 CLI 或 MCP」查看配置模板。支持 `mcpServers` 的客户端可参考下方示例。填入自己的空间 ID 和连接凭据，重启客户端或重新加载工具。若客户端有密钥管理功能，优先用它提供环境变量。含真实凭据的配置不要上传、截图或提交到仓库。

```json
{
  "mcpServers": {
    "inkstone": {
      "command": "/Applications/Inkstone.app/Contents/MacOS/inkstone-cli",
      "args": ["mcp"],
      "env": {
        "INKSTONE_SPACE": "<space-id>",
        "INKSTONE_CLI_TOKEN": "<token>"
      }
    }
  }
}
```

在客户端让助手「用 Inkstone 搜索阅读活动，读取第一条匹配原文，列出标题和行号」。对照原文检查结果。设置中的授权列表只能证明已经授权，配对是否成功以实际调用为准。

| CLI 命令 | MCP 工具 | MCP 参数 |
| --- | --- | --- |
| `status` | `inkstone_status` | 无 |
| `search --query …` | `inkstone_search` | `query` |
| `read --ref …` | `inkstone_read` | `ref` |
| `work templates` | `inkstone_work_templates` | — |
| `work create --goal … [--template ID] [--request-id KEY]` | `inkstone_work_create` | `goal`, `template?`, `requestId?` |
| `work list` | `inkstone_work_list` | 无 |
| `work get --id …` | `inkstone_work_get` | `id` |
| `work stop --id …` | `inkstone_work_stop` | `id` |

只读连接列出前三项。工作连接列出全部八项。MCP 从环境变量读取空间和凭据，工具参数不能改选空间。进程只使用本机 stdio，不监听网络端口。协议采用 [MCP 2025-11-25 的初始化流程](https://modelcontextprotocol.io/specification/2025-11-25/basic/lifecycle)、[stdio 传输](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports)和[工具调用](https://modelcontextprotocol.io/specification/2025-11-25/server/tools)，输入模式采用 JSON Schema 2020-12。每条消息限 256 KiB，单次连接最多处理 65,536 个带唯一 ID 的请求。工具执行错误标记为 `isError`。

协商支持 2025-11-25、[2025-06-18](https://modelcontextprotocol.io/specification/2025-06-18/server/tools)、[2025-03-26](https://modelcontextprotocol.io/specification/2025-03-26/basic) 和 [2024-11-05](https://modelcontextprotocol.io/specification/2024-11-05/server/tools)。收到未知版本时，服务器提出 2025-11-25。所有版本都返回 JSON 文本，2025-06-18 和 2025-11-25 还提供 `structuredContent`。仅 2025-03-26 接收批量消息，每批上限 32 项，初始化需单独发送。

## 提交一项工作

```zsh
"$cli" work create --goal '根据阅读活动笔记列出三项待确认的问题'
"$cli" work list
read -r 'WORK_ID?返回的工作 ID '
"$cli" work get --id "$WORK_ID"
```

新请求返回 `paused` 和 `requiresApproval: true`。在 Inkstone 的「工作」里检查连接和目标。选择继续后，默认模型会收到目标和这个连接可读取的匹配片段。完成后再次运行 `work get` 查看结果和来源。若提交过程中断开连接，先用 `work list` 核对，避免重复创建。要取消待确认或执行中的工作，运行 `"$cli" work stop --id "$WORK_ID"`。关闭终端或断开 MCP 不会自动取消已提交的工作。

## 结果与排查

常规命令兼容 `--space SPACE_ID` 和 `--json`。成功时退出码为 0，标准输出包含 `protocolVersion: 1`、`space` 和 `result`。本机 BM25 搜索最多返回 12 条结果，每段最多 40 行、2,400 个字符。核对 `evidence: true` 的片段与 `truncated` 标记。`candidates_only` 表示仅有线索，`no_results` 表示没有命中。引用包含文档版本及行区间。

失败时退出码为 1，标准错误包含 JSON 错误码。`denied` 时请核对空间、凭据、工作权限和连接状态。`stale_reference` 时重新搜索。`reference_unavailable` 时检查文档是否仍在授权空间。`index_not_ready` 或 `upgrade_required` 时回桌面准备或升级索引。`temporarily_busy` 时稍后再试。

终端用完可运行 `unset INKSTONE_SPACE INKSTONE_CLI_TOKEN`。在「外部工具」撤销连接后，后续访问将被拒绝，包括仍在运行的 MCP 客户端。撤销无法收回已复制的材料或已发送给模型的内容。请核对外部工具自己的存储和传输设置。便携备份恢复到新设备后需重新配对。

## 源码构建与 Windows 工程预览

从仓库根目录运行以下命令。Cargo 默认输出位于 `src-tauri/target/release/inkstone-cli`。

```sh
cargo build --locked --release --manifest-path src-tauri/Cargo.toml -p inkstone-cli
```

Windows 桌面端及正式配置的 CLI 使用当前用户的 `%APPDATA%/local.inkstone.desktop`。在 PowerShell 中完成上述构建后可用下列命令验证连接。

```powershell
$cli = '.\src-tauri\target\release\inkstone-cli.exe'
$env:INKSTONE_SPACE = Read-Host '空间 ID'
$env:INKSTONE_CLI_TOKEN = [System.Net.NetworkCredential]::new('', (Read-Host '连接凭据' -AsSecureString)).Password
& $cli status
& $cli search --query '阅读活动'
Remove-Item Env:INKSTONE_CLI_TOKEN, Env:INKSTONE_SPACE
```

## 用同一个请求编号重试

工作连接可用内置模板和明确分享的模板。先运行以下命令。第二条可原样重发，桌面仍只有一条工作。更换目标或模板时请换编号，否则返回 `request_conflict`。凭据到期后请重新连接。

```zsh
"$cli" work templates
"$cli" work create --template check --request-id reading-01 --goal "Check the venue"
```

[只读实验脚本](../examples/work/evidence.py) 可分别读取公开 GitHub 发布表前两页或用已配置的本机 MCP 搜索。结果只输出到终端，请检查后再决定是否贴到工作里。

## 本地多跳检索

沿用当前连接的可读范围。检索不调用重排服务或聊天模型，不能操作电脑。

```sh
"$cli" deep_search --query "展览为什么改期"
```

MCP `inkstone_deep_search` · `{"query":"INC-047"}`

返回 `mode=bridges`，可从 `via` 找到检索线索，按 `ref` 读取对应版本原文。
