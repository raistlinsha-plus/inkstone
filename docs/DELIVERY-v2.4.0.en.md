# Inkstone v2.4.0 · Local Mac build

16 December 2026 · Build 10278 · [简体中文](DELIVERY-v2.4.0.md) · [User guide](USER-MANUAL.en.md)

This Mac upgrade combines four development stages in one build. The [public source and preview DMG](DELIVERY-v2.0.4.en.md) remain at v2.0.4 (10274). The local app uses ad hoc signing and has no Apple notarization.

## Make a weekend journal

| Stage | Try this | Check before you continue |
| --- | --- | --- |
| 2.1 | Choose **Quick note**, pick a space and save a first line about a lighthouse. Ask your model for sunset photography tips. Select one sentence, choose **Clip to note**, preview the end of your journal and append it. Use **Resume clipped chat** in the note to continue. | Closing Quick note keeps a local draft. A blank title uses the first line. Clipping without a selection takes the whole answer. Save pending edits and repeat the preview if the target changes. |
| 2.2 | Paste a still image in a managed Markdown note. Open an image document and use **Gallery** to search by caption or recognized text and compare pictures. Use **Links** in a note to insert links, review references or create an editable mind map. | Paste one PNG, JPEG or WebP up to 8 MB. Decoded dimensions and the resulting PNG also have limits. References show the first hit per document within a 500-result and 128 MiB scan budget. A map can use up to 499 source lines or headings. Compare a node with its source before updating it. |
| 2.2 | Switch Tasks to **Board**, then drag a card or use **Move** to change its status. | To do, Waiting and Completed share the same note tasks with the list and calendar. Check any follow-up date before leaving Waiting. |
| 2.3 | In Documents choose **New whiteboard**. Add cards, photos, excerpts and labeled arrows. Select cards to prepare a text question, ask about the image or send a selection to Studio for editing. | Review the draft or the JPEG before sending. An empty selection can include the full board. Keep the answer as a card, or export the board as a PNG. |
| 2.4 | Open **Image & video → Workflows**. Save an image prompt, optional motion prompt and format, then prepare the first step. Choose an image before starting a clip. Text to video is also available. | Each generation is a separate decision. Local templates retain prompts and parameters. **Recent** groups regular Studio images and video jobs by originating space. In-note edits, topic and task workflows have separate save rules. |
| 2.4 | In the companion's **Study**, tap the paper ball and roll it back. Place a paper fish, lamp or leaf on the sill or desk. On Mac choose **Show on desktop**, drag the panel to an edge and click Motuan. | Play works offline. Hide the panel from the study or quit the app to close it. |

## Connect only the services you need

In **Models and settings**, select a provider or add one from a template. Check the URL and key. Fetch and search model IDs or add an exact ID manually. Suggestions are based on names. Check service permissions and costs before testing. Begin with **Chat**, then assign other uses under **Default models**.

- **Chat and Board vision.** Text questions can send relevant note passages to your chat provider even with web search disabled. Board vision requires image input via Chat Completions. Check the selected provider before sending the question and JPEG. If no dedicated default is selected, the app looks for an enabled vision model, then the default chat model.
- **Text to image and Image editing.** Add both uses separately. Most providers use the Images API. On AIHubMix at `https://aihubmix.com/v1`, the tested `gemini-3.1-flash-image` adapter reads inline images in multimodal chat replies. It accepts the full reference image and supports local compositing. Mask uploads are unavailable on this route.
- **Video.** The provider must accept multipart `POST /videos`, support `GET /videos/{id}` and return MP4 from `GET /videos/{id}/content`. Check the first-frame crop and price before sending. Select 4, 8 or 12 seconds and 1280×720 or 720×1280, subject to provider limits.

## Resume work and move to another Mac

A video job is recorded locally before submission. Once the service returns an ID, check progress manually or enable 12-second checks on the video page. If the status is unknown and no ID is available, check the provider's order history first. Resubmitting can incur another charge. Deleting a local record leaves remote jobs unchanged.

Download completed MP4 files up to 256 MiB for playback in Studio or export. **Insert into a note** stores an independent copy up to 128 MiB and a relative Markdown link. Portable backups cover managed documents and eligible attachments. Before migrating, save drafts and important candidates, export videos and copy any templates you need. The per-space `studio-v1` cache, WebView data (quick drafts, chat shortcuts, templates and study decorations) and provider credentials are outside the portable backup.

## Verification

The configured service returned 633 model IDs and a nonempty chat answer. A synthetic board image produced all three expected keywords. One image creation and a follow-up edit with that image succeeded. Video creation, status checks and download used a loopback fixture. No live video provider was available to verify rendering or charges. Tests also covered attachment conflicts, repeated insertion, deleting cached originals, ZIP export and backup restoration. Rust library tests passed in default and `desktop-e2e` configurations, excluding ignored tests. Browser fixtures cover [quick notes and boards](../scripts/qa-v23-board.mjs) and [Studio](../scripts/qa-v24-studio.mjs). This run did not cover installation on another Mac or a Windows desktop companion.
