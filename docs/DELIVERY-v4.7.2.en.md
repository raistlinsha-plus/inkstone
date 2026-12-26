# Inkstone 4.7.2 · AI chat, Gantt and public links

This Apple Silicon build is ad hoc signed and has no Apple notarization. [Download 4.7.2](https://github.com/raistlinsha-plus/inkstone/releases/tag/v4.7.2)

**Stable Mac version 4.7.2 · Build 10352** · [中文](DELIVERY-v4.7.2.md) · [4.7 user guide](DELIVERY-v4.7.0.en.md)

[Install](QUICKSTART.en.md#install-mac) · [All features](PRODUCT.en.md) · [Manual](USER-MANUAL.en.md) · [Project history](HISTORY.md)

## What's included since 4.0.0

The first public update since 4.0 brings the local study tools together. Open a folder of notes, mark a passage and write a comment, then return to the original when you draft. Choose the material that a model can see. Keep an export you can read outside Inkstone.

- **Editing and capture.** Insert images and compact tables, edit mind map nodes and retry a failed open without recreating a saved note.
- **Desk and reading.** Return to recent work, save quotes with their source, focus with F8 or collect references in an optional desk group. [Study guide](DELIVERY-v4.6.0.en.md)
- **Writing and recovery.** Check a selection diff or draft from one to five notes. Inspect an older draft alongside the file on disk. Keep a copy before making a choice. [Recovery guide](DELIVERY-v4.7.0.en.md)
- **Data.** Check a backup ZIP, rehearse a restore, or export a space with its attachments for another editor.

![Six tasks for a weekend photo walk in Gantt view](assets/v472/gantt-en.png)

## Edit questions and organize conversations

- Open the menu at the end of a conversation row to rename or delete that conversation. Review the affected items before confirming deletion. Archive a conversation to hide it while keeping it available.
- Choose **Edit question** beside a question, revise it and resend. The new turn branches from the same parent. Switch back to see the original answer and its follow-ups. Use Escape to cancel.
- Mermaid flowcharts in answers can use common line break tags. Active markup, external resources, callbacks and configuration directives remain restricted.

## Reschedule in Tasks → Gantt

Drag the center of a bar to move the plan, including a one-day plan. Drag either end to change its first or last day. Check the date preview, then release to save or press Escape to cancel. Use Undo to restore the last saved change. Click the bar to edit exact dates.

- Drag empty space in a planned row to pan the day, week or month view. Choose Today to return. In an unplanned row, drag to create a plan or click for a single day.
- Drag the grip at the start of a row or focus it and press Up or Down to reorder siblings.
- Focus a bar and use Left or Right to move one day. Hold Option to change the start or Shift to change the end. Press Enter to apply or Escape to cancel.

Document tasks save to the original document. Personal tasks save locally. Due dates, execution slots and follow-ups stay unchanged. If the original changed or IDs conflict, refresh and check the task.

## Read a public page in AI chat

Paste up to three explicit public HTTPS links into your question. Separate each address with a space. Try asking about https://github.com/raistlinsha-plus/inkstone and its intended audience.

1. Check the hostnames above the input. Preview is local. Turn off Read links to prevent fetching this turn. Space restrictions still apply.
2. On send, Inkstone reads the pages and passes selected excerpts and the question to your configured chat model. You don't need a Brave key to read a link. Model service charges may apply.
3. Expand Pages read to inspect retrieved sources. Choose an entry to view its details and optionally visit the original. Check the destinations before regenerating an answer.

For public GitHub repository homepages, Inkstone also uses api.github.com for repository details, README and top-level entries. Provide source files separately for implementation review. Long pages can be excerpted. Check warnings for missing material.

Reading supports public static text. It does not follow redirects, execute scripts, use browser login sessions or crawl links inside pages. Avoid credentials, signed URLs and private addresses. If a page is unavailable, paste the final public address or the relevant text.
