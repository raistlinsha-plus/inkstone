# Inkstone v1.10.0 · Chat and space management

[中文](DELIVERY-v1.10.0.md) · [Desktop guide](USER-MANUAL.en.md)

Local Apple Silicon build 10251 combines five development milestones in one upgrade. Check GitHub Releases for the versions published for download.

## Ask about a note · v1.8.4

Save a note with a current release statement and a separate history section. Choose **Ask about this document** and ask for a summary. A single-note reading can use the saved text without a vector index. Check the coverage above the answer. For a long document, choose **Continue reading** and send the follow-up on the same branch. Reselect the passage after an edit. Ask which version is current and open the source line. Local release records and public availability are separate questions.

## Find your material · v1.8.5

The rail starts with Documents, AI chat, Search, Tasks and Calendar. Choose **Manage space** beside the space name. Overview separates indexed files, skipped files and vector coverage. In **Documents & chunks**, search for an original phrase, compare the passage with its source, or jump back to the file. **View chunks** is also available in the editor and file menu. Knowledge topics stay inside Documents.

## Use your own provider · v1.9.0

Open AI chat without sources for ordinary conversation. In the document panel, choose automatic behavior, sources only, sources plus advice or chat without sources. A selection stays bound to the saved revision. Ask for a shorter version on the same branch. Use history to pin a conversation or search titles and questions.

In **Answer rules**, set a model ID from the configured chat service, instructions, saved prompts and web access. Override the model for a turn from the chat controls. Turning off web search can still send text to the selected chat provider.

## Check retrieval · v1.9.1

Under **Splitting & retrieval**, type a case such as “When is the review?｜review on Friday”. Only the question is used for lookup. Adjust the per-document limit and compare the draft with the active rules. Local keyword lookup is the default. Enabling embeddings or reranking can incur charges for each comparison. Inspect candidates and evidence, save the settings, then transfer the question to chat and explicitly send it. Check that turn’s sources and technical details for actual usage. Loading the previous rules requires a separate save.

## Adjust chunks · v1.10.0

Split a passage, merge it with the next, exclude it from search, or restore it. Preview a single document, a selection, pending files or the whole included space. Check changes and reusable vectors before confirming. Preview and local application make no model requests. Rebuilding missing vectors requires a separate choice.

- Exclusion affects retrieval. Explicit full-document reading can still include excluded passages. Share only sources or selections suitable for the provider.
- Bulk changes protect manual edits. Check changed sources when boundaries cannot be located. Resetting a document clears its manual edits and exclusions. One prior layout is available per document. Clearing the index removes these layouts and undo history.
- Cancellation or failure rolls back uncommitted changes. Preview and retry after a restart. No automatic resume or implicit processing of future files.
- Portable backups include managed layout rules and previous boundaries. Keyword indexes are rebuilt on restore. Rebuild vectors separately and retain your external originals.
