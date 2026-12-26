# Quick Summary for YouTube

Quick Summary reads YouTube captions and gives you a recap with key details, a verdict on whether the video delivers on its title, and a timestamp when the captions support one.

## Install in Chrome for Windows

1. Extract the ZIP to a folder you plan to keep. Open `chrome://extensions` in Chrome and turn on **Developer mode**.
2. Click **Load unpacked** and select the extracted **Quick Summary** folder that contains `manifest.json`.
3. Open or refresh YouTube. Click a video or Shorts thumbnail to play it in place, and click again to stop. Select **Full screen** to expand the preview or **Open video** to go to the normal YouTube watch page. To get a recap, right-click a thumbnail or video title and choose **Quick Summary for YouTube → Quick Summary**.
4. If the panel shows **Set up AI**, click it once. Keep the panel open while Chrome downloads its on-device model.

## Save for later

Right-click a YouTube thumbnail, video title, or playing preview. Choose **Quick Summary for YouTube → Save for later**. Click **View list** in the confirmation, choose **Open saved list** from the same menu, or open the **Saved** tab in the side panel. Click a saved title to watch it in a new tab. Use **×** to remove that entry.

The list is local to this Chrome profile and survives restarts. A video appears once even if you save it twice. Saving leaves your recaps, watched marks and YouTube Watch Later playlist unchanged.

## What the extension uses

- Use **Quick Summary** on several videos to queue them in the side panel. Up to three recaps can run at once and each video keeps its own result. The toolbar icon also works on a video page.
- Thumbnail playback starts only on click, with sound, and continues when you switch tabs or apps. Drag the bottom timeline to jump forward or back. Hover over it to see a time. Drag the white volume slider or click the speaker to mute and restore the previous volume. In full screen, click **CC on** to turn captions off or **CC off** to bring them back for the current preview. The button is disabled when captions are unavailable. **Exit full screen** returns to the thumbnail while playback continues. Starting a different thumbnail ends the previous preview. Click a video title to open it directly.
- The extension requests access to `www.youtube.com` to handle thumbnail clicks and read each video's transcript in a muted background tab. It closes the tab when finished. The extension does not send captions to an AI service or require an account or API key.
- Quick Summary marks finished recaps as watched in this Chrome profile. Matching video and Shorts thumbnails display a Watched badge and remain available for preview or normal playback after a refresh or browser restart.
- Summary, title verdict, and timestamp are based on captions. The panel reports when captions are missing or inaccessible and labels results based on a sample of a long transcript.
- Chrome 138 or later and a device that supports [Chrome's on-device AI](https://developer.chrome.com/docs/ai/prompt-api) are required. The first model download needs internet access.
