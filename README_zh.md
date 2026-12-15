# Live Photo Gallery：在 Obsidian 里播放 iPhone 实况照片

[English](README.md) · 简体中文

**Live Photo Gallery** 是 [linzuolvke](https://github.com/linzuolvke) 开发的 Obsidian 桌面插件。选中 iPhone 导出的 HEIC 或 JPEG，插件会自动匹配同一目录下的同名 MOV，在 Markdown 笔记里播放实况照片（Live Photos）。实况和静态照片可以放在同一个横向图集里，逐张加标注、旋转。文件只在本机处理。

**[下载 0.2.2 安装包](https://github.com/linzuolvke/obsidian-live-photo-gallery/releases/download/0.2.2/live-photo-gallery-0.2.2.zip)** · [最新版本](https://github.com/linzuolvke/obsidian-live-photo-gallery/releases/latest) · [反馈问题](https://github.com/linzuolvke/obsidian-live-photo-gallery/issues)

## 如何安装插件？

插件尚未上架 Obsidian 社区插件市场。请从 GitHub 下载上方的安装包，不要选自动生成的 Source code。

1. 解压安装包，把整个 `live-photo-gallery` 文件夹放入目标库的 `.obsidian/plugins/` 目录。如果库使用自定义配置目录，换成那个目录。Mac 访达用 Command + Shift + . 显示隐藏文件。
2. 检查路径为 `.obsidian/plugins/live-photo-gallery/main.js`，同层应有 `manifest.json` 和 `styles.css`。不要多套一层文件夹。
3. 重新打开 Obsidian，在「设置 → 第三方插件」中启用 Live Photo Gallery。仅在信任插件代码时启用。桌面版要求 Obsidian 1.6 或更高。
4. 另一台电脑也要安装并启用插件。同步笔记时同时同步附件目录，插件本身不负责同步。

## 如何在 Obsidian 里导入和播放实况照片？

1. 在 Mac「照片」里选中一张实况照片，选择「文件 → 导出 → 导出未修改的原片」。导出后通常是同名的两个文件，例如 `IMG_1234.HEIC` 和 `IMG_1234.MOV`。请保留这两个原片。[苹果导出说明](https://support.apple.com/zh-cn/guide/photos/-pht6e157c5f/mac)
2. 打开笔记进入编辑模式，光标放在空行。在左侧工具栏点图片图标，或用 Command + P / Ctrl + P 搜索「插入实况图集」。
3. 在访达或文件资源管理器里选照片。可一次选多张，调序或逐张写标注。核对清单后点「插入」。导入时请勿切换或编辑笔记。
4. 在阅读视图中打开图集，或在实时预览中将光标移出图集代码块。点左上角 LIVE 播放。源码模式显示的是附件路径。

### HEIC 和 MOV 要一起选吗？

| 同一目录里的文件 | 需要选什么 | 导入结果 |
| --- | --- | --- |
| `IMG_1234.HEIC` 和 `IMG_1234.MOV` | 只选 HEIC | 自动配对，可以播放 |
| `Beach.JPG` 和 `beach.mov` | 只选 JPG | 大小写不同也能配对 |
| `Pier.jpg` 和 `Pier.mp4` | 两个都选 | 可以播放，MP4 不会自动匹配 |
| 只有 `Sky.HEIC` | 只选 HEIC | 显示静态照片 |

插件只查找同一文件夹，不搜索子文件夹。按文件名配对，不核对苹果内部标识。不同来源的同名照片应分开导入。支持 HEIC、HEIF、JPG、JPEG，单张图片上限 64 MiB，单段视频上限 256 MiB。

## 图集操作

- 首次进入可见区域及翻页时默认播放一次，初始静音，播放结束返回原照片。可在插件设置中关闭自动播放，系统偏好减少动态效果时也不自动播放。
- 单击画面、按空格或点 LIVE 播放或停止；按住画面循环，松手回到封面。
- 左右拖动、横滑触控板、点击箭头或底部圆点翻页。点过图集后也可用左右方向键。
- 原笔记中只隔空行的相邻图集会合并显示为一个横向图集，不改原文。中间有文字、标题或分隔线时保留为两个图集。重复插入同一张图会保留两页。
- 在原笔记中点右下角铅笔编辑当前页的标注，清空并保存可移除。标注随图翻页，存入对应的 Markdown 行，不写进照片。静态照片不显示 LIVE 和声音按钮，点击可放大。
- 左下角切换声音，右下角放大，Esc 退出大图。原片没有音轨时不会产生声音。
- 点铅笔左边的旋转按钮，当前页逆时针旋转 90°，点四次恢复原方向。封面和视频同步旋转，方向保存在笔记里，不会改动原文件或引用同一张图的其他页面。

## 常见问题

### 为什么导入的实况照片不会动？

只有 HEIC 不能还原动态画面。先检查导出时是否保留了 MOV，扩展名前的文件名是否相同。从「照片」直接拖入时，插件可能拿不到文件路径，改为从访达选择导出的两个原片。若已显示 LIVE 但没有自动播放，先点 LIVE 试播，再检查插件自动播放设置和系统的「减少动态效果」选项。

### 能在 iPhone、Mac 和 Windows 上用吗？

iPhone 是照片来源。插件只在 Obsidian 桌面版运行，不支持 iOS、Android 或安卓单文件动态照片。

- 建议 Mac 导入，两端播放。Mac 通过系统的 sips 处理 HEIC；视频优先使用已安装的 FFmpeg，找不到时使用系统 avconvert。
- 在 Windows 导入 HEIC 或视频需要新版 [FFmpeg](https://ffmpeg.org/download.html)，应包含 libx264、AAC 及对应原片的解码能力。将 ffmpeg.exe 所在目录加入 PATH，或使用 `C:\ffmpeg\bin\ffmpeg.exe`，然后彻底退出并重开 Obsidian。只查看已转换的图集不需要 FFmpeg。Windows 尚未实机验证；部分 HEIC 编码无法解码时，改用同名 JPEG + MOV 或在 Mac 导入。

### 照片存在哪里？会上传吗？

- 插件不上传照片，也不读取苹果「照片」图库数据库。换电脑时需要安装插件并同步笔记和附件目录。
- 默认附件目录为库内 `Live Photos/`，可以在设置中更改。静态图只存一张 JPG，实况图另存一段 MP4 播放版，不自动备份 HEIC 或 MOV，不会删除或移动原片。转码不保证保留 HDR、编辑效果或所有元数据；分享前注意照片可能含位置信息。
- 同名同内容且目录相同时复用已生成的附件。中途失败不会插入残缺图集，之前已生成的播放版可能仍在目录中。重新选择同一组即可复用。

### Markdown 笔记里实际保存了什么？

每行对应一张图。下面第一张带视频和标注，第二张是逆时针旋转 90° 的静态图。使用时把示例路径换成自己库内已有文件的相对路径。

```live-gallery
{"cover":"Live Photos/Beach.jpg","video":"Live Photos/Beach.mp4","caption":"海边"}
{"cover":"Live Photos/Tower.jpg","rotation":-90}
```

可以在源码模式调整行的顺序。移动或改名附件时需要手动更新路径。清理「未引用附件」时排除图集目录，普通附件清理工具未必识别代码块中的路径。

## 验证范围

- 源码目录运行 `node --test test.cjs` 可检查配对、路径、笔记保护和复用逻辑。安装包不需要 Node.js 或测试文件。
- 用生成的实况样本在 Mac 转码，验证了封面和视频音轨。在模拟 Obsidian 接口的 Chromium 测试页验证了导入交互、播放、翻页和放大。
- 0.2.0 的自动找 MOV、纯静态导入、相邻图集及标注单独做了本地测试。浏览器模拟了深色主题的图片变暗、相邻图集、静态图和两种模式下修改标注。
- 0.1.0 在 Mac 独立测试库用两组真实 iPhone 竖拍原片（HEIC + MOV）完成配对、导入、实时预览、阅读模式、翻页、放大、静音切换及重开笔记检查。再次导入同一组文件后仍只有两张封面和两段视频。检查了音轨和静音状态，未验证扬声器实际出声。
- 首次实时预览时有一次视频帧推进但画面透明的采样，第二次复测画面可见，原因尚未确定。Windows 实机及真实横拍原片仍待验证。建议先用测试笔记和一组照片验证，再批量导入。

## 许可证

[MIT](LICENSE) · 2026 [linzuolvke](https://github.com/linzuolvke)
