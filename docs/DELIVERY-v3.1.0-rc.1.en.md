# Inkstone 3.1 release candidate 1

[中文](DELIVERY-v3.1.0-rc.1.md) · [Candidate downloads](https://github.com/raistlinsha-plus/inkstone/releases/tag/v3.1.0-rc.1) · [Stable 3.0.0](https://github.com/raistlinsha-plus/inkstone/releases/tag/v3.0.0) · [User guide](USER-MANUAL.en.md)

**v3.1.0-rc.1, Mac build 10298.** Back up your work before testing. The first three rows are source milestones. The downloadable candidate includes all four stages.

| Version | Build | What to check |
| --- | ---: | --- |
| 3.0.1 | 10295 | Switching notes, switching spaces and quitting recheck edits and composition. Undo clears only matching drafts. Save As makes independent copies of managed attachments. Local property questions work in Chinese and English without a model. |
| 3.0.2 | 10296 | Preview a history match without switching branches. Incomplete replies stay out of direct follow-ups. Scope changes are visible. Unresolved video orders block duplicate submissions. |
| 3.1.0-beta.1 | 10297 | Compare two fictional notices, correct the plan and save a tracked task offline. Resume up to 20 notes per space. Clear or disable positions in Search & resume. |
| 3.1.0-rc.1 | 10298 | Check unsent drafts before continuing another branch. Validate numbered comparisons and corrections against source records. Verify managed drafts in portable upgrade backups. |

## Try it

1. Open **Offline practice · Compare two notices**. Follow Friday’s correction from 14:00 at the lighthouse to 15:30 at the east gate. Check dinner and the deadline, undo the revision, then save the corrected plan with a task. No message is sent.
2. Use Save As on a managed note with an image and reopen the copy. The attachment folder is limited to 1,024 files and 100 MiB. Check missing or changed files before retrying. Remote resources stay remote.
3. Preview an earlier answer. **Continue from here** changes the branch used for follow-ups and default exports. Resolve conflicting drafts first. Excluding memory cards does not redact past answers that already mention those facts.
4. After an uncertain video submission, check the original order and charges. Matching unfinished or undownloaded orders block another submission in this space on this device. Matching uses the service model, prompt, duration, size and reference image. Older records without an image digest are handled conservatively. Only mark an order as absent after confirming that the provider neither accepted nor charged for it. Any new submission still requires confirmation.

## Install and recover

The Apple Silicon DMG targets macOS 13 or later. It is ad hoc signed without Developer ID or Apple notarization. macOS may block it. Download the checksum file alongside the DMG and run `shasum -a 256 -c SHA256SUMS.txt`. Windows remains experimental and source only.

Save work and quit normally. Keep the prior application and its matching full snapshot. Rehearse a portable restore in a separate directory. Keep external originals and credentials separately. Before rolling back, preserve a copy of the upgraded data and export new work. Restore the earlier app and data together.

See the [local retrieval and timing report](../evals/v3.1-rc/README.md). The development set measures evidence selection. Independent answer grading, a two-week trial, clean-machine Mac installation and Windows hardware acceptance remain open. No paid live video generation was performed for this candidate.
