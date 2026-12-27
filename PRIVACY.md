# Privacy Policy for Quick Summary for YouTube

Updated December 27, 2026.

## Information the extension uses

Quick Summary reads the YouTube link or video identifier you select. For a requested recap, it also reads the video's title, available captions, and caption timestamps. It uses this information to preview the selected video, write a recap, assess the title, and identify a relevant timestamp when the captions support one.

## Processing and storage

Chrome's built-in AI processes the title and captions on your device. Chrome may download the on-device model during setup. The extension keeps its pending recap requests and results in Chrome's session storage. You can remove a result with the × on its card. Recaps are cleared when the browser session ends.

Starting with version 1.1.15, Quick Summary stores completed recap video IDs in this Chrome profile in extension local storage. Versions 1.1.15 and 1.1.16 use the IDs to hide those thumbnails on YouTube Home. Starting with version 1.1.17, the IDs are used to display a Watched badge on matching YouTube thumbnails, including after a refresh or browser restart. This list is stored on the device and is removed when you uninstall the extension.

Starting with version 1.1.20, choosing **Save for later** stores the video ID, title, whether it is a Short, and the time you saved it in extension local storage in this Chrome profile. Quick Summary uses those details to display your saved list and open videos you select. The list stays on this device across restarts. Remove individual entries with **×** in the **Saved** tab. Uninstalling the extension removes the list. Saving a video does not add it to a YouTube playlist or request a recap.

Starting with version 1.1.21, the full-screen player reads the resolutions YouTube offers for the current preview. When you choose a resolution, Quick Summary temporarily reads YouTube's saved quality preference so it can restore it after the change. It does not save a copy of that preference.

Starting with version 1.1.23, exiting a full-screen preview also stores the selected video ID for the local Watched badge, even if you exit before the end. Quick Summary does not send this mark to YouTube or store a viewing time or playback position. It briefly remembers the feed position on the page so it can return you to the same spot.

Starting with version 1.1.24, each preview starts with captions off. Quick Summary temporarily reads YouTube’s caption preference so it can restore that setting if the preview player changes it. It keeps the previous value in memory for the preview and does not save a separate copy.

When you request a recap, the extension opens a muted background YouTube tab to read available captions and closes the tab after the request. Your browser makes the YouTube requests needed to load or preview the selected video. Google's handling of activity on YouTube and Chrome is described in the [Google Privacy Policy](https://policies.google.com/privacy).

## Sharing and use

Quick Summary does not send video selections, captions, or recaps to an external AI service or a server operated by the extension developer. It does not use these data for advertising, sell them, or share them with data brokers. The extension's use of information received from Google APIs adheres to the [Chrome Web Store User Data Policy and its Limited Use requirements](https://developer.chrome.com/docs/webstore/program-policies/limited-use).

## Contact

For privacy questions, use the publisher contact on the Chrome Web Store listing. For general support, use the [project's issue tracker](https://github.com/LoPhatMelk/quick-summary-youtube/issues).
