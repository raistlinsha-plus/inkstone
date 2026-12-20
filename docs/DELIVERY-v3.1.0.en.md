# Inkstone 3.1

[Download v3.1.0](https://github.com/raistlinsha-plus/inkstone/releases/tag/v3.1.0) · [中文](DELIVERY-v3.1.0.md) · [Quick start](QUICKSTART.en.md) · [User guide](USER-MANUAL.en.md)

**Stable Mac build 10299** carries forward the features of [3.1 RC 1](DELIVERY-v3.1.0-rc.1.en.md). These are the main changes since [3.0](DELIVERY-v3.0.0.en.md).

## Pick up where you left off

Inkstone checks for late edits when you switch notes, change spaces or quit. It waits for pending drafts. Finish composing text before leaving. Undo clears only a matching draft. Save As makes an independent copy of a managed note’s attachments, up to 1,024 files and 100 MiB per note. If an attachment is missing or changes during the copy, keep the draft and check the original.

Each space can remember the last 20 notes. Citation targets take priority and changed versions invalidate old positions. Clear or disable this history in **Search & resume → Reading positions and privacy**.

## Check a change offline

In an empty space, open **Offline practice · Compare two notices**. Use Friday’s correction to move the Saturday shoot from the lighthouse at 14:00 to the east gate at 15:30. Check dinner and the deadline, then save a note and a task. The notices are fictional. The exercise sends no message and sets no reminder. Local property questions also work without a model in English and Chinese.

## Preview a conversation before continuing

A search hit on an answer opens a read-only preview. **Continue from here** changes the branch used for follow-ups and default exports. Resolve conflicting drafts first. Incomplete direct answers stay visible but are excluded from later context.

Numbered comparisons and distant corrections get extra source checks. The [development set](../evals/v3.1-rc/README.md) measured evidence selection. All required quotes reached context for 27 of 32 answerable cases. Eight unanswerable cases returned empty context. A six-excerpt limit still requires manual checks on broad totals. Independent answer grading and a two-week user trial remain open.

## Check pending video orders

An unresolved or undownloaded order with matching settings blocks another submission in the same space on this device. Confirm the provider neither accepted nor charged for an uncertain order before marking it absent. A new order requires separate confirmation. Other devices, spaces or parameters can incur additional charges.

## Install and recover

- The Apple Silicon DMG requires macOS 13 or later. It is ad hoc signed without Developer ID or Apple notarization. macOS may block opening it. Windows is experimental and source only.
- Download the DMG and `SHA256SUMS.txt` together. Run `shasum -a 256 -c SHA256SUMS.txt` in the download folder. Use `SOURCE-SHA256.txt` for the separately packaged source archive.
- Save your work, back up the library, rehearse a restore in a separate directory and quit normally. Keep the old app and matching full snapshot together. Keep external originals and credentials separately. To roll back, preserve the new library and export recent changes before restoring the earlier app and data.
