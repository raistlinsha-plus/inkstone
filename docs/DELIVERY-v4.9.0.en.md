# Inkstone 4.9.0 · From book to working note

[GitHub release v4.9.0](https://github.com/raistlinsha-plus/inkstone/releases/tag/v4.9.0) · Mac build 10354 · [简体中文](DELIVERY-v4.9.0.md) · [Quick start](QUICKSTART.en.md) · [Manual](USER-MANUAL.en.md)

Apple Silicon, macOS 13 or later. The app is ad hoc signed without Apple notarization. macOS may block the first launch. Keep the earlier application and a verified full backup. Windows remains experimental and source only.

## Read and reuse a passage

Open the book shelf from Documents and choose an unencrypted, reflowable EPUB. Opening a book records its path and your reading progress. Choose Import copy to include a copy in library backups. Keep the original. You can read offline. Follow the contents, adjust text size and bookmark a chapter. Select a passage to highlight it, add a thought or create a knowledge card for a report. Return from the shelf and follow the annotation back to its context. Export reading notes as Markdown.

To ask a model, inspect the passage or chapter text before sending. Only share material you have permission to send. The selected service may charge for requests. The reader reflows text and supports common static images and internal links. Encrypted resources, scripts, remote assets and exact fixed layouts are outside its scope. Invalid or oversized archives can be rejected.

## Compare drafts

Open a document and choose a second text from the same workspace. Each pane has its own editing and save state. Drag the divider or focus it and use the arrow keys. Double-click to reset the width. Narrow windows switch to tabs. Collapse a pane to return later, or close it to save first.

A second view of the same text is a read-only mirror. A detached window holds a read-only snapshot up to 4 MiB and stays at the captured version. To edit an external file in place, use Open file on the title bar and save manually with ⌘S. If another app changed the original, save a copy and compare before continuing.

## Plan across spaces

Fresh layouts group Documents, Assistant and Plan on the rail. More lets you show Tasks and Calendar separately. Create personal tasks and events without picking a space. Filter by source, then switch between list, board, Gantt and calendar. Document tasks retain their original source. An unavailable or changed original can block edits. Moving a Gantt bar preserves the deadline and scheduled execution time.

## Ask the assistant to find evidence

Dock a general conversation beside an open document and expand it again without resending the question. For an actionable summary, open Take action and choose one to five saved texts in one space.

1. Give a goal. For tool selection the model receives the goal and source count. Local tools look for terms, corrections, actions, constraints, cards or passages. Manual selection remains available if the service cannot return a supported plan.
2. Check the exact lines, model and destination before sending evidence. Watch for cancellations, conditions and corrections. A real quote can still be misinterpreted.
3. Proposed tasks start unchecked. Select the right ones and review the changes to a single destination before saving. Recheck changed sources. Use recent history to undo an unchanged result.
4. Minimize the review and return to it later. Optional companions can show its status. Disabling them leaves the workflow intact.

A plan allows up to four model requests, six read-tool selections, sixteen evidence lines and eight accepted items. Tools cannot run arbitrary commands or publish results on their own.

## Upgrade and rollback

Download the DMG and `SHA256SUMS.txt` from the same release. Run `shasum -a 256 -c SHA256SUMS.txt` in the download folder. Quit the old app before replacing it. Check your documents, plans and reading history. For a rollback, preserve any new work separately and restore the old app together with its matching pre-upgrade backup. See [known limitations](KNOWN-LIMITATIONS.md).
