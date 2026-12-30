# Quick Summary for YouTube

Quick Summary plays YouTube videos and Shorts inside their thumbnails. Hover over the timeline to see the time and the nearest preview image YouTube provides. This works in a thumbnail or in full screen without moving playback. Drag the timeline to seek or adjust the volume beside the speaker. Switching tabs keeps the preview playing. Refreshing YouTube stops it. Right-click a thumbnail or playing preview to save it for later or request a caption-based recap and title match verdict in the Chrome side panel.

Click **CC** beside the volume slider in the thumbnail or at the top right in full screen. Captions start off for each new preview. Your choice carries over when you expand the video. Use **Aa** next to **CC** to set the caption size from 75% to 200%. Quick Summary remembers your choices separately in this Chrome profile. Tiles start at 150% and full screen starts at 100%.

Full screen shows the video title at the top and offers a choice of available resolutions. Press **Enter** to pause or resume the active preview. In full screen, you can also click the picture to pause or resume. Use **←** and **→** or the buttons below the timeline to jump back or forward 10 seconds. When it ends, choose **Replay** or **Exit**. **Exit full screen** stops playback and marks the thumbnail **Watched** in this Chrome profile while keeping your place in the feed. **Open video** opens the video in a new tab and keeps your place in the feed.

## Fact Check in 1.2.0

Right-click a video and choose **Fact Check**, or use the button on a recap. Review up to five timestamped caption statements before choosing **Check selected**. The extension sends the displayed search terms for selected claims to English Wikipedia and Europe PMC. Chrome compares the returned passages on your device. Each result links to the article or research record used. You can inspect the passage, jump back to the original video or mark a claim as an opinion.

Opinion, prediction and unclear labels carry no rating. A missing source leaves a claim unverified. The checks cover selected captions and a limited set of English sources. Results can miss context, especially with automatically generated captions, new events and material shown only on screen.

## Install from source

Open `chrome://extensions`, turn on **Developer mode**, and use **Load unpacked** to select the `extension` directory. See the [extension guide](extension/README.md) for controls and Chrome requirements.

## Build a ZIP

Run `python3 scripts/package.py` from the repository root. The package is written to `dist/Quick Summary.zip`.

## Fact Check tests

Run `node --test tests/test-claims.mjs` for claim and evidence rules. In the project's muted Linux Chrome harness, run `node tests/test-fact-check.mjs extension` with a disposable test profile for the side panel, opt-in, source links, cancellation and session state. The panel test uses fixtures. The separate `node tests/test-fact-check-live.mjs extension` test needs a profile with Chrome's model, live YouTube captions and internet access. It intentionally searches the two source services for a public science claim.

## Privacy

Read the [Quick Summary privacy policy](PRIVACY.md).
