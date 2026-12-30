# Privacy Policy for Quick Summary for YouTube

Updated December 30, 2026.

## Information the extension uses

Quick Summary reads the YouTube link or video identifier you select. It reads the title from the selected thumbnail to display it in full screen. For a requested recap or fact check, it also reads the video's title, available captions, and caption timestamps. It uses this information to preview the selected video, write a recap, assess the title, identify statements to check, and find relevant timestamps in the captions.

## Processing and storage

Chrome's built-in AI processes the title and captions on your device. Chrome may download the on-device model during setup. The extension keeps its pending recap requests and results in Chrome's session storage. You can remove a result with the × on its card. Recaps are cleared when the browser session ends.

Starting with version 1.1.15, Quick Summary stores completed recap video IDs in this Chrome profile in extension local storage. Versions 1.1.15 and 1.1.16 use the IDs to hide those thumbnails on YouTube Home. Starting with version 1.1.17, the IDs are used to display a Watched badge on matching YouTube thumbnails, including after a refresh or browser restart. This list is stored on the device and is removed when you uninstall the extension.

Starting with version 1.1.20, choosing **Save for later** stores the video ID, title, whether it is a Short, and the time you saved it in extension local storage in this Chrome profile. Quick Summary uses those details to display your saved list and open videos you select. The list stays on this device across restarts. Remove individual entries with **×** in the **Saved** tab. Uninstalling the extension removes the list. Saving a video does not add it to a YouTube playlist or request a recap.

Starting with version 1.1.21, the full-screen player reads the resolutions YouTube offers for the current preview. When you choose a resolution, Quick Summary temporarily reads YouTube's saved quality preference so it can restore it after the change. It does not save a copy of that preference.

Starting with version 1.1.23, exiting a full-screen preview also stores the selected video ID for the local Watched badge, even if you exit before the end. Quick Summary does not send this mark to YouTube or store a viewing time or playback position. It briefly remembers the feed position on the page so it can return you to the same spot.

Starting with version 1.1.24, each preview starts with captions off. Quick Summary temporarily reads YouTube’s caption preference so it can restore that setting if the preview player changes it. It keeps the previous value in memory for the preview and does not save a separate copy.

Starting with version 1.2.0, **Fact Check** identifies statements and suggests short search terms on this device. The extension keeps selected caption excerpts, timestamps, search terms, opinion overrides and evidence in Chrome session storage for this window. Dismiss a check with **×** to remove it. Closing the window clears that window's queue. Starting a fact check does not add a Watched badge.

Starting with version 1.2.2, Quick Summary stores your chosen caption sizes for thumbnails and full screen in extension local storage in this Chrome profile. The settings stay on this device.

When it needs captions for a recap or fact check, the extension opens a muted background YouTube tab to read available captions and closes the tab after the request. Your browser makes the YouTube requests needed to load or preview the selected video. Starting with version 1.2.3, hovering over the timeline can load a sheet of preview images from YouTube’s image servers. Quick Summary does not save your hover history. Google's handling of activity on YouTube and Chrome is described in the [Google Privacy Policy](https://policies.google.com/privacy).

## Optional source lookups

Only clicking **Check selected** sends the displayed terms for checked claims to [English Wikipedia](https://foundation.wikimedia.org/wiki/Policy:Privacy_policy) and [Europe PMC at EMBL-EBI](https://www.ebi.ac.uk/data-protection/privacy-notice/embl-ebi-public-website/). These searches can reveal topics, names or other words from captions. Uncheck a claim or leave the panel without searching to keep its terms on your device. Ordinary recaps do not search these services.

Your browser contacts the services directly. They receive the search terms and normal connection information such as your IP address. The searches omit cookies and the referring page. The extension does not attach a video link or identifier, the full transcript, a recap or an account identifier. Chrome compares returned text locally. Opening a link takes you to that site's page under its own privacy practices. Cancelling a search does not recall requests already sent.

## Use of information

Quick Summary does not send video selections, captions, or recaps to an external AI service or a server operated by the extension developer. It does not use these data for advertising, sell them, or share them with data brokers. The extension's use of information received from Google APIs adheres to the [Chrome Web Store User Data Policy and its Limited Use requirements](https://developer.chrome.com/docs/webstore/program-policies/limited-use).

## Contact

For privacy questions, use the publisher contact on the Chrome Web Store listing. For general support, use the [project's issue tracker](https://github.com/LoPhatMelk/quick-summary-youtube/issues).
