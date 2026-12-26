# Quick Summary for YouTube

Quick Summary plays YouTube videos and Shorts inside their thumbnails. Drag the timeline to skip around or adjust the volume beside the speaker. Right-click a thumbnail or playing preview to save it for later or request a caption-based recap and title match verdict in the Chrome side panel.

Full-screen previews include volume, captions, and a choice of available resolutions. Click the full-screen picture to pause or resume. When it ends, choose **Replay** or **Exit**. **Exit full screen** stops playback and marks the thumbnail **Watched** in this Chrome profile while keeping your place in the feed. **Open video** opens the video in a new tab and keeps your place in the feed.

## Install from source

Open `chrome://extensions`, turn on **Developer mode**, and use **Load unpacked** to select the `extension` directory. See the [extension guide](extension/README.md) for controls and Chrome requirements.

## Build a ZIP

Run `python3 scripts/package.py` from the repository root. The package is written to `dist/Quick Summary.zip`.

## Privacy

Read the [Quick Summary privacy policy](PRIVACY.md).
