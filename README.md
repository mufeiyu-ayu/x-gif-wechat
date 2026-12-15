# <img src="assets/smile.svg" width="32" alt=""> X GIF Saver

**English** · [简体中文](README.zh-CN.md)

Right-click a GIF on X (Twitter) and save it as a **looping GIF** or an **MP4**. If a post has several GIFs, you can download just the one you want.

X GIF Saver runs in **Chrome 116+ on desktop**. It uses Manifest V3 and converts videos in your browser. You don’t need a separate app or a conversion server.

<p align="center">
  <img src="docs/menu-en.webp" alt="The three save options below X’s Copy GIF address menu" width="52%">
  <img src="docs/settings-en.webp" alt="Extension settings for the save folder, language, and video support" width="43%">
</p>

## Install

1. Select **Code → Download ZIP** on GitHub and extract the archive, or clone this repository.
2. Open `chrome://extensions/` and turn on **Developer mode**.
3. Click **Load unpacked** and select the folder that contains [manifest.json](manifest.json).
4. Refresh any open X tabs. Pin the extension to the toolbar for quick access to settings.

To update, replace the files in the same folder, click **Reload** on the extensions page, and refresh X.

## Save a GIF

On `x.com` or `twitter.com`, right-click the GIF you want. Choose a format from the extension menu next to X’s **Copy GIF address** option. Hold **Shift** while right-clicking to skip the extension menu.

| Format | What you get | Best for |
| --- | --- | --- |
| **Sticker GIF** | A looping GIF up to 950 KB | Chat and custom stickers |
| **HD GIF** | A looping GIF up to 4.5 MB | More detail and smoother motion |
| **Original MP4** | The full video without re-encoding, favoring higher bitrates when available | Archiving and editing |

X typically plays GIFs as silent, looping videos. To create a GIF, the extension adjusts the resolution, frame rate, and color palette. It exports a GIF89a file that loops indefinitely. If it can’t meet the size limit, it shows an error. Autoplay and sticker support depend on the receiving app and its settings.

- To use the menu on regular videos, turn on **Enable on Videos** in the extension popup. It’s off by default.
- GIF conversion uses the first **12 seconds** of a video and accepts source files up to **45 MB**. These limits don’t apply to MP4 downloads.
- Each tab processes one job at a time. Keep the tab open until the status message in the bottom-right corner confirms the save.

## Choose a save folder

By default, files go to Chrome’s downloads folder. To save all three formats elsewhere, click the extension icon, select **Choose folder** under **Save to**, and grant write access. You can also choose a folder in the **User Guide**.

- Select **Change** to switch folders. Canceling keeps your previous choice. The reset arrow restores Chrome’s default location.
- If you see **Allow**, Chrome remembers your folder and needs permission to write to it again. Approve the prompt to continue a pending save.
- The extension writes directly to custom folders, so these files may not appear in Chrome’s download history. It adds a number to duplicate filenames, such as `clip (1).gif`.
- If you set a relative subfolder in an earlier version, it stays in use until you choose a folder or reset the location on this device.

## Troubleshooting

**Why is the menu missing, or why can’t the extension find the video?**

Check that the extension is enabled and refresh X. For a quote post, carousel, or expanded media viewer, play the GIF first, then right-click it again. The extension needs a direct link to a complete MP4 for the selected item.

**What if Chrome can’t access a folder I already picked?**

Click **Allow** if it appears. If the folder has moved, was deleted, or is blocked by the browser, choose another folder or reset the location. The extension won’t silently save your file elsewhere.

**Can I download the sample images in the User Guide?**

The samples let you preview the menu and compare formats. To download a GIF, open a post on X.

## Permissions and privacy

| Access | Purpose |
| --- | --- |
| `x.com`, `twitter.com` | Read media metadata, identify the item you right-click, and show the menu and progress |
| `video.twimg.com` | Fetch the selected video |
| `downloads` | Save files to Chrome’s downloads folder and track their status |
| `storage` | Store preferences and temporary download state |
| `offscreen` | Create and release temporary Blob URLs for GIF downloads |

The extension temporarily caches post IDs, author names, and media URLs in page memory. It fetches video from X and converts it locally. It doesn’t upload media to the developer’s servers.

The custom folder handle stays in the extension’s local IndexedDB on this device. Chrome can sync your language and video preferences across devices.

## Development

Load the source directly in Chrome. No build step is required. The interface supports English, Simplified Chinese, Traditional Chinese, Japanese, Korean, and Spanish.

| Files | Purpose |
| --- | --- |
| [inject.js](inject.js) · [content.js](content.js) | Match media to the player, handle right-clicks, and queue conversions |
| [lib/encoder.js](lib/encoder.js) | Sample frames, quantize colors, and enforce GIF size limits |
| [background.js](background.js) · [offscreen.js](offscreen.js) | Fetch videos, save files, and manage temporary resources |
| [lib/save-folder.js](lib/save-folder.js) | Select folders, request access, and store the local directory handle |
| [popup.html](popup.html) · [guide.html](guide.html) | Extension settings and interactive guide |

Run this command from the repository root to package the current commit without documentation, screenshots, or Git metadata.

```sh
git archive --format=zip --output=x-gif-wechat.zip HEAD -- \
  manifest.json THIRD_PARTY_LICENSES.txt _locales assets icons lib \
  background.js content.js inject.js offscreen.html offscreen.js \
  popup.html popup.css popup.js guide.html guide.css guide.js ui.css
```

GIF encoding uses [gifenc 1.0.3](https://github.com/mattdesl/gifenc). See [Third-party licenses](THIRD_PARTY_LICENSES.txt).
