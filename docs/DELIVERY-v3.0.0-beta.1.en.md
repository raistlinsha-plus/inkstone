# Inkstone 3.0 Beta 1 · Pick up where you left off

[中文](DELIVERY-v3.0.0-beta.1.md) · [Install](QUICKSTART.en.md) · [Download and verify](https://github.com/raistlinsha-plus/inkstone/releases/tag/v3.0.0-beta.1)

**v3.0.0-beta.1 · build 10293** brings local writing, chat, planning and creative work together. You can start offline. Connect your own provider for AI. Selected content can leave the device and providers may charge for requests.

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

![Motuan and Aji](assets/v3/companions.png)

## Before upgrading

Save your work and verify your backup. Export studio work and shot lists separately. Keep new files before restoring a matching pre-upgrade copy. The Apple Silicon macOS 13+ build uses an ad hoc signature without Apple notarization. macOS may block it. Windows is experimental source only.

Regression fixtures cover 32 MiB text, 100 MiB page boundaries, 1,000 map nodes and 300 board items. A live model checked corrections across two batches of 13 fictional notices. This is a small functional test. Long-term user studies, end-to-end latency in 10,000-note spaces and live video generation remain unverified. [Send feedback](https://github.com/raistlinsha-plus/inkstone/discussions) with sanitized examples.
