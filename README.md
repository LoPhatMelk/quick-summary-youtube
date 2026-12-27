# Quick Summary for YouTube

Quick Summary plays YouTube videos and Shorts inside their thumbnails. Drag the timeline to skip around or adjust the volume beside the speaker. Right-click a thumbnail or playing preview to save it for later or request a caption-based recap and title match verdict in the Chrome side panel.

Full-screen previews include volume, captions, and a choice of available resolutions. Captions start off for each preview. Press **Enter** to pause or resume the active preview. In full screen, you can also click the picture to pause or resume. Use **←** and **→** or the buttons below the timeline to jump back or forward 10 seconds. When it ends, choose **Replay** or **Exit**. **Exit full screen** stops playback and marks the thumbnail **Watched** in this Chrome profile while keeping your place in the feed. **Open video** opens the video in a new tab and keeps your place in the feed.

## Install from source

Open `chrome://extensions`, turn on **Developer mode**, and use **Load unpacked** to select the `extension` directory. See the [extension guide](extension/README.md) for controls and Chrome requirements.

## Build a ZIP

Run `python3 scripts/package.py` from the repository root. The package is written to `dist/Quick Summary.zip`.

## Privacy

Read the [Quick Summary privacy policy](PRIVACY.md).
