# Inkstone 4.7.1 · Gantt and link reading

This Apple Silicon build is ad hoc signed and has no Apple notarization. [Public download 4.0.0](https://github.com/raistlinsha-plus/inkstone/releases/tag/v4.0.0)

**Local Mac version 4.7.1 · Build 10351** · [中文](DELIVERY-v4.7.1.md) · [4.7 user guide](DELIVERY-v4.7.0.en.md)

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
