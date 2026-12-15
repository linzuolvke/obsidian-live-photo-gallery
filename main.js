'use strict';

// File-system access outside the vault is confined to the desktop import dialog.
const { Plugin, PluginSettingTab, Setting, Modal, MarkdownView, MarkdownRenderChild,
    Notice, TFile, setIcon, normalizePath } = require('obsidian');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const { createHash } = require('crypto');
const run = require('util').promisify(require('child_process').execFile);

const LANG = 'live-gallery';
const ACCEPT = '.heic,.heif,.jpeg,.jpg,.mov,.mp4';
const DEFAULT_FOLDER = 'Live Photos';
const MiB = 1024 * 1024;

function selectedPath(file) {
    try {
        return require('electron').webUtils?.getPathForFile(file) || file.path || '';
    } catch {
        return file.path || '';
    }
}

function pairFiles(files, resolvePath = selectedPath) {
    const groups = new Map();
    for (const file of files) {
        const match = /^(.+)\.(heic|heif|jpe?g|mov|mp4)$/i.exec(file.name);
        if (!match) continue;
        const location = resolvePath(file);
        const dir = path.isAbsolute(location) ? path.dirname(location) : '';
        const stem = match[1].normalize('NFC').toLowerCase();
        const id = JSON.stringify([dir, stem]);
        if (!groups.has(id)) groups.set(id, { id, dir, stem, name: match[1], error: '', files: [] });
        const pair = groups.get(id);
        pair.files.push(file);
        const kind = /^(mov|mp4)$/i.test(match[2]) ? 'clip' : 'still';
        if (pair[kind]) pair.error = '同名文件不唯一，请分开导入';
        else pair[kind] = file;
    }
    for (const pair of groups.values()) {
        if (!pair.still) pair.error ||= '缺少同名照片';
        if (pair.still?.size > 64 * MiB || pair.clip?.size > 256 * MiB)
            pair.error = '超过实况导入限制（照片 64 MB，视频 256 MB）';
    }
    return [...groups.values()].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
}

// Only inspect sibling names. Do not read a video until the user confirms the list.
async function findMovies(pairs) {
    const folders = new Map();
    for (const pair of pairs) {
        if (pair.error || pair.clip || !pair.still || !pair.dir) continue;
        try {
            if (!folders.has(pair.dir)) {
                const movies = new Map();
                const entries = await fs.readdir(pair.dir, { withFileTypes: true });
                for (const entry of entries) {
                    if (!entry.isFile() || !/\.mov$/i.test(entry.name)) continue;
                    const key = entry.name.slice(0, -4).normalize('NFC').toLowerCase();
                    if (!movies.has(key)) movies.set(key, []);
                    movies.get(key).push(entry.name);
                }
                folders.set(pair.dir, movies);
            }
            const matches = folders.get(pair.dir).get(pair.stem) || [];
            if (!matches.length) continue;
            if (matches.length !== 1) {
                pair.error = '有多个同名 MOV，请手动选择一个';
                continue;
            }
            const name = matches[0];
            const full = path.join(pair.dir, name);
            const info = await fs.lstat(full);
            if (!info.isFile()) continue;
            if (info.size > 256 * MiB) {
                pair.error = '同名视频超过 256 MB';
                continue;
            }
            pair.clip = {
                name, size: info.size, auto: true,
                async arrayBuffer() {
                    const now = await fs.lstat(full);
                    if (!now.isFile() || now.size !== info.size || now.mtimeMs !== info.mtimeMs)
                        throw new Error('同名视频已变动，请重新选择照片');
                    return fs.readFile(full);
                }
            };
        } catch {
            pair.warning = '无法读取所在目录，可手动补选 MOV';
        }
    }
    return pairs;
}

