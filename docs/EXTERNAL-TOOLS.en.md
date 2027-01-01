# Connect a local assistant to Inkstone

[简体中文](EXTERNAL-TOOLS.zh-CN.md) · [Desktop guide](USER-MANUAL.en.md)

Inkstone 4.9.6 for Mac includes `inkstone-cli`. You can run it from a terminal or connect an MCP client over standard input and output. Each connection grants access to one managed space. Start with a test note and create separate credentials for each client.

In [4.9.6](DELIVERY-v4.9.6.en.md), press Ctrl+C to interrupt a CLI search or cancel an individual MCP request by ID. Check for `cancelled`, `timed_out`, `search_failed` or `index_not_ready`. Linking and correcting an original stays in the desktop app. External clients cannot resume work from an archive.

## Choose what to share

Open **Settings → External tools**. Name the connection, choose its space and optionally set an expiry. Whole-space access includes future documents. A selection of specific documents stays limited to those IDs.

| Choose | What the tool can do |
| --- | --- |
| **Create read-only connection** | Check permissions, search by keyword and read versioned excerpts. Search works with the desktop app closed once the index is ready. |
| **Allow read-only work requests**, then **Create work connection** | Also submit a goal and list, inspect or stop requests from this connection. Each new request waits for your approval in the desktop app. |

**External tools have no computer control through this connection.** Even automation for another Inkstone job stays separate. Save the space ID and the credential shown once after creation. Keep model API keys separate.

## Check the connection from Terminal

These examples use zsh on macOS. The credential prompt hides typed characters. Adjust the path if you installed Inkstone elsewhere.

```zsh
cli='/Applications/Inkstone.app/Contents/MacOS/inkstone-cli'
read -r 'INKSTONE_SPACE?Space ID '
read -rs 'INKSTONE_CLI_TOKEN?Connection credential '
echo
export INKSTONE_SPACE INKSTONE_CLI_TOKEN
"$cli" status
"$cli" search --query 'reading activity'
```

Check `result.space` and `result.work`. Replace the sample search with words from your note. Copy one `ref` from `result.results` and check the original text and line numbers. If the note changed, search again for a current reference.

```zsh
read -r 'REF_ID?ref from search result '
"$cli" read --ref "$REF_ID"
```

## Set up an MCP client

Open **External tools → Connect CLI or MCP** for a configuration template. The example below works with clients using the `mcpServers` format. Replace the placeholders with the space ID and the connection credential, then reload the tools or restart the client. Prefer the client's secret manager for environment variables when available. Keep credentials out of repositories, uploads and screenshots.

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

Ask your client to “Search Inkstone for reading activity, read the first matching excerpt, and give me the title and line numbers.” Compare the answer with your note. The desktop grants list shows authorization. A successful call confirms pairing.

| CLI command | MCP tool | MCP argument |
| --- | --- | --- |
| `status` | `inkstone_status` | None |
| `search --query …` | `inkstone_search` | `query` |
| `read --ref …` | `inkstone_read` | `ref` |
| `work templates` | `inkstone_work_templates` | — |
| `work create --goal … [--template ID] [--request-id KEY]` | `inkstone_work_create` | `goal`, `template?`, `requestId?` |
| `work list` | `inkstone_work_list` | None |
| `work get --id …` | `inkstone_work_get` | `id` |
| `work stop --id …` | `inkstone_work_stop` | `id` |

