# Inkstone 4.9.2 · From a conversation to a checked result

[GitHub release v4.9.2](https://github.com/raistlinsha-plus/inkstone/releases/tag/v4.9.2) · Mac build 10356 · [简体中文](DELIVERY-v4.9.2.md) · [Quick start](QUICKSTART.en.md) · [Manual](USER-MANUAL.en.md)

Apple Silicon · macOS 13+ · Ad hoc signed without Apple notarization. Keep the previous app and a verified backup before upgrading.

Give **AI assistant → Work** the original poster and a new venue confirmation. Try this request.

> Compare the poster with the confirmation. List the changes, add a task to revise the poster, put the meeting on my calendar and draft a notice.

Check the evidence and dates. Edit a title, select just the task and event, then confirm. To take the notice into TextEdit, open a new blank document, choose its window and save the text yourself.

- **Chat and Work have separate histories.** Bring a passage from an answer into Work. Return to a document while the assistant checks sources.
- **Choose access per run.** Review changes by default, stay read-only or choose Full access for specific actions. Confirm once in a native dialog and revoke at any time.
- **Connect a local client.** The Mac app includes a CLI and an MCP server. Enable read-only work requests separately for each connection. [Setup guide](EXTERNAL-TOOLS.en.md)
- **Keep planning quiet.** Open Source notices to inspect or dismiss an unreadable calendar block. You can restore a notice later.

![Work review with four proposed outcomes and sample data](assets/v492/work-review-en.png)

*The example uses synthetic data. Results vary by model.*

## Before and after a run

1. Enable a default chat model and optionally test its tools. Your goal, excerpts and selected material can reach that provider and incur charges, including in read-only mode.
2. Attach up to five UTF-8 MD, TXT or CSV files of up to 256 KiB each. Work takes at most the first 12,000 characters per file. Saved space text and pasted passages form a snapshot of up to 64,000 characters. The model budget can shorten long sources further. Put public links in the goal and enable link reading to use them.
3. Read-only work allows up to four model requests and eight tool calls. Other runs allow twelve requests and thirty calls. The model loop is limited to ten minutes. Support depends on the provider. Check conclusions against the cited text.
4. Review up to twelve items, including at most one Markdown report and one TextEdit draft. Personal tasks and events work without a space. Choose a new file for the report. Restart with fresh input if the selected files change.
5. Full access applies only to selected action types for one run. Unexpected types return to review. Pausing or restarting clears approval. Resuming repeats research. Stopping preserves completed work. Check uncertain outcomes before proceeding. Local history includes goals, excerpts and results. Save important outputs separately. Removing a record leaves delivered items in place.
6. TextEdit integration is experimental. It requires macOS Accessibility access and a selected blank TextEdit document. Window selection expires after 60 seconds. Use ⌃⌥⌘. to interrupt or copy the text manually. Inkstone leaves saving and sending to you. It cannot run arbitrary commands. Manage OS permissions in System Settings.
7. Create a connection in Settings → External tools. Save the token when it appears. If work requests are enabled, a client can submit read-only goals for desktop approval and retrieve its own results. Desktop permissions stay separate. Revoke a connection to invalidate its token.