function validPath(value) {
    return typeof value === 'string' && !!value && value === value.trim() &&
        !/[\\:*?"<>|\x00-\x1f]/.test(value) &&
        value.split('/').every(part => part && !part.startsWith('.') && !/[. ]$/.test(part) &&
            !/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(part));
}

function writeGallery(items) {
    // One JSON object per line, so ordering changes are just line moves.
    const fence = String.fromCharCode(96).repeat(3);
    return '\n' + fence + LANG + '\n' +
        items.map(({ cover, video, caption, rotation }) =>
            JSON.stringify({ cover, video, caption: caption || undefined, rotation: rotation || undefined })).join('\n') +
        '\n' + fence + '\n';
}

function readGallery(source) {
    const lines = source.split(/\r?\n/).filter(s => s.trim());
    if (!lines.length) throw new Error('图集为空');
    return lines.map((line, i) => {
        let item;
        try { item = JSON.parse(line); } catch {}
        if (!item || !validPath(item.cover) || !/\.jpe?g$/i.test(item.cover) ||
            (item.video !== undefined && (!validPath(item.video) || !/\.mp4$/i.test(item.video))) ||
            (item.caption !== undefined && typeof item.caption !== 'string')) {
            throw new Error('第 ' + (i + 1) + ' 行需要库内的 JPG、可选的 MP4 和文字标注');
        }
        if (item.rotation !== undefined && ![0, -90, -180, -270].includes(item.rotation))
            throw new Error('第 ' + (i + 1) + ' 行的旋转角度无效');
        return { cover: item.cover, ...(item.video ? { video: item.video } : {}),
            ...(item.rotation ? { rotation: item.rotation } : {}),
            ...(item.caption ? { caption: item.caption } : {}) };
    });
}

async function findFFmpeg() {
    const exe = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
    const dirs = (process.env.PATH || '').split(path.delimiter);
    if (process.platform === 'darwin') dirs.push('/opt/homebrew/bin', '/usr/local/bin');
    if (process.platform === 'win32') dirs.push('C:\\ffmpeg\\bin');
    for (const dir of dirs) {
        if (!path.isAbsolute(dir) || dir.startsWith('\\\\')) continue;
        const file = path.join(dir, exe);
        try {
            await fs.access(file, fs.constants.X_OK);
            if ((await fs.stat(file)).isFile()) return file;
        } catch {}
    }
    return null;
}

async function convert(pair, input, ffmpeg) {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'live-photo-'));
    const jpg = path.join(dir, 'cover.jpg');
    const mp4 = path.join(dir, 'live.mp4');
    const mov = path.join(dir, 'source.mov');
    const heic = path.join(dir, 'source.heic');
    const opts = { windowsHide: true, timeout: 120000, maxBuffer: MiB };
    const flags = ['-nostdin', '-hide_banner', '-loglevel', 'error', '-protocol_whitelist', 'file', '-f', 'mov', '-i'];
    let step = '读取文件';
    try {
        if (!ffmpeg && process.platform !== 'darwin' && (input.movie || !/\.jpe?g$/i.test(pair.still.name)))
            throw new Error('导入原片需要 FFmpeg。请安装带 libx264 的新版 FFmpeg，并重启 Obsidian。');
        let cover = input.photo;
        if (!/\.jpe?g$/i.test(pair.still.name)) {
            step = '转换 HEIC 封面';
            await fs.writeFile(heic, input.photo);
            if (process.platform === 'darwin') {
                await run('/usr/bin/sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '92', heic, '--out', jpg], opts);
            } else {
                await run(ffmpeg, [...flags, heic, '-frames:v', '1', '-q:v', '2', jpg], opts);
            }
            cover = await fs.readFile(jpg);
        }
        if (!input.movie) return { cover };
        step = '转换 MOV 视频';
        await fs.writeFile(mov, input.movie);
        if (ffmpeg) {
            await run(ffmpeg, [...flags, mov, '-map', '0:V:0', '-map', '0:a:0?', '-map_metadata', '-1',
                '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2,setsar=1',
                '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p',
                '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', mp4], opts);
        } else {
            await run('/usr/bin/avconvert', ['--source', mov, '--preset', 'Preset1920x1080', '--output', mp4], opts);
        }
        return { cover, video: await fs.readFile(mp4) };
    } catch (e) {
        if (!ffmpeg && process.platform !== 'darwin') throw e;
        const hint = step.includes('HEIC') ? '可改用同名 JPEG + MOV，或在 Mac 上导入。' : '请核对原片或 FFmpeg。';
        throw new Error(step + (e.killed ? '超时。' : '失败。') + hint +
            (e.stderr ? ' ' + String(e.stderr).trim().slice(-220) : ''));
    } finally {
        await fs.rm(dir, { recursive: true, force: true });
    }
}

function checkMedia(doc, bytes, kind) {
    const tag = kind === 'image' ? 'img' : 'video';
    const el = doc.createElement(tag);
    const url = URL.createObjectURL(new Blob([bytes], { type: tag === 'img' ? 'image/jpeg' : 'video/mp4' }));
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => done(false), 20000);
        function done(ok) {
            clearTimeout(timer);
            el.onload = el.onloadeddata = el.onerror = null;
            el.removeAttribute('src');
            if (tag === 'video') el.load();
            URL.revokeObjectURL(url);
            if (ok) resolve();
            else reject(new Error(tag === 'img' ? '无法显示封面，请检查照片。' : '本机不能解码转换后的视频，请检查编码器。'));
        }
        el.onerror = () => done(false);
        el.onload = () => done(el.naturalWidth > 0);
        el.onloadeddata = () => done(el.videoWidth > 0);
        if (tag === 'video') { el.muted = true; el.preload = 'auto'; }
        el.src = url;
    });
}

