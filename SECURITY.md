# Security policy

Inkstone is a local application. Only the current source is maintained. There is no security SLA or supported production release line. [Install and verify the signed, notarized Mac app](docs/QUICKSTART.en.md#install-mac).

Do not post a working exploit containing credentials, personal documents or a real backup in a public issue. Use the repository’s GitHub **Security → Report a vulnerability** channel when enabled. Until a private reporting channel is enabled, avoid sending sensitive exploit material through public issues.

Model requests use the endpoint configured by the user. Embedding sends selected text chunks, reranking sends the question and candidate snippets, and generation sends the question and selected evidence. Wiki compilation can send excerpts from the explicitly selected managed documents to the configured chat model. Local-only keyword retrieval makes no model request. On macOS, provider and Brave keys are stored unencrypted in `~/Library/Preferences/local.inkstone.desktop/credentials.json`. Inkstone restricts this file to the current account (0600), keeps its directory private (0700), and excludes it from portable document backups. Software running as this user can read the file. Keys are bound to a purpose and exact service address. An explicit per-service import can read a previously saved Keychain item. Older apps retain their original items. The app checks permissions, scope and source versions independently of document text and model output.

Web search is disabled by default and uses a separate user-configured Brave Search API key. When enabled, the chat model proposes a search using only the current question. The app applies scope and sensitive-pattern checks before sending a public query to Brave. It fetches candidate pages separately over HTTPS and limits destination, redirects, content type, body size and time. A site's publisher can observe the page fetch. The app uses extracted page text for the current answer and records web citation metadata for later inspection. The checks cover defined patterns, so keep confidential details out of questions intended for public search.

Scoped generation can include limited previous questions and enabled presentation preferences. Standalone chat can also send an excerpt of the previous answer as conversational context for editing or follow-ups. Evidence comes from the sources selected or retrieved for the current turn. Companion stories and experience cards stay separate. Conversations, local attachment copies, source records, drafts, Wiki and companion data are stored locally. Backups can include conversation attachments, quoted sources and Wiki state. Treat backups and exports as private files. Deleting content in the app leaves previously exported files and backups intact. The optional companion uses no separate model call.

The app constrains Markdown/structured blocks, renderer frames and chart data. Citation identifiers and numeric presence are checks, not proof of semantic truth. Review AI output before using it. Backups validate paths, hashes and database contents and restore to a new directory for preview.

The [v0.7 readiness assessment](docs/GITHUB-READINESS-v0.7.md) records historical dependency findings for that version. Passing a scanner does not establish absence of vulnerabilities. Development servers listen on loopback; do not expose them to an untrusted network.

## Work archives and corrections

[Library backups](docs/USER-MANUAL.en.md#my-data) can include local Work history or personal templates. Each option defaults to off. The archive is unencrypted and may include goals, replies, quotes and edit details. Keep it private. Restored history is read-only. External jobs, desktop permissions, command logs, reminders, queues and local undo data are excluded. To reuse a template, inspect its instructions before saving a new copy.

Linking an original leaves it unchanged. If you request a model draft for a correction, the displayed service receives the current item and your instructions, including any quote you insert. Check the recipient, source and proposed edit before confirming.

## Mac actions in Work

Review each action by default. Full access is an explicit grant to a local thread. Treat it like giving the selected model a shell with your account privileges. Untrusted pages, documents and tool results can contain malicious instructions. Commands may leave the working directory, change or delete data, start processes, access the network and expose private material. Work history and model replies may contain sensitive information. Revoke access from the title bar or use Control–Option–Command–period to stop. Verify any prior changes and external actions independently. System permissions are managed separately in macOS. External CLI and MCP grants cannot authorize computer tools.