Read-only connections list the first three tools. Work connections list all eight. MCP uses the configured space and credential from the environment. Tool arguments cannot override them. The process listens only on stdio and opens no network port. It follows MCP 2025-11-25 [initialization](https://modelcontextprotocol.io/specification/2025-11-25/basic/lifecycle), [stdio transport](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports) and [tool calls](https://modelcontextprotocol.io/specification/2025-11-25/server/tools), with JSON Schema 2020-12 input schemas. The input limit is 256 KiB per message and 65,536 requests with unique IDs per session. Tool execution errors set `isError`.

The server negotiates 2025-11-25, [2025-06-18](https://modelcontextprotocol.io/specification/2025-06-18/server/tools), [2025-03-26](https://modelcontextprotocol.io/specification/2025-03-26/basic) and [2024-11-05](https://modelcontextprotocol.io/specification/2024-11-05/server/tools). It proposes 2025-11-25 for unknown versions. All versions receive JSON text. The two newest versions also receive `structuredContent`. Only 2025-03-26 accepts batches, with up to 32 messages per batch. Send initialization separately.

## Submit work for desktop approval

```zsh
"$cli" work create --goal 'List three open questions from the reading activity notes'
"$cli" work list
read -r 'WORK_ID?Returned work ID '
"$cli" work get --id "$WORK_ID"
```

A new request returns `paused` and `requiresApproval: true`. Open **Work** in Inkstone and check the connection and goal. Continuing sends the goal and matching excerpts available to this connection to your default model. Run `work get` again after completion for the answer and sources. If the connection drops during submission, check `work list` before retrying to avoid duplicate requests.

To cancel a pending or running request, run `"$cli" work stop --id "$WORK_ID"`. Closing the terminal or disconnecting MCP leaves existing requests in place.

## Results and troubleshooting

Regular commands still accept `--space SPACE_ID` and `--json`. A successful command exits with status 0 and prints JSON with `protocolVersion: 1`, `space` and `result`. Local BM25 search returns up to 12 hits. Each excerpt has a document version and line range and contains up to 40 lines and 2,400 characters. Inspect passages marked `evidence: true` and check `truncated`. Treat `candidates_only` as leads. For `no_results`, check indexing and try different keywords.

A failed command exits with status 1 and writes JSON to standard error. For `denied`, check the credential, space, work permission and revocation status. For `stale_reference`, search again. For `reference_unavailable`, check that the document is still available. For `index_not_ready` or `upgrade_required`, open Inkstone to prepare the index. For `temporarily_busy`, retry later.

Run `unset INKSTONE_SPACE INKSTONE_CLI_TOKEN` when finished. Revoke a connection in **External tools** to block future calls, including calls from an active MCP client. Revocation cannot recall material already copied or sent to a model. Check how each external tool stores and transmits data. After restoring a portable backup on a new computer, create new connections.

## Source builds and Windows engineering preview

From the repository root, run the command below. Cargo's default Mac output is `src-tauri/target/release/inkstone-cli`.

```sh
cargo build --locked --release --manifest-path src-tauri/Cargo.toml -p inkstone-cli
```

On Windows, the desktop app and production CLI share the current user's library under `%APPDATA%/local.inkstone.desktop`. After building, verify the connection in PowerShell.

```powershell
$cli = '.\src-tauri\target\release\inkstone-cli.exe'
$env:INKSTONE_SPACE = Read-Host 'Space ID'
$env:INKSTONE_CLI_TOKEN = [System.Net.NetworkCredential]::new('', (Read-Host 'Connection credential' -AsSecureString)).Password
& $cli status
& $cli search --query 'reading activity'
Remove-Item Env:INKSTONE_CLI_TOKEN, Env:INKSTONE_SPACE
```

## Retry with one request ID

Work connections can use built-in and explicitly shared templates. Repeating the second command returns the same work record. Changing the goal or template under the same ID returns `request_conflict`. Create a new connection after expiry.

```zsh
"$cli" work templates
"$cli" work create --template check --request-id reading-01 --goal "Check the venue"
```

The [read-only example](../examples/work/evidence.py) reads two pages of public GitHub releases or queries a configured local MCP connection. Review the terminal output before pasting an excerpt into Work.

## Local multi-hop search

Search stays within the current connection’s scope. It uses no model, reranker or computer actions.

```sh
"$cli" deep_search --query "Why was the exhibition postponed?"
```

MCP `inkstone_deep_search` · `{"query":"INC-047"}`

Check `mode=bridges`, follow `via` and use `ref` to read the corresponding revision.
