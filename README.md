# Live Photo Gallery for Obsidian

English · [简体中文：在 Obsidian 里播放 iPhone 实况照片](README_zh.md)

**Live Photo Gallery** is a desktop Obsidian plugin by [linzuolvke](https://github.com/linzuolvke) that plays iPhone Live Photos inside Markdown notes. Select a HEIC or JPEG and the plugin pairs it with the matching MOV in the same folder. Browse Live Photos and stills in one swipeable gallery, add captions and rotate individual images. Processing stays on your computer.

**[Download 0.2.2 (ZIP)](https://github.com/linzuolvke/obsidian-live-photo-gallery/releases/download/0.2.2/live-photo-gallery-0.2.2.zip)** · [Latest release](https://github.com/linzuolvke/obsidian-live-photo-gallery/releases/latest) · [Report an issue](https://github.com/linzuolvke/obsidian-live-photo-gallery/issues)

## How do I install the plugin?

Install from GitHub on Obsidian desktop 1.6.0 or newer. The interface is in Chinese. This plugin is not listed in the Obsidian community directory.

1. Unzip the download above, not GitHub's automatic **Source code** archive.
2. Put the extracted `live-photo-gallery` folder in your vault's `.obsidian/plugins/` directory. Check that `main.js`, `manifest.json` and `styles.css` are directly inside `live-photo-gallery`.
3. Restart Obsidian and enable **Live Photo Gallery** in **Settings > Community plugins**.

## How do I play iPhone Live Photos in Obsidian?

1. In Photos on Mac, [export unmodified originals](https://support.apple.com/guide/photos/pht6e157c5f/mac). Keep each photo and video together, for example `IMG_1234.HEIC` and `IMG_1234.MOV`.
2. Open a note in editing mode, place the cursor on a blank line and run **插入实况图集** (Insert Live Photo Gallery) from the command palette or the images icon in the ribbon.
3. Select one or more HEIC, HEIF, JPG or JPEG files. Check the preview, reorder items and add captions, then click **插入** (Insert). Keep the note open and unchanged until import finishes.
4. Switch to Reading view or move the cursor outside the code block in Live Preview.

### Which files should I select?

| Files in one folder | Select | Result |
| --- | --- | --- |
| `IMG_1234.HEIC` + `IMG_1234.MOV` | Just the HEIC | A playable Live Photo |
| `Beach.JPG` + `beach.mov` | Just the JPG | A playable pair, even with different capitalization |
| `Pier.jpg` + `Pier.mp4` | Both files | A playable pair; only MOV is found automatically |
| `Sky.HEIC` alone | Just the HEIC | A still photo |

Pairing uses filenames, not Apple's internal asset identifiers. Import unrelated sets with identical filenames separately. Limits: 64 MiB per photo and 256 MiB per video.

## Browse and edit

- Click **LIVE** or press Space to play. Hold to loop and release to return to the still photo. Autoplay starts muted and respects reduced motion; you can disable it in settings.
- Swipe, drag, click the dots or use the arrow keys with the gallery focused. Adjacent gallery blocks separated only by blank lines display as one gallery. Put text or a divider between blocks to keep them separate.
- Use the pencil to edit the current caption. Rotate the photo and its video together by 90 degrees counterclockwise per click. Both edits are saved in the note without changing the originals.
- Toggle sound for clips with audio, or expand the view and press Esc to leave it.

## Troubleshooting and compatibility

### Why does my Live Photo appear as a still image?

A HEIC alone cannot supply the motion. Check that you exported both originals and that their names match before the extension. If the file picker cannot provide a local path, select both files manually. If you see **LIVE** but playback does not start automatically, click **LIVE** and check the autoplay and reduced motion settings.

### Does it work on iPhone, Mac and Windows?

iPhone is the source of the photos. The plugin runs on desktop Obsidian, not on iOS or Android. Android single-file Motion Photos are not supported.

**macOS:** Conversion uses the built-in `sips` and either a local FFmpeg installation or the system's `avconvert`.

**Windows:** Importing HEIC or video requires a recent [FFmpeg](https://ffmpeg.org/download.html) build with the appropriate decoders, libx264 and AAC. Put it on PATH or at `C:\ffmpeg\bin\ffmpeg.exe` and restart Obsidian. Playback of converted galleries does not require FFmpeg. Windows has not yet been tested on a physical machine. Try one pair before a large import.

### Where are my photos stored? Can I sync them to another computer?

The plugin writes JPG covers and optional MP4 videos to `Live Photos/` in your vault by default. It does not upload media, read the Photos library database or sync your vault. On another computer, install the plugin and sync the note **and** its media folder. Keep your originals: playback copies may not preserve HDR, edits or all metadata. Check for location metadata before sharing.

### What does a gallery look like in Markdown?

Each line of a `live-gallery` block describes one item. Replace these sample paths with paths to existing files relative to your vault root:

```live-gallery
{"cover":"Live Photos/Beach.jpg","video":"Live Photos/Beach.mp4","caption":"At the shore"}
{"cover":"Live Photos/Tower.jpg","rotation":-90}
```

If you rename or move an attachment, update its path in the note. Exclude the media folder from unused-attachment cleanup tools that cannot read these blocks.

## Development

No build step is needed. Run `node --test test.cjs` to check pairing, path handling, attachment reuse and note edits. The tests and Node.js are not required for installation.

## License

[MIT](LICENSE) · 2026 [linzuolvke](https://github.com/linzuolvke)
