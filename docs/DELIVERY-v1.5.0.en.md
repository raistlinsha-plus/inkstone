# Inkstone v1.5.0 · Follow-up questions about a note

Open **Ask about this document** and name the subject in your first question. In the test note about a picture-book library, asking which entrance to use on weekends led to the next question, “When does its lending desk close? Can I return books after closing?” The answer cited the lines for both conditions. The desk closes at 4:30 p.m., and the library does not accept returns after closing. [Desktop guide](USER-MANUAL.en.md) · [简体中文](DELIVERY-v1.5.0.md)

Inkstone now uses the previous question to resolve an omitted subject or time, checks earlier citations against the current version of the selected note, and looks for passages that address each part of the new question. If a note gives a quantity but omits the price, the answer should give the quantity, cite its source and identify the missing price. Name the subject explicitly when the conversation mentions several possibilities. Most testing covered Chinese questions about one note.

## What the tests found

| Frozen offline replay | v1.4.0 | v1.5.0 |
| --- | ---: | ---: |
| Answerable facts present in the model’s final context | 21/53 | 39/53 |
| Follow-up facts present in that context | 2/13 | 13/13 |
| Target turns containing a labelled distractor | 10/40 | 4/40 |
| Target turns with material outside the allowed scope | 0/40 | 0/40 |

**First blind evaluation.** An independent AI grader reviewed anonymized answers and citations for four new two-turn conversations. Five of eight turns were fully correct, one was partially correct and two incorrectly declined to answer. All four first turns were fully correct. Of the four follow-ups, only one was fully correct. Six turns reached the configured text model and two ended locally. This small sample measures answer quality separately from the offline retrieval figures above. [Test material and scoring](../evals/v1.5/README.md)

**Retest of the two known misses.** After a retrieval fix, the two missed follow-ups were replayed with their original first turns. The two new answers correctly cited all three available facts and identified the missing price. One also made an unnecessary remark about the previous question. A final instruction to answer only the current question received offline regression testing. The initial blind score excludes these retries. [Results](../evals/v1.5/results.json)

## Desktop availability

The stable source release targets Apple Silicon Macs running macOS 13 or later. Download the source archive and checksum from GitHub, or clone the release tag and build locally. This version includes the v1.4.1 window change. Close the main window or press ⌘W to put it in the Dock. Click the Dock icon to resume the same window. Use **Quit** or ⌘Q to exit. [Download v1.5.0 source](https://github.com/raistlinsha-plus/inkstone/releases/tag/v1.5.0) · [Build instructions](QUICKSTART.en.md)

Windows x64 engineering work adds a native build and per-user installation workflow, checks for saving and reopening a note, and integration with the default browser and file manager. Windows 11 end-user installation, input methods and upgrades still need on-device testing. [Windows engineering scope (Chinese)](WINDOWS-ENGINEERING.zh-CN.md)
