# Inkstone 3.4.0 · Local stable build 10316

[简体中文](DELIVERY-v3.4.0.md) · [Desktop guide](USER-MANUAL.en.md) · [Quick start](QUICKSTART.en.md) · [Public release 3.5.0](DELIVERY-v3.5.0.en.md)

This historical walkthrough covers local build 10316. The [3.5.0 release](DELIVERY-v3.5.0.en.md) includes this workflow and adds review of changed sources. No separate 3.4.0 download is needed.

## Start with two answers

In **Documents**, open an active local space and choose **Manage this space → Knowledge graph → Sources**. A graph with no facts shows **See an answer with sources**. If your graph already contains facts, use a new practice space.

| Choose a question | Expected answer | Check the evidence |
| --- | --- | --- |
| What is the project's budget? | 1200 元 | Line 3 of 项目计划.md gives the budget. |
| Where does the lead work? | 白鹭社 | Line 2 of 项目计划.md identifies the lead as 许青. Line 2 of 成员资料.md gives the employer. |

Both sample notes are fictional. The exercise assumes someone has verified that both names refer to the same person. It runs locally without a key and leaves your notes and graph unchanged. Choose **Hide example** to return. Check identities yourself before linking your own notes.

## Ask about one of your notes

1. Save a Markdown note in the practice space. Keep these two lines in Chinese so the local rules can read the project heading, field and value.

   ```markdown
   # 项目：旧书交换日
   预算：800元
   ```

2. In **Sources → Use your own notes**, choose **Projects & decisions** to add the budget field if needed. If you see **Check schema**, check the existing field type and unit.
3. Select only this note and choose **Extract locally**. In **Review**, find the budget. Open the source, verify **800 元** on line 2 and choose **Confirm**.
4. Check the suggested question beside the review counts. Choose **Save and ask** to run it once after a successful save. If the graph is already saved, choose **Ask this question**. Other pending items stay available for review.
5. If there is no suggestion, choose **Save graph**, open **Ask graph**, enter “What is the budget of 旧书交换日?” and choose **Query graph**. Open the citation under **Supporting facts** to check that the answer comes from your note. If nothing matches, check the review status, source revision and project name.

## Reuse verified properties across notes

If you finished the previous exercise, make two more notes using the same format. Name the projects 春季书展 and 夏季书展 and set their budgets to 610元 and 920元. Facts already present in the graph will be excluded.

1. Select both notes in **Documents** and choose **Extract properties**. In an empty table, use **Custom property** to add a **Number** field named 预算. Choose **Local rules → Extract**. Open each budget cell, check the source line and choose **Confirm and lock**.
2. Check the scope and choose **Map to graph**, or open **Knowledge graph → Map properties**. If the project fields are missing, choose **Add Projects & decisions**.
3. Choose **Match by name** and verify the target project budget and unit 元. Choose **Skip this column** for any field you do not need. Watch for an alias notice when column names differ. Adding the mapping can make future graph extractions recognize the column name. **Remember for this space** stores the field choices locally for this space.
4. Preview up to 50 notes per batch. Inspect **Ready** and **Excluded**. Select a row to check the entity, value, source and line. Units are never converted automatically. Follow the row instructions to fix outdated, conflicting or partially read values and refresh.
5. Check the count beside **Add to review**, deselect any unwanted rows and choose that button. In **Review**, use **Confirm listed properties** for visible conflict-free local properties. Check each relation and model candidate separately. Save the graph, ask “What is the budget of 春季书展?” and check the source for **610 元**.

Mapping preserves locked table values and keeps namesakes separate. Inkstone checks the sources again when you add candidates and save. If the version or access changes, refresh or reopen the view and check that you can still read the note.

## Pick one namesake for one question

Save two separate notes with the following text. Extract both locally. Confirm each employment relation, keep the two people separate and save the graph.

| Note | Line 1 | Line 2 |
| --- | --- | --- |
| 编辑部.md | `# 人物：许青` | `任职于：白鹭社` |
| 设计部.md | `# 人物：许青` | `任职于：山丘社` |

In **Ask graph**, enter “许青任职于哪里？” (Where does Xu Qing work?). Under **Which record did you mean?**, compare the file names, line numbers, quotes and any dates. Select 编辑部.md and choose **Use for this question**. Expect **白鹭社**. Use **Choose again** to try the second note or **Cancel** if you are unsure. The choice leaves the two records separate and expires after this question.

**Use in space Q&A** starts off. Enable it and save to allow the same choice on the latest eligible whole-space reply. The temporary result stays in the current view. Inkstone checks the graph revision, access and sources again. Ask again if they have changed. If there are too many matches, a mere mention or no verified field, try a full ID, date or more specific question. To link identities permanently, compare the evidence in **Review** and save your decision.

## When sources change or extraction stops

| Situation | What to do |
| --- | --- |
| The note changes from 800 元 to 850 元 | Saving the note retires the old fact from current queries. In **Sources**, extract just that note again. Under **Review source changes**, inspect **Changed** and **Unverified**, then choose **Add batch to draft** or **Cancel update**. Confirm the new value, save, ask again and check line 2. Prior decisions can carry over when the quote is unique and the entity, field and value still match. |
| Properties still shows a locked old value | Check the current note. Choose **Unlock**, extract again, verify and lock. Review changed graph sources separately. |
| **Unfinished extraction** | Return to **Properties** or the graph’s **Sources** in the same space. Check the ready, remaining and skipped counts. Choose **Resume extraction** for a local batch. Handle changed or inaccessible notes separately. |
| **Model extraction paused** or **delivery unknown** | Check the provider’s request history and charges first. **Restore results** recovers completed items only. Preview and confirm any additional submissions yourself. |
| Field definitions or versions differ | Try restoring the previous field settings and choose **Check progress again**. To start over, choose **Clear progress → Confirm clear**. This discards unsaved results for the batch and keeps saved work. |

Resume is available when an interrupted task still has a progress record. Retry a single local note directly. Save the graph after reviewing completed extraction results. A progress record cannot restore all drafts or replace a backup.

## Five development stages

| Version | Build | Main changes |
| --- | --- | --- |
| 3.3.2 | 10312 | Resume interrupted extraction in the original space and recheck access and sources. |
| 3.4.0-alpha.1 | 10313 | Try the offline example, track review progress, save and ask, and map properties in batches. |
| 3.4.0-beta.1 | 10314 | Choose a namesake by source in graph questions and eligible space Q&A. |
| 3.4.0-rc.1 | 10315 | Check consistency across scope changes, preview updates and saves. |
| 3.4.0 stable | 10316 | Combine the changes in the local stable build with bilingual exercises and recovery guidance. |

## Limits and upgrades

- **Ask graph** supports a limited set of local question patterns over saved, verifiable facts. Totals cover only records included in the graph. Questions limited to specific notes, attachments, selections or web results have their own search scope. Direct graph answers may be unavailable.
- Regular Q&A and model extraction can send material to the selected service and incur charges. Ordinary retrieval can use note passages even with **Use in space Q&A** off. For offline practice, use **Local rules**, **Extract locally** and **Ask graph**.
- This local Mac build requires Apple Silicon and macOS 13 or later. It has an ad hoc signature and no Apple notarization. Windows support is experimental and source only. Before upgrading, keep the previous app and a matching full library backup. Before rolling back, export new work separately, then restore that app and backup together. Markdown exports and schema templates alone cannot restore the graph and review history. See [known limitations](KNOWN-LIMITATIONS.md).
