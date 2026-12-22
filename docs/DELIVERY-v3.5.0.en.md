# Inkstone 3.5.0 stable · build 10317

[Mac download and source](https://github.com/raistlinsha-plus/inkstone/releases/tag/v3.5.0) · [简体中文](DELIVERY-v3.5.0.md) · [Installation](QUICKSTART.en.md) · [Manual](USER-MANUAL.en.md)

When a budget changes in your notes, review the evidence that needs attention. Open **Manage this space → Knowledge graph → Review changes**. Preview the impact locally, review the current lines, then save. Earlier pending work stays in the graph.

## First time here?

Try the [two-note exercise](DELIVERY-v3.4.0.en.md) in Sources in an empty graph. It works offline. This release includes resumable extraction, batch mapping of verified properties, and a choice of namesakes for one question. Resuming never sends a new model request without permission.

## Change one budget

Use the project template and a practice note. Chinese field labels below match the local rules. Extract locally, review the evidence and save the graph.

```markdown
# 项目：北岸阅读计划
项目编号：P-007
预算：1200元
负责人：许青
```

1. Change only the amount to 1500元 and save the note. Reopen the graph. Stale evidence is hidden from answers.
2. Choose **Review changes**. Select up to 20 changed sources. The preview reads locally without calling a model or writing to the graph.
3. Check what stays, changes, appears or drops out. Previously added manual or model facts may be lost if the current text cannot reproduce them. Sources are read again before staging.
4. Compare the current lines, confirm the budget and save. Ask “北岸阅读计划的预算是多少？” and check the citation. Only confirmed, current evidence in the saved graph can support a direct answer.
5. Use **Save and ask** for an eligible suggestion or **Discard batch** to abandon all edits since staging. Old evidence stays unavailable while the source differs. Save one batch before reviewing the next.

## What can carry over?

The quote must be unique and the field, subject, identifying details and relationship endpoints must still match. Duplicates, deletions, different identifiers or units may require extra checks, including related facts in other notes. Inaccessible or incomplete sources are skipped. Restore access or review those sources manually. Scans are limited to your selection. Saving rechecks access and updates only affected source and fact rows when structure and order are stable. Structural changes use the full transaction. Both paths verify the stored graph. Check the model service and scope before using model-based Q&A.

## Installation and rollback

The Apple Silicon Mac package is ad hoc signed and has no Apple notarization. Read the [installation notes](QUICKSTART.en.md). Quit and keep a backup of the app and its data before upgrading. To return to an earlier version, export newer work and restore the matching app and data together.
