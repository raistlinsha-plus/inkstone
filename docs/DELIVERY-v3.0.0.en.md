# Inkstone 3.0 · Pick up where you left off

[中文](DELIVERY-v3.0.0.md) · [Install](QUICKSTART.en.md) · [Download and verify](https://github.com/raistlinsha-plus/inkstone/releases/tag/v3.0.0)

**v3.0.0 · build 10294** brings local writing, chat, planning and creative work together. You can start offline. Connect your own provider for AI. Selected content can leave the device and providers may charge for requests.

## Write, then check the plan

Start with a table of locations and a checklist of camera gear. Use the insert menu for charts, math or a Mermaid diagram. Switch between source and visual editing without moving the note to another app.

![Markdown editor and content blocks](assets/v3/demo-en-editor.png)

Attach the plan and a later notice. Ask when to meet and open the cited passage to check whether the sunset shoot moved too. Screenshots use fictional examples.

![Compare the two notices in chat](assets/v3/demo-en-qa.png)

## Make a weekend plan

1. Write a Markdown note with headings for travel, the beach and the journey home. Open an outline map. Review changes to headings and source lines before updating the map. Above 500 nodes, browse read-only groups and export the current group.
2. Put your itinerary on the whiteboard. Lock positions, move an elbow in a connector, or collapse a frame. Return to the previous viewport and valid selection.
3. Use **Search & resume** to return to recent answers, notes, personal tasks and creations. Hide recent activity if you prefer. Personal tasks are global. Pick Tasks or Calendar as a startup view.
4. Schedule a series of 2–52 occurrences. Adjust one, this and later occurrences, or the full series. Check exceptions before committing. Weekdays mean Monday to Friday.

![A weekend on the whiteboard](assets/v3/demo-en-board.png)

## Edit and verify

- Edit UTF-8 text up to 32 MiB per file. Batch import, chunk trials and indexing have separate 32 MiB text budgets and additional limits. Eligible text files above 32 MiB through 100 MiB in local folders open read-only in 128 KiB pages. Model context has its own limit.
- Compare your draft, the common base and external edits. Without a base or above 1.5 million characters or 40,000 lines, choose between whole versions. Keep a copy before resolving a conflict.
- Correct saved context, exclude it for a turn, or start a temporary chat. A temporary chat still contacts your provider.
- Review a space in batches. Before synthesizing results, Inkstone rechecks the branch, scope, exclusions, source versions and evidence. Over 32 passages or the request budget, use the local batch overview. Check for unread documents.
- Ask the property table about a field, month, conflict or missing value and inspect the local filters. Save up to 40 trial questions locally for one document and compare the top five matches.

![Review the map against the text](assets/v3/demo-en-review.png)

## Plan a short film

Open **Image & video → Shots**. Save one storyboard per space with up to 48 shots. Choose a frame from local creations, adjust duration and orientation, duplicate or move shots, and undo the last structural change. Export a handoff ZIP with JSON and the selected frames, up to 256 MiB of images. Back it up separately. There is no direct ZIP reimport. Confirm each generation in Video. Inspect matching unfinished jobs first. Check your provider's billing if a submission is uncertain. Video remains experimental.

## Choose a companion

Motuan keeps the original chunky pixels. Aji now shares that style. Each has a little story in the study. Aji unlocks after seven active days. Choose quiet company or turn pets off.

| Motuan at the window | Aji by lamplight |
| --- | --- |
| ![Motuan](assets/v3/study-motuan.png) | ![Aji](assets/v3/study-aji.png) |

## From Beta 1 to 3.0.0

This release carries forward the Beta 1 features and fixes citation line ranges and source labels in the English interface. The editor, chat and companion screenshots use the shipped components. The [Beta 1 release](https://github.com/raistlinsha-plus/inkstone/releases/tag/v3.0.0-beta.1) remains available. The live video trial returned an authentication error. Verify your provider settings before placing a paid order.

## Before upgrading

Save your work and verify your backup. Export studio work and shot lists separately. Keep new files before restoring a matching pre-upgrade copy. The Apple Silicon macOS 13+ build uses an ad hoc signature without Apple notarization. macOS may block it. Windows is experimental source only.

Regression fixtures cover 32 MiB text, 100 MiB page boundaries, 1,000 map nodes and 300 board items. A live model checked corrections across two batches of 13 fictional notices. This is a small functional test. Long-term user studies, end-to-end latency in 10,000-note spaces and live video generation remain unverified. [Send feedback](https://github.com/raistlinsha-plus/inkstone/discussions) with sanitized examples.
