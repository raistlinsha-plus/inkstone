# How Inkstone grew

[中文](HISTORY.zh-CN.md) · [4.0 user guide](USER-MANUAL.en.md) · [Changelog](../CHANGELOG.md) · [Release notes](DELIVERY-v4.0.0.en.md)

An event notice has changed three times. Today you need the final start time. Next week you may need to know who approved the venue, why a reviewer objected and which tasks remain open. Early Inkstone could open and search the notice on your Mac. By 4.0, you can compare two proposals at the source, explain your choice and keep the follow-up work in a Markdown note.

This history follows features through development builds, local milestones and public releases. Several stages sometimes shipped together. For downloadable packages, check the assets attached to [GitHub Releases](https://github.com/raistlinsha-plus/inkstone/releases).

## 0.x · Putting notes and sources next to the question

- **0.1–0.5** began with a macOS text and Markdown editor, a local index and connections to models chosen by the user. Source and visual editing, JSON and Mermaid previews, mind maps and document calendars followed. Search combined lexical and vector retrieval with optional reranking. Answers gained charts and a route back into documents.
- **0.6** made a space the unit of a managed collection. Imports from several directories, checks for upstream edits, conflict handling, links across batches, per-document indexing status and ZIP restore previews addressed what happens when the same materials return in a later revision.
- **0.7–0.9** put the source passage at the center of chat and Wiki review. Readers could inspect actual citations, review proposed summary claims and publish just the verified excerpts. Wiki revisions recorded their inputs so dependent material could be handled when a source was withdrawn. This period also brought Motuan, a study companion, along with light and dark themes and keyboard and narrow-window improvements. [Early review workflow](DELIVERY-v0.8.0-rc1.md) · [Retrieval records](../evals/v0.6.6/README.md)

## 1.x · Following a reply into a working draft

“What time can people enter on Saturday, and may they bring guests?” The answers might be in different paragraphs. The second might be missing altogether. The 1.0 candidates checked each part against its own evidence, kept the supported parts and identified gaps. Readers could follow a quotation back to a line in the note. [Candidate examples, in Chinese](DELIVERY-v1.0.0-rc.4.md)

| Stage | What became possible |
| --- | --- |
| 1.2–1.6 | Use a standalone mind map, inspect text from images and ask follow-ups. Save a cited reply as a note and approve tasks individually. [1.6 notes](DELIVERY-v1.6.0.en.md) |
| 1.7–1.8 | Prepare meetings from topics and update a specific paragraph of a brief from a weekly report. Check changed passages and confirm task dates separately. [Update a brief](DELIVERY-v1.8.0.en.md) |
| 1.9–1.12 | Tune instructions, compare chunking strategies and try questions inside a space. Move between sources, conversations and drafts while preparing meeting materials. |
| 1.13–1.18 | Edit copies of text PDFs and Word files, check upstream changes and work with drafts and images. Follow a task identifier from the calendar back to its source. [Cumulative update](DELIVERY-v1.18.1.en.md) |

## 2.x · Keeping materials, creative work and plans in one space

**2.0–2.0.4** brought a selection, a full note and several documents into related question workflows. Long documents needed both a sectional overview and an exact quote lookup. Comparing two named notes meant checking each separately. Some differences between quantities in the same unit could be calculated locally. [2.0.4 notes](DELIVERY-v2.0.4.en.md)

**2.1–2.6.1** added quick capture, answer excerpts, the gallery, whiteboards and Studio. Tasks written in a note could appear on a board, Gantt chart or calendar. Personal tasks could be visible across spaces. Comparing two schedules could now lead directly to planning the work. [Weekend journal](DELIVERY-v2.4.0.en.md) · [Photo walk](DELIVERY-v2.6.0.en.md)

**2.7–2.21** added the model catalog, long-document reading, space inventories, grouped creations, task trees and lists, temporary chats and reviewable memory. Property sheets could extract and lock fields one note at a time. A queried value needed a path back to the source. That requirement later carried over to relationships across notes. [2.21 notes](DELIVERY-v2.21.0.en.md)

## 3.0–3.3 · When one sentence lives in two notes

**3.0–3.1** expanded Markdown editing, introduced citation checks across batches and added saved retrieval questions. Editing safeguards, branch previews and an offline exercise followed. Two fictional notices let readers apply a correction and save a plan with a task without a model. [Try the 3.1 exercise](DELIVERY-v3.1.0.en.md)

Then came questions like “Where does the lead of the North Bank project work?” The project plan might contain only a name and a staff code. The employer is in a separate profile.

- **3.2** introduced a schema within each space. Define entity types, properties and relationships, extract candidates from saved notes, inspect quotes and save the graph. Two linked relationships can lead back to two different passages.
- **3.2.1–3.3** added continued retrieval when a graph lacked evidence, namesake review, aliases, composite identifiers and effective dates. Readers could clarify which person they meant before relying on the result.
- **3.3.1** delivered the graph work publicly and moved renaming, properties and graph access into **Manage this space**. [Cross-document example](KNOWLEDGE.en.md) · [3.3.1 notes](DELIVERY-v3.3.1.en.md)

## 3.4–3.8 · Cutting repeated review

| Version | What could be reused | What still needed attention |
| --- | --- | --- |
| 3.3.2–3.5 | Resume interrupted extraction, map locked properties and inspect changed sources in batches. The local 3.4 work shipped publicly with 3.5. | Identity, changed quotations and incomplete sources. [Revision exercise](DELIVERY-v3.5.0.en.md) |
| 3.5.1–3.6 | Manage topics in space settings. Start short comparisons and some relationship lookups directly from chat. | One-time excerpts, ongoing maintenance and publishing have separate controls. [Topics and comparisons](DELIVERY-v3.6.0.en.md) |
| 3.6.1–3.7 | Record a decision and rerun the same comparison. Edit formulas, explore visual answer cards and choose among eight interface languages. | Check arguments on both sides and distinguish the source from your own judgment. [3.7 notes](DELIVERY-v3.7.0.en.md) |
| 3.7.1–3.7.3 | Use a past decision as single-turn context, look for objections by review ID and resume progress manually. | Check missing evidence and question scope. [Seven-way comparison](../evals/v3.7.2/README.md) |
| 3.8 | Turn the same set of notes into properties, relationships and topic drafts. Choose model help after a local preview. | Approve each batch and request budget, then publish topics separately. [Organize two notes](DELIVERY-v3.8.0.en.md) |

**A comparison worth revisiting.** In the six-way 3.7 experiment, both on-demand multi-round retrieval and a prepared graph handled the employment questions in the test set. Topics and graphs performed differently on questions requiring opposing evidence. The 3.7.2 experiment compared another on-demand approach on new synthetic projects and reported document coverage, model answers, citations, request costs and simulated reviews separately. These cases informed debugging. They cannot establish accuracy on your own library or how long real users spend reviewing it. [Six-way results and limitations](../evals/v3.7/RESULTS.md) · [Seven-way results and costs](../evals/v3.7.2/RESULTS.md)

## 3.9–4.0 · Returning to finish the work

- **The 3.8.1 and 3.8.2 work was folded into 3.9.** Sample an existing collection and estimate the workload before processing batches. A transfer checks originals in the destination and leaves conflicts and unverifiable references aside. Service credentials, memories and ongoing permissions stay behind.
- **3.9** added searches across selected conversation branches, previews of the original words, progress recall and memory usage history. With auto-resume enabled, a new plain chat may bring in one relevant recent task. You can remove it before sending.
- **3.9.1–3.9.2** introduced local catch-up briefings, watch terms and editable weekly drafts, with additional review and regression checks.
- **4.0** brings comparison, arguments for and against, actions and a draft working note into a space workbench. Sources, working notes and decisions stay separate. Try the [two-proposal exercise](USER-MANUAL.en.md#compare-two-proposals-in-the-workbench), then change one budget and inspect the supporting passage again.

[Project home](../README.md) · [Current user guide](USER-MANUAL.en.md) · [Changelog](../CHANGELOG.md)
