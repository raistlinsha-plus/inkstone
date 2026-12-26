# Inkstone 4.7 user guide

This Apple Silicon build is ad hoc signed and has no Apple notarization. [Public download 4.0.0](https://github.com/raistlinsha-plus/inkstone/releases/tag/v4.0.0)

**Local Mac version 4.7.0 · Build 10350** · [中文](DELIVERY-v4.7.0.md) · [Getting started with 4.6](DELIVERY-v4.6.0.en.md)

## When a document has a recovery draft

**To keep both versions, choose View disk version, then Save draft copy and edit.** Switch between Disk version and Previous draft to compare or copy text. The preview is read-only. Leaving it keeps the previous draft.

| Goal | Action |
| --- | --- |
| Keep writing the draft | Choose **Recover draft**. Saving the recovered text writes it to the original file. If the file also changed on disk, use **Save as** or, where available, **Compare and merge**. |
| Edit the disk version and keep the draft | Choose **Save draft copy and edit**. Inkstone creates a separate copy before clearing the original draft and unlocking the disk version. If the copy was saved but the original draft is still pending, choose **Continue** in this preview to reuse the copy. |
| Check for changes | Choose **Check again**. Inkstone blocks an overwrite if another window changed the draft. If you have new text in the editor, use **Copy content** or **Save as** first. |
| Keep only the disk version | Choose **Discard previous draft** and confirm. This cannot be undone. |

**View disk version** opens a preview. **Load disk version** in a conflict warning discards current edits after confirmation. Inkstone checks the version and space before saving a managed document. Check whether the space was archived or the document moved to Trash. Save and close the document before editing the same file in another app.

## Quick notes and the desk

- Press ⌘ Enter to save a quick note, or choose **Save and open**. If local draft storage is unavailable, save first or choose **Copy note** and paste the text somewhere safe. Escape, closing the quick note and quitting with ⌘ Q all check for unsaved text. Cancel to keep editing. Wait for a pending save to finish before quitting.
- Once a note is saved, choose **Refresh list** or **Open again** to retry just that step. Both use the saved note. If the previous save outcome is unknown, check the destination space before submitting again.
- After returning to the desk, choose **Resume** to return to your editing position. The desk stays open if you cancel a switch or cannot open an item through **My documents**, **Chat**, search or a quick note. If you keep typing while Inkstone checks a reading note, decision or graph reference, save your edits and open the reference again.

## Write from sources

Review the generated text and choose **Save as new note**. If the outcome is unclear, stay in the dialog and select **Check and retry**. Inkstone checks the receipt for your previous submission and retries the same save if needed. This does not generate another answer.

If you changed the title or text, the receipt covers only the earlier version. Review the message and choose **Save current draft separately** to keep your changes. Keep a separate copy if the original changed or cannot be verified. If the note was saved but the list did not update, choose **Refresh list only** or **Open new note**. Closing an unsaved preview discards your edits.

## Web search and source retrieval

- **Check Search the web as needed before sending.** Turning it off blocks web search for that turn. The selected chat model still receives your question. Search stays off in **Sources only** mode and when space rules prohibit it or cannot be confirmed. Switching automatically to ordinary chat, retrying an answer or changing models cannot lift that turn’s restriction. Enabling search still requires suitable web settings and service authorization.
- **Find local passages.** Enter keywords in **Search & resume** or open full source search. When a passage is no longer valid, Inkstone looks for more matches up to the search limit. If some results may be missing, narrow the scope, use more specific terms or refresh the index. A fallback to keyword search can miss passages with similar meanings.

## Read one PDF page

Choose **Read PDF page**, enter a page number and select **Read on device**. Correct the text against the original page, then choose **Append to note**. The PDF stays intact. **Stop waiting** or close the dialog to leave. Processing continues on your Mac, but late results will not be added to a note. Wait for that scan to finish before starting another.

## Language, panels and backups

Choose **Language / 语言** in Settings. Simplified Chinese and English are available immediately. The six other interface languages load on demand. If loading fails, the current language stays active. Choose **Retry**. Tasks, Calendar and space management may also show a loading message when first opened. Retry in the affected panel if needed.

Before upgrading or rolling back, save quick notes and unfinished work. Create and verify a new full backup in **My data and backups**. If files changed during backup, wait for editing to finish and try again. Keep external originals, device preferences and keys separately. Check a restore in an isolated directory and keep your current data.
