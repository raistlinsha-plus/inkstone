# Inkstone v2.6.0 · Local Mac build

December 16, 2026 · Build 10280 · [简体中文](DELIVERY-v2.6.0.md) · [User guide](USER-MANUAL.en.md) · [Architecture](PUBLIC-ARCHITECTURE.md)

One update from [v2.4.0](DELIVERY-v2.4.0.en.md) includes personal Gantt planning from phase 2.5 and document creation and whiteboard changes from phase 2.6. The public source release and Mac preview remain at [v2.0.4](DELIVERY-v2.0.4.en.md).

## Plan a weekend photo walk

### Start in the right folder

1. Open Documents and click the current space name to switch, create or rename a space. Browse to the destination folder.
2. Click **New** and check the destination. Create a folder called “Photo walk”. Inside it, create a document called “Checklist” and a whiteboard called “Route”. Use **Create in** to change the destination before saving.
3. Use **Paste as document** for copied text and **Import** for existing files. Regular documents support Markdown, text, MMD and JSON. The dedicated mind map and whiteboard options supply the respective `.mindmap.md` and `.board.md` suffixes.

### Draw a decision

In “Route”, start with the **Flowchart** template. Rename the diamond “Raining?” and its branches “Indoor gallery” and “Riverside”. Try **Mind map** and **Brainstorm** for looser arrangements. The board template uses movable shapes. For a separate mind map file, use **New** in the sidebar.

| Goal | Action |
| --- | --- |
| Jot down an idea | Double-click empty space for a sticky note. Double-click a shape to edit, then press ⌘ Enter. Adjust type size, weight, alignment, fill and border. |
| Connect two steps | Drag from a side of a selected shape to another item. Select the line to change its path, arrows and dashes. Move a shape to check its endpoints and label. |
| Tidy a branch | Drag a marquee from empty space. Watch the guides while moving. Align the selection or distribute three or more items. Press ⌘ D or hold ⌥ and drag to duplicate with internal links. |
| Navigate a large board | Hold Space and drag to pan. Pinch or use ⌘ and the wheel to zoom. ⇧ 1 fits the board and ⇧ 2 fits a selection. Toggle the minimap to see where you are. |
| Consult a source | Drag in a document from the sidebar or use **Add from space** to pick an excerpt. Select the relevant cards before asking a question or exporting a PNG. |

**Check the scope before sending.** An empty selection uses the entire board. Selecting one link includes its endpoints and the links between them. Text questions put the card text and relationships in a draft. **Ask about image** generates a local JPEG preview. **Confirm and send** submits the picture and question to the configured vision service. You can keep the reply as a card. PNG export works offline.

### Schedule the preparation

Create a tracked task called “Check camera gear” in “Checklist”. Under **Tasks → Gantt**, drag across two days in its **Unplanned** row. Drag the middle of the bar to move it or either end to resize it. Press Esc during a drag to cancel. You can also enter dates or clear them in the task form.

Switch between day, week and month scales. Click a date to check it on the calendar. A Friday to Saturday plan covers two full days. Add a Thursday follow-up, Saturday morning time slot and Sunday due date. Clearing the plan leaves these three dates intact. List, board, Gantt and calendar all refer to the same task in the note.

## Files, upgrades and limits

- **Plans** use inclusive local dates. A top-level single-line Markdown comment `<!--inkstone-plan:v1 TASK_ID START END-->` matches the existing task ID. Use `YYYY-MM-DD` dates. Keep the corresponding comment with the task when manually moving it to another document. Check the source if IDs or plans repeat or dates are invalid. Dependency scheduling and critical paths are outside the scope of this personal view.
- **Whiteboards** retain version 1 Markdown text and the `~~~inkstone-board` layout block. Optional fields store shapes, typography, connection sides and line styles. Existing boards open in the new version. Save a copy before editing a new board in an older build. Linked documents and photos must travel separately from the Markdown file.
- **Exports** recalculate routes within the selected graph. The longest side is capped at 4096 pixels for PNG and 2048 for the vision preview. Check references if a photo fails to load. Dense paths may still cross and text may clip in small shapes. Enlarge cards, change connection sides or export smaller sections as needed.

## Checks to repeat

1. Create a document, whiteboard and mind map inside a subfolder. Verify the paths and suffixes. Cancel once and check that no extra empty file appears.
2. Add a diamond and two connected cards to an older board. Duplicate the group and move only the copy. Reopen, inspect the endpoints, then export one group and check that the other group's text and pictures are absent.
3. Plan across a month boundary. Change just the due date, then clear the plan. Compare the source, board, calendar and iCalendar export. An all-day iCalendar event ends on the first excluded day.
4. See [board tests](../src/board/board.test.ts), [geometry tests](../src/board/geometry.test.ts), [task round trips](../src/content/tasks.test.ts) and [timeline tests](../src/tasks/TaskTimeline.test.tsx). Verify live service compatibility separately with the selected model.

[Earlier local build](DELIVERY-v2.4.0.en.md) · [Changelog](../CHANGELOG.md) · [Roadmap](ROADMAP.md)