async function stagePair(vault, folder, pair, ffmpeg, doc, cancelled) {
    const input = { photo: Buffer.from(await pair.still.arrayBuffer()),
        movie: pair.clip ? Buffer.from(await pair.clip.arrayBuffer()) : null };
    const hash = createHash('sha256').update(String(input.photo.length) + ':')
        .update(input.photo).update(input.movie || 'static').digest('hex').slice(0, 20);
    const name = pair.name.normalize('NFC').replace(/[^\p{L}\p{N}_-]+/gu, '_').slice(0, 48) || 'IMG';
    const base = folder + '/' + name + '-' + hash;
    const item = { cover: base + '.jpg' };
    if (pair.clip) item.video = base + '.mp4';
    const keys = Object.keys(item);
    const existing = {};
    for (const key of keys) {
        const file = vault.getAbstractFileByPath(item[key]);
        if (file) {
            if (!(file instanceof TFile) || !file.stat.size || file.stat.size > 300 * MiB)
                throw new Error('已有同名附件异常，未覆盖：' + item[key]);
            existing[key] = await vault.readBinary(file);
        }
    }
    const data = keys.every(key => existing[key]) ? existing : await convert(pair, input, ffmpeg);
    for (const key of keys) {
        await checkMedia(doc, existing[key] || data[key], key === 'cover' ? 'image' : 'video');
    }
    if (cancelled()) throw new Error('已取消导入。');
    if (!vault.getAbstractFileByPath(folder)) await vault.createFolder(folder);
    for (const key of keys) {
        if (existing[key]) continue;
        const buf = data[key];
        await vault.createBinary(item[key], buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
    }
    if (pair.caption?.trim()) item.caption = pair.caption.trim();
    return item;
}

function add(parent, tag, cls, text) {
    const el = parent.ownerDocument.createElement(tag);
    el.className = cls;
    if (text != null) el.textContent = text;
    parent.append(el);
    return el;
}

function label(el, title) {
    el.title = title;
    el.setAttribute('aria-label', title);
}

function button(parent, icon, title, cls, action) {
    const b = add(parent, 'button', 'clickable-icon ' + cls);
    b.type = 'button';
    setIcon(b, icon);
    label(b, title);
    b.onclick = e => { e.stopPropagation(); action(); };
    return b;
}

// Read only top-level blocks. Keep the exact source row so editing a caption
// never rewrites surrounding Markdown or other occurrences of the same photo.
function galleryBlocks(text) {
    const lines = text.split(/\r?\n/);
    const blocks = [];
    let lastEnd = -1;
    for (let i = 0; i < lines.length; i++) {
        const fence = /^ {0,3}(\x60{3,}|~{3,})(.*)$/.exec(lines[i]);
        if (!fence) continue;
        const start = i;
        const close = new RegExp('^ {0,3}' + fence[1][0] + '{' + fence[1].length + ',}\\s*$');
        while (++i < lines.length && !close.test(lines[i])) {}
        if (i >= lines.length || fence[2].trim() !== LANG) continue;
        const source = lines.slice(start + 1, i).join('\n').trim();
        let items;
        try { items = readGallery(source); } catch { continue; }
        let index = 0;
        const rows = [];
        for (let line = start + 1; line < i; line++) {
            if (lines[line].trim()) rows.push({ item: items[index++], line, raw: lines[line] });
        }
        const adjacent = lastEnd !== -1 && !lines.slice(lastEnd + 1, start).join('').trim();
        const group = adjacent ? blocks[blocks.length - 1].group : [];
        group.push(...rows);
        blocks.push({ start, end: i, source, rows, group });
        lastEnd = i;
    }
    return blocks;
}

function locateBlock(blocks, source, section, positions) {
    const matches = blocks.filter(b => b.source === source);
    if (matches.length === 1) return matches[0];
    const exact = matches.find(b => b.start === section?.lineStart);
    if (exact) return exact;
    if (matches.length && positions.count === matches.length) return matches[positions.index];
    // A virtualized editor may have only one of two identical neighbors mounted.
    if (matches.length && matches.every(b => b.group === matches[0].group)) return matches[0];
    return null;
}

function editedLine(raw, change) {
    const record = JSON.parse(raw);
    if ('caption' in change) {
        if (change.caption.trim()) record.caption = change.caption.trim();
        else delete record.caption;
    }
    if (change.rotate) {
        const degrees = ((record.rotation || 0) - 90) % 360;
        if (degrees) record.rotation = degrees;
        else delete record.rotation;
    }
    return raw.match(/^\s*/)[0] + JSON.stringify(record);
}

function updateRow(text, row, replacement) {
    const lines = text.split('\n');
    if (lines[row.line]?.replace(/\r$/, '') !== row.raw) throw new Error('图集已变化，请重新选择照片。');
    lines[row.line] = replacement + (lines[row.line].endsWith('\r') ? '\r' : '');
    return lines.join('\n');
}

class CaptionModal extends Modal {
    constructor(player, row) {
        super(player.plugin.app);
        this.player = player;
        this.row = row;
    }

    onOpen() {
        this.titleEl.textContent = '照片标注';
        const input = add(this.contentEl, 'textarea', 'lpg-caption-input');
        input.placeholder = '写下这张照片的故事…';
        input.value = this.row.item.caption || '';
        input.rows = 4;
        const footer = add(this.contentEl, 'div', 'lpg-footer');
        add(footer, 'button', '', '取消').onclick = () => this.close();
        const save = add(footer, 'button', 'mod-cta', '保存');
        save.onclick = async () => {
            save.disabled = true;
            try {
                await this.player.saveItem(this.row, { caption: input.value });
                this.close();
            } catch (err) {
                new Notice(err.message);
                save.disabled = false;
            }
        };
        input.onkeydown = e => {
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') save.click();
        };
        input.focus();
    }

    onClose() {
        this.player.plugin.imports.delete(this);
        this.contentEl.replaceChildren();
    }
}

class Gallery extends MarkdownRenderChild {
    constructor(host, plugin, items, source, ctx) {
        super(host);
        this.plugin = plugin;
        this.ctx = ctx;
        this.source = source.trim().replace(/\r\n/g, '\n');
        this.original = this.items = items;
        this.index = 0;
        this.muted = true;
        this.auto = false;
    }

    onload() {
        const host = this.containerEl;
        const doc = host.ownerDocument;
        const win = doc.defaultView;
        this.plugin.players.add(this);
        this.register(() => {
            this.plugin.players.delete(this);
            this.plugin.scheduleLayout();
        });
        this.auto = this.plugin.settings.autoplay && !win.matchMedia('(prefers-reduced-motion: reduce)').matches;
        const frame = this.frame = add(host, 'div', 'lpg-frame');
        frame.setAttribute('role', 'region');
        frame.setAttribute('aria-label', '实况照片图集');
        frame.tabIndex = 0;
        const media = this.media = add(frame, 'div', 'lpg-media');
        label(media, '单击播放，按住循环，左右拖动翻页');
        const header = add(frame, 'div', 'lpg-top');
        this.live = button(header, 'circle-dot', '播放实况', 'lpg-live', () => this.toggle());
        add(this.live, 'span', '', 'LIVE');
        this.counter = add(header, 'span', 'lpg-count');
        this.counter.setAttribute('aria-live', 'polite');
        this.prev = button(frame, 'chevron-left', '上一张', 'lpg-nav lpg-prev', () => this.go(-1));
        this.next = button(frame, 'chevron-right', '下一张', 'lpg-nav lpg-next', () => this.go(1));
        this.notice = add(frame, 'div', 'lpg-notice');
        this.notice.setAttribute('role', 'status');
        const bar = add(frame, 'div', 'lpg-bottom');
        this.sound = button(bar, 'volume-x', '打开声音', 'lpg-sound', () => {
            this.muted = !this.muted;
            this.video.muted = this.muted;
            setIcon(this.sound, this.muted ? 'volume-x' : 'volume-2');
            label(this.sound, this.muted ? '打开声音' : '静音');
            if (!this.muted && !this.playing) this.play(false);
        });
        this.dots = add(bar, 'div', 'lpg-dots');
        const tools = add(bar, 'div', 'lpg-tools');
        this.rotate = button(tools, 'rotate-ccw', '逆时针旋转 90°', 'lpg-rotate', () => this.rotateLeft());
        this.edit = button(tools, 'pencil', '编辑这张照片的标注', 'lpg-edit', () => this.editCaption());
        this.expand = button(tools, 'maximize-2', '放大查看', 'lpg-expand', () => this.zoom());
        this.caption = add(host, 'div', 'lpg-caption');
        this.zoomCaption = add(frame, 'div', 'lpg-zoom-caption');
        this.dialog = add(host, 'dialog', 'lpg-dialog');
        this.dialog.onclose = () => this.restore();
        this.dialog.onclick = e => { if (e.target === this.dialog) this.dialog.close(); };
        frame.onkeydown = e => {
            if (e.metaKey || e.ctrlKey || e.altKey) return;
            if (e.key === 'ArrowRight') this.go(1);
            else if (e.key === 'ArrowLeft') this.go(-1);
            else if (e.key === ' ' && e.target === frame) this.toggle();
            else if (e.key === 'Escape' && this.dialog.open) this.dialog.close();
            else return;
            e.preventDefault();
            e.stopPropagation();
        };
        this.gestures();
        this.show();
        this.plugin.scheduleLayout();
        const observer = new win.IntersectionObserver(entries => {
            const entry = entries.at(-1);
            if (this.dialog.open) return;
            if (entry.intersectionRatio >= 0.4) {
                this.visible = true;
                if (this.pendingAuto && !doc.hidden) this.play(false);
            } else if (!entry.isIntersecting) {
                this.visible = false;
                this.stop();
            }
        }, { threshold: [0, 0.4] });
        observer.observe(frame);
        this.register(() => observer.disconnect());
        this.registerDomEvent(doc, 'visibilitychange', () => {
            if (doc.hidden) { this.cancelPress(); this.stop(); }
        });
        this.registerDomEvent(win, 'blur', () => this.cancelPress());
    }

    setRows(block, joined, view) {
        const rows = block?.group;
        this.block = block;
        this.view = view;
        this.rows = rows;
        this.containerEl.classList.toggle('lpg-joined', joined);
        if (joined) {
            if (this.playing) this.stop();
            return;
        }
        const items = rows ? rows.map(r => r.item) : this.original;
        const changed = items.length !== this.items.length || items.some((item, i) =>
            item.video !== this.items[i].video || item.cover !== this.items[i].cover);
        this.items = items;
        const saved = this.plugin.resume.get(view);
        const pos = saved && saved.file === view.file && saved.until > Date.now() ?
            rows?.findIndex(r => r.line === saved.line && r.raw === saved.raw) : -1;
        const switched = pos >= 0 && this.index !== pos;
        if (pos >= 0) this.index = pos;
        this.index = Math.min(this.index, items.length - 1);
        if (changed || switched) this.show();
        else this.applyDetails();
    }

    applyDetails() {
        const { caption = '', rotation = 0 } = this.items[this.index];
        this.caption.textContent = this.zoomCaption.textContent = caption;
        this.media.style.setProperty('--lpg-angle', rotation + 'deg');
        this.media.classList.toggle('lpg-quarter-turn', rotation % 180 !== 0);
    }

    async rotateLeft() {
        const row = this.rows?.[this.index];
        if (!row || !this.view) {
            new Notice('请在照片所在的原笔记里旋转。');
            return;
        }
        this.rotate.disabled = true;
        try {
            await this.saveItem(row, { rotate: true });
        } catch (err) {
            new Notice(err.message);
        } finally {
            this.rotate.disabled = false;
        }
    }

    editCaption() {
        const row = this.rows?.[this.index];
        if (!row || !this.view) {
            new Notice('请在照片所在的原笔记里编辑标注。');
            return;
        }
        if (this.dialog.open) this.dialog.close();
        const modal = new CaptionModal(this, row);
        this.plugin.imports.add(modal);
        modal.open();
    }

    async saveItem(row, change) {
        const view = this.view;
        if (!view?.file || view.file.path !== this.ctx.sourcePath || !this.plugin.players.has(this) ||
            !this.rows?.some(r => r.line === row.line && r.raw === row.raw))
            throw new Error('笔记或图集已切换，请重新选择照片。');
        const replacement = editedLine(row.raw, change);
        if (replacement === row.raw) return;
        if (view.getMode() === 'source') {
            const editor = view.editor;
            if (editor.getLine(row.line) !== row.raw) throw new Error('图集已变化，请重新选择照片。');
            editor.replaceRange(replacement, { line: row.line, ch: 0 },
                { line: row.line, ch: row.raw.length });
        } else {
            await this.plugin.app.vault.process(view.file, current => updateRow(current, row, replacement));
        }
        // Obsidian may rebuild the code block when a row changes. Retain this
        // occurrence, not another page referencing the same attachment.
        this.plugin.resume.set(view, { file: view.file, line: row.line, raw: replacement, until: Date.now() + 1500 });
        // Layout can refresh while the modal is open. Match by line and
        // original content rather than by the identity of a stale row object.
        const updated = readGallery(replacement)[0];
        for (const owner of this.plugin.players) {
            if (owner.view !== view || !owner.block?.rows.some(r => r.line === row.line && r.raw === row.raw)) continue;
            const lines = owner.source.split('\n');
            lines[row.line - owner.block.rows[0].line] = replacement;
            owner.source = lines.join('\n').trim();
            owner.original = readGallery(owner.source);
        }
        const index = this.rows?.findIndex(r => r.line === row.line && r.raw === row.raw);
        if (index >= 0) {
            this.rows[index].raw = replacement;
            this.rows[index].item = updated;
            this.items[index] = updated;
            this.applyDetails();
        }
        this.plugin.scheduleLayout();
    }

    resource(key) {
        if (!this.items[this.index][key]) return null;
        const vault = this.plugin.app.vault;
        const file = vault.getAbstractFileByPath(this.items[this.index][key]);
        return file instanceof TFile ? vault.getResourcePath(file) : null;
    }

    show() {
        this.cancelPress();
        this.releaseVideo();
        this.media.replaceChildren();
        this.notice.textContent = '';
        this.applyDetails();
        const hasMovie = !!this.items[this.index].video;
        this.live.hidden = this.sound.hidden = !hasMovie;
        this.media.classList.toggle('is-still', !hasMovie);
        label(this.media, hasMovie ? '单击播放，按住循环，左右拖动翻页' : '单击放大，左右拖动翻页');
        this.pendingAuto = this.auto;
        const n = this.items.length;
        this.counter.textContent = (this.index + 1) + ' / ' + n;
        this.counter.hidden = n === 1;
        this.prev.hidden = this.index === 0;
        this.next.hidden = this.index === n - 1;
        this.dots.replaceChildren();
        // Window the indicator for large collections.
        const first = Math.max(0, Math.min(this.index - 3, n - 7));
        for (let i = first; n > 1 && i < Math.min(n, first + 7); i++) {
            const dot = add(this.dots, 'button', 'lpg-dot');
            dot.type = 'button';
            label(dot, '第 ' + (i + 1) + ' 张');
            dot.setAttribute('aria-current', i === this.index ? 'true' : 'false');
            dot.onclick = () => this.go(i - this.index);
        }
        const photo = add(this.media, 'img', 'lpg-cover');
        photo.draggable = false;
        photo.alt = '实况照片 ' + (this.index + 1);
        photo.onload = () => {
            if (!this.ratio && photo.parentNode === this.media) {
                this.ratio = Math.max(0.5, Math.min(2, photo.naturalWidth / photo.naturalHeight));
                this.frame.style.setProperty('--lpg-ratio', this.ratio);
            }
        };
        photo.onerror = () => {
            if (photo.parentNode === this.media) this.notice.textContent = '封面无法读取，请检查同步状态';
        };
        const poster = this.resource('cover');
        if (poster) photo.src = poster;
        else this.notice.textContent = '封面未找到，请检查同步状态';
        if (!hasMovie) {
            this.pendingAuto = false;
            return;
        }
        const video = this.video = add(this.media, 'video', 'lpg-video');
        video.muted = this.muted;
        video.playsInline = true;
        video.preload = 'none';
        video.tabIndex = -1;
        video.onplaying = () => {
            if (this.video === video && this.playing) this.frame.classList.add('is-playing');
        };
        video.onended = () => this.stop();
        video.onerror = () => {
            if (this.video === video) { this.stop(); this.notice.textContent = '视频无法播放，请检查附件是否完整'; }
        };
        const movie = this.resource('video');
        this.live.disabled = this.sound.disabled = !movie;
        if (movie) video.src = movie;
        else this.notice.textContent = '视频未找到，请检查同步状态';
        if (this.visible && this.pendingAuto) this.play(false);
    }

    play(loop) {
        const v = this.video;
        if (!v || !v.hasAttribute('src')) return;
        this.pendingAuto = false;
        for (const player of this.plugin.players) {
            if (player !== this && player.playing) player.stop();
        }
        this.playing = true;
        v.loop = loop;
        label(this.live, '停止并回到封面');
        v.play().catch(err => {
            if (v !== this.video || err.name === 'AbortError') return;
            this.stop();
            if (err.name !== 'NotAllowedError') this.notice.textContent = '视频播放失败，请检查附件';
        });
    }

    stop() {
        this.playing = false;
        this.frame.classList.remove('is-playing');
        label(this.live, '播放实况');
        if (!this.video) return;
        this.video.pause();
        this.video.loop = false;
        if (this.video.readyState > 0) this.video.currentTime = 0;
    }

    toggle() {
        if (!this.video) return this.zoom();
        this.playing ? this.stop() : this.play(false);
    }

    go(delta) {
        const target = this.index + delta;
        if (delta && target >= 0 && target < this.items.length) {
            this.plugin.resume.delete(this.view);
            this.index = target;
            this.show();
        }
    }

    gestures() {
        const el = this.media;
        el.onpointerdown = e => {
            if (!e.isPrimary || e.button !== 0) return;
            e.preventDefault();
            this.frame.focus({ preventScroll: true });
            el.setPointerCapture(e.pointerId);
            const press = this.press = { x: e.clientX, y: e.clientY, id: e.pointerId };
            if (this.video) press.timer = setTimeout(() => {
                press.held = true;
                this.play(true);
            }, 240);
        };
        el.onpointermove = e => {
            const p = this.press;
            if (!p || e.pointerId !== p.id) return;
            if (Math.hypot(e.clientX - p.x, e.clientY - p.y) > 10) {
                clearTimeout(p.timer);
                p.moved = true;
            }
        };
        el.onpointerup = e => {
            const p = this.press;
            if (!p || e.pointerId !== p.id) return;
            const dx = e.clientX - p.x;
            const dy = e.clientY - p.y;
            this.cancelPress();
            if (Math.abs(dx) >= 40 && Math.abs(dx) > Math.abs(dy)) this.go(dx < 0 ? 1 : -1);
            else if (!p.held && !p.moved) this.toggle();
        };
        el.onpointercancel = el.onlostpointercapture = () => this.cancelPress();
        el.onwheel = e => {
            if (e.ctrlKey || Math.abs(e.deltaX) < 4 || Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
            e.preventDefault();
            const now = e.timeStamp;
            if (!this.lastWheel || now - this.lastWheel > 180) { this.delta = 0; this.advanced = false; }
            this.lastWheel = now;
            this.delta += e.deltaX;
            if (!this.advanced && Math.abs(this.delta) > 50) {
                this.go(Math.sign(this.delta));
                this.advanced = true;
            }
        };
    }

    cancelPress() {
        const p = this.press;
        if (!p) return;
        this.press = null;
        clearTimeout(p.timer);
        if (p.held) this.stop();
    }

    zoom() {
        if (this.dialog.open) { this.dialog.close(); return; }
        this.containerEl.style.minHeight = this.frame.offsetHeight + 'px';
        this.dialog.append(this.frame);
        this.dialog.showModal();
        setIcon(this.expand, 'minimize-2');
        label(this.expand, '退出大图');
        this.frame.focus({ preventScroll: true });
    }

    restore() {
        this.containerEl.style.minHeight = '';
        this.containerEl.prepend(this.frame);
        setIcon(this.expand, 'maximize-2');
        label(this.expand, '放大查看');
        this.frame.focus({ preventScroll: true });
    }

    releaseVideo() {
        this.stop();
        const v = this.video;
        if (!v) return;
        v.onerror = v.onended = v.onplaying = null;
        v.removeAttribute('src');
        v.load();
        this.video = null;
    }

    onunload() {
        this.cancelPress();
        this.releaseVideo();
        this.dialog.onclose = null;
        if (this.dialog.open) this.dialog.close();
        this.containerEl.style.minHeight = '';
        this.dialog.remove();
        this.caption.remove();
        this.containerEl.classList.remove('lpg-joined');
        this.frame.remove();
    }
}

class ImportModal extends Modal {
    constructor(plugin, view) {
        super(plugin.app);
        this.plugin = plugin;
        this.view = view;
        this.file = view.file;
        this.cursor = view.editor.getCursor();
        this.initial = view.editor.getValue();
        this.pairs = [];
        this.busy = false;
        this.closed = false;
    }

    onOpen() {
        this.modalEl.classList.add('lpg-import');
        this.titleEl.textContent = '插入实况图集';
        const root = this.contentEl;
        const input = add(root, 'input', '');
        input.type = 'file';
        input.hidden = true;
        input.multiple = true;
        input.accept = ACCEPT;
        input.onchange = () => { this.choose([...input.files]); input.value = ''; };
        const zone = this.zone = add(root, 'button', 'lpg-drop');
        zone.type = 'button';
        setIcon(add(zone, 'span', 'lpg-drop-icon'), 'images');
        add(zone, 'strong', '', '选择或拖入照片');
        add(zone, 'span', '', 'HEIC / JPG · 自动匹配同目录的 MOV');
        zone.onclick = () => input.click();
        root.ondragover = e => {
            e.preventDefault();
            e.stopPropagation();
            if (!this.busy) zone.classList.add('is-over');
        };
        root.ondragleave = () => zone.classList.remove('is-over');
        root.ondrop = e => {
            e.preventDefault();
            e.stopPropagation();
            zone.classList.remove('is-over');
            if (!this.busy) this.choose(e.dataTransfer.files);
        };
        this.list = add(root, 'div', 'lpg-list');
        this.status = add(root, 'div', 'lpg-status');
        this.status.setAttribute('role', 'status');
        const footer = add(root, 'div', 'lpg-footer');
        this.cancel = add(footer, 'button', '', '取消');
        this.cancel.onclick = () => this.close();
        this.submit = add(footer, 'button', 'mod-cta', '插入图集');
        this.submit.onclick = () => this.insert();
        this.renderList();
    }

    async choose(files) {
        if (this.busy || !files?.length) return;
        const old = new Map(this.pairs.map((p, i) => [p.id, { i, caption: p.caption }]));
        const good = [...files].filter(f => /\.(heic|heif|jpe?g|mov|mp4)$/i.test(f.name));
        if (!good.length) {
            this.status.textContent = '未发现支持的照片或视频，请选择实况照片的未修改原片。';
            return;
        }
        const prev = this.pairs.flatMap(p => p.files);
        this.busy = true;
        this.renderList();
        this.status.textContent = '正在匹配同名 MOV…';
        this.pairs = await findMovies(pairFiles([...prev, ...good]));
        if (this.closed) return;
        this.busy = false;
        for (const pair of this.pairs) pair.caption = old.get(pair.id)?.caption || '';
        this.pairs.sort((a, b) => (old.get(a.id)?.i ?? Infinity) - (old.get(b.id)?.i ?? Infinity));
        this.renderList();
    }

    renderList() {
        this.list.replaceChildren();
        const total = this.pairs.length;
        const problem = this.pairs.some(p => p.error);
        this.pairs.forEach((pair, index) => {
            const row = add(this.list, 'div', 'lpg-row');
            const info = add(row, 'div', 'lpg-info');
            add(info, 'strong', '', pair.name);
            add(info, 'span', pair.error ? 'lpg-error' : '', pair.error ||
                (pair.clip ? (pair.clip.auto ? '实况 · 自动匹配 ' : '实况 · ') + pair.clip.name :
                    '静态照片' + (pair.warning ? ' · ' + pair.warning : '')));
            const caption = add(info, 'input', 'lpg-import-caption');
            caption.placeholder = '添加标注';
            caption.setAttribute('aria-label', pair.name + ' 的标注');
            caption.value = pair.caption || '';
            caption.disabled = this.busy;
            caption.oninput = () => { pair.caption = caption.value; };
            const move = d => {
                this.pairs.splice(index, 1);
                this.pairs.splice(index + d, 0, pair);
                this.renderList();
            };
            button(row, 'arrow-up', '上移', '', () => move(-1)).disabled = index === 0 || this.busy;
            button(row, 'arrow-down', '下移', '', () => move(1)).disabled = index === total - 1 || this.busy;
            button(row, 'x', '从本次选择中移除', '', () => {
                this.pairs.splice(index, 1);
                this.renderList();
            }).disabled = this.busy;
        });
        this.zone.disabled = this.busy;
        this.submit.disabled = !total || problem || this.busy;
        this.submit.textContent = total ? '插入 ' + total + ' 张' : '插入图集';
        this.status.textContent = problem ? '请检查标红的文件。' : total ?
            '实况 ' + this.pairs.filter(p => p.clip).length + ' 张 · 静态 ' + this.pairs.filter(p => !p.clip).length + ' 张' :
            '没有同名 MOV 的照片会作为静态图插入。';
    }

    checkTarget() {
        if (this.view.file !== this.file || this.view.getMode() !== 'source' ||
            !this.view.containerEl.isConnected || this.view.editor.getValue() !== this.initial) {
            throw new Error('笔记已切换或内容已变动。请回到目标笔记重新插入。');
        }
    }

    async insert() {
        if (this.submit.disabled || this.busy) return;
        const folder = this.plugin.settings.folder;
        this.busy = true;
        this.renderList();
        let current = '';
        try {
            this.checkTarget();
            if (!validPath(folder)) throw new Error('请在插件设置中选择有效的库内目录。');
            const ffmpeg = await findFFmpeg();
            const items = [];
            for (const pair of this.pairs) {
                if (this.closed) return;
                current = pair.name;
                this.status.textContent = '正在处理 ' + (items.length + 1) + ' / ' + this.pairs.length + ' · ' + current;
                items.push(await stagePair(this.app.vault, folder, pair, ffmpeg, this.contentEl.ownerDocument, () => this.closed));
            }
            if (this.closed) return;
            current = '';
            this.checkTarget();
            this.view.editor.replaceRange(writeGallery(items), this.cursor);
            this.close();
            new Notice('已插入 ' + items.length + ' 张照片');
        } catch (err) {
            if (this.closed) return;
            this.busy = false;
            this.renderList();
            this.status.textContent = (current ? current + '：' : '') + err.message + ' 未插入图集，已转换附件可复用。';
        }
    }

    onClose() {
        this.closed = true;
        this.plugin.imports.delete(this);
        this.contentEl.ondrop = this.contentEl.ondragover = this.contentEl.ondragleave = null;
        this.contentEl.replaceChildren();
    }
}

class GallerySettings extends PluginSettingTab {
    constructor(plugin) { super(plugin.app, plugin); this.plugin = plugin; }
    display() {
        const { plugin, containerEl: el } = this;
        el.replaceChildren();
        new Setting(el).setName('自动播放一次').setDesc('进入图集或翻页时播放，首次默认静音。重新打开笔记后生效。')
            .addToggle(t => t.setValue(plugin.settings.autoplay).onChange(async value => {
                plugin.settings.autoplay = value;
                await plugin.saveData(plugin.settings);
            }));
        new Setting(el).setName('图集目录').setDesc('库内相对路径。只影响以后导入的附件，不移动已有文件。')
            .addText(t => {
                t.setValue(plugin.settings.folder);
                t.inputEl.onchange = async () => {
                    const value = t.getValue().trim().replace(/\\/g, '/') || DEFAULT_FOLDER;
                    if (!validPath(value)) {
                        new Notice('请填写库内目录，例如 附件/实况照片');
                        t.setValue(plugin.settings.folder);
                        return;
                    }
                    plugin.settings.folder = normalizePath(value);
                    await plugin.saveData(plugin.settings);
                };
            });
    }
}

module.exports = class LivePhotoGallery extends Plugin {
    async onload() {
        const data = await this.loadData();
        this.settings = { autoplay: data?.autoplay !== false, folder: data?.folder ?? DEFAULT_FOLDER };
        this.players = new Set();
        this.resume = new WeakMap();
        this.imports = new Set();
        this.addSettingTab(new GallerySettings(this));
        this.addCommand({
            id: 'insert-gallery', name: '插入实况图集', icon: 'images',
            editorCallback: (_editor, view) => this.openImport(view)
        });
        this.addRibbonIcon('images', '插入实况图集', () =>
            this.openImport(this.app.workspace.getActiveViewOfType(MarkdownView)));
        this.registerMarkdownCodeBlockProcessor(LANG, (source, host, ctx) => {
            try {
                ctx.addChild(new Gallery(host, this, readGallery(source), source, ctx));
            } catch (err) {
                add(host, 'p', 'lpg-error', '实况图集：' + err.message);
            }
        });
        this.registerEvent(this.app.workspace.on('editor-change', (_editor, info) => {
            if ([...this.players].some(p => p.ctx.sourcePath === info.file?.path)) this.scheduleLayout();
        }));
        this.registerEvent(this.app.vault.on('modify', file => {
            if (file.extension === 'md' && [...this.players].some(p => p.ctx.sourcePath === file.path))
                this.scheduleLayout();
        }));
    }

    scheduleLayout() {
        clearTimeout(this.layoutTimer);
        const revision = this.revision = (this.revision || 0) + 1;
        if (!this.players.size) return;
        this.layoutTimer = setTimeout(() => {
            for (const leaf of this.app.workspace.getLeavesOfType('markdown')) {
                this.layoutView(leaf.view, revision).catch(err => {
                    if (leaf.view?.containerEl?.isConnected) console.warn('Live Photo Gallery: 排版暂不可用', err.message);
                });
            }
        }, 80);
    }

    async layoutView(view, revision) {
        if (!view.file) return;
        const players = [...this.players].filter(p => p.ctx.sourcePath === view.file.path &&
            view.containerEl.contains(p.containerEl) && !p.containerEl.closest('.markdown-embed'));
        if (!players.length) return;
        players.sort((a, b) => a.containerEl === b.containerEl ? 0 :
            a.containerEl.compareDocumentPosition(b.containerEl) & 4 ? -1 : 1);
        const text = view.getMode() === 'source' ? view.editor.getValue() :
            await this.app.vault.cachedRead(view.file);
        if (revision !== this.revision) return;
        const blocks = galleryBlocks(text);
        const displayed = new Set();
        for (const player of players) {
            const identical = players.filter(p => p.source === player.source);
            let section;
            if (identical.length > 1) {
                try { section = player.ctx.getSectionInfo?.(player.containerEl); }
                catch { /* Live Preview may replace this section during an edit. */ }
            }
            const block = locateBlock(blocks, player.source, section,
                { count: identical.length, index: identical.indexOf(player) });
            player.setRows(block, !!block && displayed.has(block.group), view);
            if (block) displayed.add(block.group);
        }
    }

    openImport(view) {
        if (!(view instanceof MarkdownView) || !view.file || view.getMode() !== 'source') {
            new Notice('请先打开一篇笔记并切换到编辑模式。');
            return;
        }
        const modal = new ImportModal(this, view);
        this.imports.add(modal);
        modal.open();
    }

    onunload() {
        for (const modal of this.imports) modal.close();
        for (const player of this.players) player.unload();
        clearTimeout(this.layoutTimer);
    }
};
