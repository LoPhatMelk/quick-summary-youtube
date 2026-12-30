# Quick Summary for YouTube

Quick Summary reads YouTube captions and gives you a recap with key details, a verdict on whether the video delivers on its title, and a timestamp when the captions support one.

## Install in Chrome for Windows

1. Extract the ZIP to a folder you plan to keep. Open `chrome://extensions` in Chrome and turn on **Developer mode**.
2. Click **Load unpacked** and select the extracted **Quick Summary** folder that contains `manifest.json`.
3. Open or refresh YouTube. Click a video or Shorts thumbnail to play it in place, and click again to stop. Select **Full screen** to expand the preview or **Open video** to stop the preview and open the video in a new tab. To get a recap, right-click a thumbnail or video title and choose **Quick Summary for YouTube → Quick Summary**.
4. If the panel shows **Set up AI**, click it once. Keep the panel open while Chrome downloads its on-device model.

## Fact Check

1. Right-click a YouTube video or Short and choose **Quick Summary for YouTube → Fact Check**, or click **Fact Check** on a recap. Keep the panel open while Chrome reads the captions.
2. Review up to five statements and their timestamps. You can click a time to hear what the speaker said. Long transcripts may be sampled. Opinions, predictions and unclear statements stay unrated. Use **Mark as opinion** if Chrome mistakes a judgment for a factual claim.
3. Review the search terms. Uncheck anything you want to keep private. **Check selected** sends only the checked search terms to English Wikipedia and Europe PMC. **Stop checking** cancels work still in progress.
4. Expand the sources under each claim for the passages and clickable citations. A source can support the statement, differ from it or disagree with another source. Related reading alone leaves the claim unverified. Select a claim to check again, or use **×** to remove the check.

Chrome compares the evidence on your device. Automated matching can miss qualifiers, especially for changing events, estimates, quotes and automatically generated captions. Read the linked material before relying on a rating. Wikipedia excerpts link to the contributing authors’ article revision under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). Europe PMC links open individual publication records. When available, **Original paper** follows its DOI to the publisher. Excerpts may have spacing and formatting normalized.

Fact checks last for this browser session. They leave recaps, saved videos and the local Watched badge unchanged.

## Save for later

Right-click a YouTube thumbnail, video title, or playing preview. Choose **Quick Summary for YouTube → Save for later**. Click **View list** in the confirmation, choose **Open saved list** from the same menu, or open the **Saved** tab in the side panel. Click a saved title to watch it in a new tab. Use **×** to remove that entry.

The list is local to this Chrome profile and survives restarts. A video appears once even if you save it twice. Saving leaves your recaps, watched marks and YouTube Watch Later playlist unchanged.

## What the extension uses

- Use **Quick Summary** on several videos to queue them in the side panel. Up to three recaps can run at once and each video keeps its own result. The toolbar icon also works on a video page.
- Click a thumbnail to start playback with sound. It keeps playing when you switch tabs or apps. Refreshing the page or feed stops playback. Click a thumbnail to play again. Starting a different preview stops the previous one.
- Hover over the timeline to see the time and the nearest preview image without interrupting playback. If YouTube has no timeline images, the time still appears. Drag the timeline to skip ahead or back. Drag the volume slider to adjust the sound. Click the speaker or press **M** to mute or restore the previous volume.
- Captions start off for each new preview. Click **CC** beside the tile’s volume slider or at the top right in full screen. Your choice stays in effect when you seek or expand the preview. The icon is green when captions are on and disabled when captions are unavailable. Use **Aa** next to **CC** to change caption size from 75% to 200%. Quick Summary remembers separate sizes for tiles (150% by default) and full screen (100% by default).
- Full screen shows the video title at the top. Select the screen icon to choose **Auto** or a resolution offered by YouTube for that preview. The available choices depend on the video and player. Captions sit above the timeline.
- Press **Enter** to pause or resume the active preview. In full screen, you can also click the picture. Use the **←** and **→** keys or the buttons below the timeline to jump back or forward 10 seconds.
- **Exit full screen** stops playback and returns to your feed. At the end, choose **Replay** to start over in full screen or **Exit** to return to your feed.
- **Open video** opens the regular video or Short in a new tab and leaves your feed in place.
- The extension requests access to `www.youtube.com` to handle thumbnail clicks and read each video's transcript in a muted background tab. It closes the tab when finished. The extension does not send captions to an AI service or require an account or API key.
- Quick Summary adds a **Watched** badge when a recap finishes or when you exit a full-screen preview, even partway through. Exiting stops playback and keeps your place in the feed. Your recaps and saved list stay intact. The badge stays in this Chrome profile across restarts. It leaves the thumbnail available and does not update your YouTube account history.
- Summary, title verdict, and timestamp are based on captions. The panel reports when captions are missing or inaccessible and labels results based on a sample of a long transcript.
- Chrome 138 or later and a device that supports [Chrome's on-device AI](https://developer.chrome.com/docs/ai/prompt-api) are required. The first model download needs internet access.
