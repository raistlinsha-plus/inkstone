# Inkstone v2.0.0 · From a question to a scheduled task

13 December 2026 · Build 10270 · Apple Silicon Mac

**Public release candidate.** Chat quality and image reliability are still below the targets for a stable release. Choose the [v2.0.0 source and checksum](https://github.com/raistlinsha-plus/inkstone/releases/tag/v2.0.0) or the separate [Mac test DMG](https://github.com/raistlinsha-plus/inkstone/releases/tag/v2.0.0-macos-preview.1). [v1.11.3](https://github.com/raistlinsha-plus/inkstone/releases/tag/v1.11.3) remains the stable source release.

[中文说明与验证](DELIVERY-v2.0.0.md) · [Getting started](QUICKSTART.en.md) · [Desktop guide](USER-MANUAL.en.md)

## Try the workbench with two notes

Import the [workshop announcement and correction](../examples/v1.18-workbench/README.md) into one space. These fictional notes deliberately give different times.

1. **Ask an everyday question.** New installations open in AI chat. Connect your own chat service. In the note sidebar, ask about gravitational waves. Check the scope next to the composer before sending. Select **No notes** to exclude the note explicitly.
2. **Check a correction.** Ask the announcement when guests arrive. It says 09:40. Ask the whole space for the revised room and time. Open the citation to check Bamboo Hall, 09:50 and the undecided closing time. In space management you can inspect indexed passages and rebuild vectors while keeping manual boundaries and exclusions.
3. **Draft a notice.** Choose **Draft from answer** and check the excerpts for each selected passage. For a draft without citations, use **Write**. If you add an illustration, check which service will receive the reference image and inspect the edited edges before saving. Keep Inkstone open during generation.
4. **Schedule the checklist item.** Track it from the note. In Calendar, drag it from **Unscheduled** into Thursday in Week view and save. Give it a Friday deadline. Reopen it and check that both dates are preserved.
5. **Share just the notice.** Review the ZIP contents before exporting. By default, a single-note package includes the note and its images. Linked documents and originals are optional. From a verified backup you can recover a single note as a separate copy. Other notes, conversations, task history and custom index rules stay outside this recovery.

## What we tested

| Area | Observations on the development Mac |
| --- | --- |
| Chat | 95 of 96 turns completed. The first run scored 42/48 in standalone chat and 43/48 in the sidebar. Both fell short of 44/48. Summaries could run long or introduce extra claims. No document was attached in the 48 everyday questions and follow-ups in this sample. |
| Space Q&A | Two fictional spaces contained 100 notes each. Keyword and hybrid retrieval first scored 31/40 and 33/40. Replaying the same questions after fixes scored 39/40 and 37/40. The earlier v1.18.1 confirmation set scored 6/8 on reassessment. |
| Documents | An isolated library indexed 2,001 Markdown files in eight batches. A repeat run skipped completed work. A keyword search found the last note. The full 20-set mixed-format test is pending. |
| Writing and images | All 20 short rewrites returned. Text-to-image testing stopped after two disconnected requests. Independent edits returned 8/10 images. Seven looked usable after local recoloring of the same results. Check provider history before retrying a disconnected request as it may already have been billed. |
| Calendar | An isolated Mac window saved a Thursday work session from 12:45 to 13:45 and a separate Friday deadline. Opening the item again from the calendar showed both dates and the same times. |

[Chat, retrieval and writing measurements (中文)](../evals/v2.0.0/RESULTS.md) · [Image comparisons and timings (中文)](../evals/v2.0.0/images.md)

Local checks passed for 705 frontend tests, the browser Worker build, 561 default Rust tests, 10 upgrade tests and three scoring tests. Another 54 native tests require explicit activation. Model trials used synthetic material. Independent blind evaluation, first-time user trials, clean-machine installation and broader performance and migration coverage are pending.

Mac image import now isolates text recognition in a worker. It allows six seconds for accurate recognition and four for the quick fallback, plus startup and cleanup. If both fail, the original and preview are retained for retry. Check quick recognition against the image.

## Installation and recovery

The preview requires macOS 13 or later on Apple Silicon. It uses an ad hoc signature, has no Developer ID signature and has not been notarized by Apple. macOS may prevent first launch. Windows 11 x64 remains a source-only engineering candidate.

Before upgrading, verify a backup and rehearse recovery in a separate directory. Retain the previous app and a matching snapshot of its library. Keep external files and provider credentials separately. Save any new work before rolling back, then restore the earlier app together with the matching snapshot. [Backup and recovery](USER-MANUAL.en.md#back-up-and-recover)
