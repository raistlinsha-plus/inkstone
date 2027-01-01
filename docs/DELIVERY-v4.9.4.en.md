# Inkstone 4.9.4 · Work threads and Mac actions

[v4.9.4](https://github.com/raistlinsha-plus/inkstone/releases/tag/v4.9.4) · Mac build 10358 · Apple Silicon · macOS 13+ · The installer ending in `-notarized.dmg` is signed with Developer ID and notarized by Apple.

## Inkstone 4.9.4 · A follow-up can lead to action

Open **AI Assistant → Work**. Ask “Free disk space?” and then “Will 30 GB fit?” Both turns read the startup disk again, even without a model. The storage bar shows the measurement time and space available.

- **Stay in the thread.** Queue a follow-up, interrupt or stop. Expand the steps to inspect tool use and open a source to read the original.
- **Follow a lead.** Why did the project slip? Try local multi-hop search to follow an issue number from meeting minutes to a second note. Opt in to additional reranking when appropriate.
- **Work on your Mac.** Connect a model and approve steps individually. Inspect a window, use a temporary browser or run a command in a chosen directory. Full access lets a trusted thread change files outside the library, use the network and interact with apps. Revoke it from the title bar or press ⌃⌥⌘. to stop.
- **Connect a local client.** CLI and MCP multi-hop searches stay within the connection’s document scope. External clients cannot inherit computer access.

### Choose the level of access

1. Start with Analyze only to examine findings. Free space uses decimal GB and the shared APFS startup container. System Settings may include purgeable space. Leave room for unpacking an installer.
2. Start with Review first for actions. Ask for a sample note in an empty test directory. Check the target, full command and receiving model service before approving. A move can be undone when the target is unchanged and the original path is free. Shell commands have no general undo.
3. Allow automation covers selected actions in one run. Full access requires a native confirmation on send. A model can then run arbitrary single-line shell commands with your account’s permissions, access the network, overwrite or delete files, operate signed-in apps and send results to your model provider. The working directory does not confine commands. Keep this off for untrusted pages, documents and directories containing secrets.
4. Full access is local to one Work thread. Revoke it, lock the screen, change spaces or quit to end access. Stopping interrupts ongoing operations. Earlier changes and transmissions may persist. Inspect the target before retrying an uncertain step. Handle OS permissions and login yourself.

### What the Mac tools can see

Inspect apps, windows and accessible controls, press a button or fill an ordinary text field. Manage Accessibility under System Settings → Privacy & Security. To create a note in Apple Notes, open the app and allow Automation. The original blank TextEdit draft option is still available. The temporary HTTPS browser runs in a separate session and closes at the end of the run. It does not share personal browser logins. Custom controls, downloads and cross-window operations are limited. Commands have a 60-second timeout and bounded output. Check the target even after a command exits or a button accepts a click.

### Follow a lead across notes

Save “Exhibition postponed, see INC-047” and “INC-047 lighting needs repair” as two notes. After indexing, try local multi-hop search in Chat or space search. Ask why the exhibition was postponed and check both originals. In Work, opt in to searching the current space first. Search follows terms and identifiers for up to two extra hops. Inspect similar IDs and gaps carefully.

Deep research is an experimental adaptation of SAG2. It scores candidates in context with your configured reranker. The original JEV scorer is outside this build. A remote reranker can receive queries, titles and passages and may charge for requests. A deep search is capped at 18 reranking calls, 400,000 input characters and 45 seconds. Failures fall back to local leads or stop according to settings. Local search needs no model. Generating answers still sends context to your chosen chat provider. Cross-provider blind evaluation is pending.

[CLI and MCP setup](EXTERNAL-TOOLS.en.md) · [Installation](QUICKSTART.en.md#install-mac) · [User manual](USER-MANUAL.en.md)
