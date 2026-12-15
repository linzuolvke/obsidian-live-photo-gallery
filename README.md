# Live Photo Gallery

English · [简体中文](README_zh.md)

Play iPhone Live Photos inside an Obsidian note. Select the stills and the plugin looks for matching MOV files beside them. Photos without a video stay in the same swipeable gallery as still images.

**[Download 0.2.1 for Obsidian desktop](https://github.com/linzuolvke/obsidian-live-photo-gallery/releases/download/0.2.1/live-photo-gallery-0.2.1.zip)** · [Release notes](https://github.com/linzuolvke/obsidian-live-photo-gallery/releases/tag/0.2.1)

## Install

Requires Obsidian desktop 1.6.0 or newer. The plugin interface is currently in Chinese.

1. Unzip the download above, not GitHub's automatic **Source code** archive.
2. Put the extracted `live-photo-gallery` folder in your vault's `.obsidian/plugins/` directory. Check that `main.js`, `manifest.json` and `styles.css` are directly inside `live-photo-gallery`.
3. Restart Obsidian and enable **Live Photo Gallery** in **Settings > Community plugins**.

## Import a gallery

1. In Photos on Mac, [export unmodified originals](https://support.apple.com/guide/photos/pht6e157c5f/mac). Keep each photo and video together, for example `IMG_1234.HEIC` and `IMG_1234.MOV`.
2. Open a note in editing mode, place the cursor on a blank line and run **插入实况图集** (Insert Live Photo Gallery) from the command palette or the images icon in the ribbon.
3. Select one or more HEIC, HEIF, JPG or JPEG files. Check the preview, reorder items and add captions, then click **插入** (Insert). Keep the note open and unchanged until import finishes.
4. Switch to Reading view or move the cursor outside the code block in Live Preview.

Automatic pairing looks in the selected photo's own directory, ignoring filename case. It does not verify Apple's internal asset identifiers. If the file picker cannot supply a path, select the matching MOV or MP4 manually. Import unrelated sets with identical filenames separately. Limits: 64 MiB per photo and 256 MiB per video.

## Browse and edit

- Click **LIVE** or press Space to play. Hold to loop and release to return to the still photo. Autoplay starts muted and respects reduced motion; you can disable it in settings.
- Swipe, drag, click the dots or use the arrow keys with the gallery focused. Adjacent gallery blocks separated only by blank lines display as one gallery. Put text or a divider between blocks to keep them separate.
- Use the pencil to edit the current caption. Rotate the photo and its video together by 90 degrees counterclockwise per click. Both edits are saved in the note without changing the originals.
- Toggle sound for clips with audio, or expand the view and press Esc to leave it.

## Compatibility and storage

**macOS:** Conversion uses the built-in `sips` and either a local FFmpeg installation or the system's `avconvert`.

**Windows:** Importing HEIC or video requires a recent [FFmpeg](https://ffmpeg.org/download.html) build with the appropriate decoders, libx264 and AAC. Put it on PATH or at `C:\ffmpeg\bin\ffmpeg.exe` and restart Obsidian. Playback of converted galleries does not require FFmpeg. Windows has not yet been tested on a physical machine. Try one pair before a large import.

Conversion happens locally. The plugin does not upload media, read the Photos library database or sync your vault. It writes JPG covers and optional MP4 videos to `Live Photos/` by default. Keep your originals: playback copies may not preserve HDR, edits or all metadata. Check for location metadata before sharing. On another computer, install the plugin and sync the note **and** its media folder.

Each line of a `live-gallery` block describes one item using vault-relative paths:

```live-gallery
{"cover":"Live Photos/Beach.jpg","video":"Live Photos/Beach.mp4","caption":"At the shore"}
{"cover":"Live Photos/Tower.jpg","rotation":-90}
```

If you rename or move an attachment, update its path in the note. Exclude the media folder from unused-attachment cleanup tools that cannot read these blocks.

## Development

No build step is needed. Run `node --test test.cjs` to check pairing, path handling, attachment reuse and note edits. The tests and Node.js are not required for installation.

## License

[MIT](LICENSE) · 2026 meyegaogao
