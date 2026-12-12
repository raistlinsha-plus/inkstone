# Inkstone v1.18.1 · From a source question to a guest notice

Build **10269** combines six development milestones, v1.16.1 through v1.18.1, in a public 1.x candidate. Bring your own chat service and import the workshop announcement and correction into one space. [Workshop notes and exercise](../examples/v1.18-workbench/README.md) · [中文验收记录](DELIVERY-v1.18.1.md)

1. Ask the first note when guests arrive, then ask the space for the revised room and time. Follow its citation. For a space search, inspect the matched chunk, try an adjustment and return to the question.
2. Leave a reply running while you open another chat. When a model or credential fails, open its settings from the failed turn, return to the composer and decide when to retry.
3. Choose **Draft from answer** on a completed answer with local citations. Select the passages and excerpts you verified. Source changes are checked before generation. Save the notice and track a checklist item. Returning from Calendar looks up the original task marker in the current note.
4. Illustrate the notice with your image service. Compare the edit to the reference, inspect the edges and save a candidate into the space or replace a single occurrence in a note.

## Evaluation

- On the first 48 new questions, standalone chat passed 38 and the sidebar passed 41. A second set scored 28/48 on each side, with 18 unfinished service calls per entry and one unrelated-note request attempt in the sidebar. After fixes and reduced concurrency, replaying that set scored 46/48 on each side. Both passed 9/12 on a fresh confirmation set. A separate 20-task comparison scored the Inkstone command 17/20 and the Cherry Studio gateway 13/20. [Chat measurements](../evals/v1.16.1/README.md) · [Comparison conditions](../evals/v1.16.2/README.md)
- The native Mac window imported 16 files, reused one duplicate and reported three invalid or oversized files. All 16 originals matched byte for byte. [Document verification](../evals/v1.17.0/README.md)
- Two first-time knowledge bases scored 11/20 and 14/20. The final replay scored 20/20 and 19/20, with evidence for 43/44 required facts and zero out-of-space citations or paths. A new eight-question confirmation passed 8/8. [Retrieval evaluation](../evals/v1.17.1/README.md)
- Two separate sets of 20 new office drafts each produced 17 usable texts. The revised prompt scored 19/20 on a replay. A fresh batch of 10 business image references produced five replies and two deliverable edits. First-batch generation returned 4/10 images. Review roles, dates, lettering, layout and edit boundaries before use. [Writing results](../evals/v1.18.0/RESULTS.md) · [Image comparisons](../evals/v1.18.1/RESULTS.md)

Back up and verify your library before upgrading. The separate Apple Silicon DMG requires macOS 13 or later. It uses ad hoc signing and has no Apple notarization. Gatekeeper may block its first launch. Windows 11 x64 remains an engineering candidate. [Installation](QUICKSTART.en.md) · [Known limitations](KNOWN-LIMITATIONS.md)
