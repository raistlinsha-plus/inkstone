# Inkstone 4.9.6 · Pick up where you left off

**[Download 4.9.6](https://github.com/raistlinsha-plus/inkstone/releases/tag/v4.9.6) · Mac build 10360** · Apple Silicon · macOS 13+ · [中文指南](DELIVERY-v4.9.6.md)

Upgrade directly from 4.9.4. This release includes the offline organizer, skill picker and action receipts from [local build 4.9.5](DELIVERY-v4.9.5.en.md), which had no separate download. You can now revise existing plans and paragraphs, resume a review after restarting and include a read-only copy of Work in a backup.

## Install, upgrade or roll back

**Before upgrading**, save edits and quick notes, [verify a full backup and rehearse a restore](USER-MANUAL.en.md#my-data). Quit with ⌘Q. Keep the old app, a matching snapshot of the entire library data folder and separate copies of external originals.

- **Homebrew.** For a new installation, run `brew install --cask raistlinsha-plus/tap/inkstone`. For an existing cask, run `brew update` followed by `brew upgrade --cask raistlinsha-plus/tap/inkstone`. Switching from a manual install? [Compare versions and move the old app first](QUICKSTART.en.md#install-with-homebrew) to avoid a downgrade.
- **Manual installation.** Download `Inkstone-v4.9.6-macos-arm64-notarized.dmg` and `SHA256SUMS-notarized.txt` from this release’s Assets into one folder. Run `shasum -a 256 -c SHA256SUMS-notarized.txt` there. Only drag Inkstone into Applications if the image is marked `OK`. Both methods use the same disk image, signed with Developer ID and notarized by Apple.
- **After updating**, check the version, build and familiar notes. To roll back, save new work separately, verify a fresh backup and quit. Restore the previous app with its matching pre-upgrade snapshot. Never open a migrated database with an older app.

## Move an event without creating a duplicate

Suppose the reading group moves from Friday at 2 pm to Sunday at 3 pm. Volunteers should still arrive half an hour early.

1. Open **AI Assistant → Work → Plans changed**. Paste the new notice or attach the file. Check the model and selected sources before sending. **Update plans** uses the selected model to prepare a comparison. A remote service may receive source text and charge for the request.
2. Choose **Link a personal item**. Find the original by name or date and check the time zone. Linking makes no edits. Completed tasks and repeating events are excluded.
3. Choose **Edit**. Change the item manually or use **Draft a correction** to send this item and your instructions to the displayed service. Compare old and new values, keep unrelated notes and choose **Update this item**. An optional verified quote can contain up to 400 characters.
4. Check the receipt. Undo depends on the target still matching. After an interruption check the current original first. Local tracking flags changes to linked sources while the list is open. **Needs attention** gathers pending work. Check similar names and related items yourself. Unlinking preserves the original and removes the option to undo these edits here.

## Revise a report

Choose **Revise a draft**, provide the new information and choose **Link a paragraph**. Each link targets one plain line of a saved, managed Markdown or text note up to 2 MiB before and after editing. Up to 24 targets per run can include open personal tasks and single personal events. Check ambiguous matches and manual edits individually.

Type `/` for ten built-in skills. Revision skills prepare suggestions and leave edits to you. Desktop control is separate. A change of workspace or service invalidates the old authorization. New turns respect your reading position. Local checks can combine storage capacity and battery health when available.

## Resume local reviews

Choose **Work → Organize notes**, or select notes in Documents and choose **Organize knowledge**. The local preview needs no model or computer access. Choose up to 10,000 saved Markdown or text notes. Review in batches of 20. Pause, continue or skip a batch. Future imports require an explicit choice. An explicit project or event identifier can group sources within one batch. Check source lines and versions. Check the receipt for saved and skipped items. Wiki drafts require separate publication. Selected facts feed the graph and attributes. After editing an original, use **Check changes**. Continue in Work with up to 12 excerpts. Selected PDF and EPUB passages support local preview with page or chapter references.

Return to the same unchanged batch after restarting. Each space can undo only the latest batch. If the undo record exceeds 64 MiB, undo is available only during this session. Decide whether to undo before starting the next batch. Inkstone rechecks the original notes, Wiki, graph and attributes before undoing.

## Take a read-only copy

When backing up your library, optionally include local Work history and personal templates separately. Both default to off. Verify counts before restoring a separate copy. The unencrypted archive can include private text and quotes. Keep it in a protected location. The optional Work archive is limited to 128 MiB. Templates can be saved as new copies. External jobs, executable queues, reminders, computer grants and local undo data do not migrate. Reading an archive starts no work.

## Permissions and evidence

- **Local queries only** reads startup disk space and available battery health data offline. Check the recipient and excerpts before using a model. Full access allows a trusted thread to run commands, edit files and use the network as your account. Stopping revokes the thread grant. Prior changes and transmissions can persist. Inspect the receipt and the actual target before retrying.
- [CLI and MCP](EXTERNAL-TOOLS.en.md) searches stay within each connection’s scope and cannot inherit computer access. Interrupt CLI searches with Ctrl+C or cancel an individual MCP request. Evidence search checks published topics and verified facts against the current source. Read the surrounding passage to judge the claim.
- The [local retrieval tests](../evals/v4.9.6/README.md) use 40 development and 120 evaluation questions. They check whether the top ten results include every required document and exclude the same case’s similar identifier. These synthetic examples cannot measure answer accuracy or performance on personal collections. Real model comparisons, a second Mac and a seven-day trial remain open.

[User guide](USER-MANUAL.en.md) · [Known limitations](KNOWN-LIMITATIONS.md) · [Changelog](../CHANGELOG.md)
