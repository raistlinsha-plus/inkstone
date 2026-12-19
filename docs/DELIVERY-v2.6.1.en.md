# Inkstone v2.6.1 · Local Mac build

December 16, 2026 · Build 10281 · [简体中文](DELIVERY-v2.6.1.md) · [User guide](USER-MANUAL.en.md) · [Architecture](PUBLIC-ARCHITECTURE.md)

After the [2.6.0 photo walk](DELIVERY-v2.6.0.en.md), try adding a personal errand and planning it alongside tasks from your notes. The public source release and Mac preview remain at [v2.0.4](DELIVERY-v2.0.4.en.md).

## Capture an errand

1. Open **Tasks → Personal tasks**, enter “Pick up the prints” and press Return. The task stays on this Mac and follows you across spaces. **All tasks** also includes tasks from documents in the current space.
2. To keep “Sort the route photos” in a note, type the title under **All tasks** and choose the note under **Save to** before adding it. Existing document tasks keep their source links.
3. Move a card from **Not started** to **In progress** and then **Completed**, or choose its status in the details panel. Waiting for a reply and follow-up dates are independent. Existing checked tasks remain completed. Unchecked tasks without progress records start in **Not started**.
4. Check the source above the title. **Delete task** removes a personal task. **Stop tracking** keeps the checklist text in a document.

## Change the plan from Gantt or Calendar

| Goal | Steps |
| --- | --- |
| Set aside one day | In **Tasks → Gantt**, click a day on the empty track for “Pick up the prints”. |
| Leave three days to sort photos | Drag from Friday to Sunday on an empty track, or start on Sunday and drag back. Both dates count. Drag a bar to shift it or either end to resize it. Press Esc during a drag to cancel. |
| Put pickup first | Drag the row grip across the **Unplanned** divider or focus the grip and press ↑ or ↓. Choosing **By date** or **By name** in Gantt clears manual order. |
| Check for conflicts | Click a date heading in Gantt or use **Calendar** at the bottom. In the space calendar, drag an unfinished task’s all-day plan in month or week view. Click **Gantt** to return to the current date. Embedded calendars are read-only. |
| Enter a precise date | Click the calendar icon or press ↓ in the date field. Use the arrow keys to move by day or week, Page Up / Page Down to change month and Esc to close. Type `YYYY-MM-DD` directly and add `HH:mm` for a time. Optional dates can be cleared. |

Moving a plan leaves the due date, follow-up date and time slot intact. If a plan is missing, check the date range, task visibility and filters. Resolve conflicting plan markers in the source note before moving the plan.

Week and month share a header divider and a highlight for today. The divider extends across the time column in week view. In month view, weekday labels line up with date cells.

## Edit whiteboard text in place

Double-click a note or shape. The caret follows the original text alignment. Return adds a line and ⌘ Enter or a click outside finishes editing. Return still accepts an input method candidate. Mind map nodes, quick search and the image picker also use a single focus treatment.

The board toolbar keeps text questions, visual questions and PNG export together. These actions use the selection or the full board when nothing is selected. For **Ask about this document** or **Save**, open **… → File actions** in the header. ⌘ S still saves. Source and split views keep the document controls in the header.

## Storage and checks

- Personal tasks live in the local SQLite catalog. A [full portable backup](LOCAL-INSTALLATION.md) includes the catalog. Copying a note alone leaves personal tasks behind. Gantt remembers manual row order per space on this device.
- Personal tasks stay out of the space document index. **Save and break down with AI** prepares an editable draft with the task title and any dates. Review it before sending.
- Switch spaces and check that the personal task appears once while note tasks follow their space. Restart to check progress, dates and the order for each space. Calendar opens while data loads in the background. Let the refresh finish before comparing totals.
