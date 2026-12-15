'use strict';
// Run with node --test test.cjs. No real vault or third-party packages required.
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const file = require.resolve('./main.js');
const src = readFileSync(file, 'utf8');
class Base {}
class TFile { constructor(size) { this.stat = { size }; } }
const obsidian = { Plugin: Base, PluginSettingTab: Base, MarkdownRenderChild: Base, Modal: Base, TFile };
const api = new Function('module', 'require', src + '\nreturn {pairFiles, findMovies, readGallery, writeGallery, validPath, stagePair, ImportModal, galleryBlocks, locateBlock, editedLine, updateRow, Gallery};')(
    {}, name => name === 'obsidian' ? obsidian : require(name));
const files = names => names.map(name => new File(['test'], name));

test('mixed case, Chinese filenames, selection order and unsupported sidecars', () => {
    const pairs = api.pairFiles(files(['图10.HEIC', '图2.mov', '图10.MOV', '图2.jpg', '图2.AAE', '图10.XMP']));
    assert.deepEqual(pairs.map(p => p.name), ['图2', '图10']);
    assert.ok(pairs.every(p => !p.error));
    assert.equal(api.pairFiles(files(['foo.HeIf', 'FOO.mov']))[0].error, '');
});
test('missing, oversized or ambiguous inputs cannot silently pair', () => {
    for (const source of [['foo.mov'], ['foo.jpg', 'foo.HEIC', 'foo.mov'],
        ['foo.jpg', 'foo.MOV', 'foo.mp4']]) assert.ok(api.pairFiles(files(source))[0].error);
    assert.ok(api.pairFiles([{name:'x.mov',size:1e9}, ...files(['x.JPG'])])[0].error);
});
test('matches only local same-name MOV, ignores non-siblings and reads on demand', async t => {
    const p = require('node:path'), fs = require('node:fs/promises');
    const d = await fs.mkdtemp(p.join(require('node:os').tmpdir(),'lpg-test-'));
    t.after(() => fs.rm(d, {recursive:true,force:true}));
    await fs.mkdir(p.join(d,'sub'));
    await fs.writeFile(p.join(d,'图.mOv'),'movie');
    const local = name => p.join(d, name);
    const good = await api.findMovies(api.pairFiles(files(['图.HEIC','none.jpg']), f=>local(f.name)));
    const pair = good.find(x=>x.name==='图');
    assert.equal(pair.clip.auto,true);
    assert.equal((await pair.clip.arrayBuffer()).toString(),'movie');
    const still=good.find(x=>x.name==='none');
    assert.equal(still.error,'');
    assert.equal(still.clip,undefined);
    const sub=await api.findMovies(api.pairFiles(files(['图.HEIC']),f=>p.join(d,'sub',f.name)));
    assert.equal(sub[0].clip,undefined);
    await fs.writeFile(local('图.mOv'),'replaced');
    await assert.rejects(pair.clip.arrayBuffer(),/已变动/);
});
test('static import requires no movie, saves one file, preserves its caption',async()=>{
    const paths=[];
    const vault={getAbstractFileByPath:()=>null, createFolder:async()=>{},createBinary:async path=>paths.push(path)};
    const doc={createElement:tag=>{assert.equal(tag,'img');return { naturalWidth:12, removeAttribute(){},set src(url){queueMicrotask(()=>this.onload())} }}};
    const pair=api.pairFiles(files(['still.jpg']))[0];
    pair.caption='海边';
    const item=await api.stagePair(vault,'Pictures',pair,null,doc,()=>false);
    assert.deepEqual(paths,[item.cover]);
    assert.deepEqual(api.readGallery(JSON.stringify(item)),[{cover:paths[0],caption:'海边'}]);
});
test('adjacent and repeated galleries share pages, not captions; prose separates groups',()=>{
    const one=api.writeGallery([{cover:'a.jpg',video:'a.mp4'}]);
    const text=('intro\n'+one+one+'\n说明\n'+one).replace(/\n/g,'\r\n');
    const b=api.galleryBlocks(text);
    assert.equal(b.length,3);
    assert.equal(b[0].group.length,2);
    assert.equal(b[0].group,b[1].group);
    assert.notEqual(b[1].group,b[2].group);
    assert.equal(api.locateBlock(b,b[0].source,null,{count:3,index:1}),b[1]);
    assert.equal(api.locateBlock(b,b[0].source,null,{count:1,index:0}),null);
    const row=b[1].rows[0];
    const caption='海边\n记得 "那天" <strong>不要解析</strong>';
    const changed=api.updateRow(text,row,api.editedLine(row.raw,{caption}));
    const result=api.galleryBlocks(changed);
    assert.equal(result[0].rows[0].item.caption,undefined);
    assert.equal(result[1].rows[0].item.caption,caption);
    assert.equal(api.updateRow(changed,result[1].rows[0],api.editedLine(result[1].rows[0].raw,{caption:''})),text);
    assert.throws(()=>api.updateRow(changed,row,'overwrite'),/已变化/);
});
test('counterclockwise turns persist per occurrence and preserve captions and sources',()=>{
    for (const item of [{cover:'a.jpg',caption:'旅行'}, {cover:'a.jpg',video:'a.mp4',caption:'旅行'}]) {
        const original=api.writeGallery([item,item]);
        let text=original;
        for(const angle of [-90,-180,-270,0]){
            const row=api.galleryBlocks(text)[0].rows[1];
            text=api.updateRow(text,row,api.editedLine(row.raw,{rotate:true}));
            const [first,second]=api.galleryBlocks(text)[0].rows;
            assert.deepEqual(first.item,item);
            assert.deepEqual(second.item,{...item,...(angle?{rotation:angle}:{})});
            assert.equal(JSON.parse(api.editedLine(second.raw,{caption:'回忆'})).rotation || 0,angle);
        }
        assert.equal(text,original);
    }
    assert.throws(()=>api.readGallery('{"cover":"a.jpg","rotation":45}'),/旋转角度/);
});
test('editing a joined row after a layout refresh updates the owner and visible page',async()=>{
    const one=api.writeGallery([{cover:'a.jpg'}]);
    let text=one+one;
    const stale=api.galleryBlocks(text)[1].rows[0];
    const blocks=api.galleryBlocks(text);
    const view={file:{path:'note.md'},getMode:()=> 'preview'};
    const players=blocks.map(block=>({view,block,source:block.source}));
    const player=players[0];
    Object.assign(player,{
        rows:blocks[0].group,items:blocks[0].group.map(r=>r.item),
        ctx:{sourcePath:view.file.path},applyDetails(){},
        plugin:{resume:new WeakMap(),players:new Set(players),scheduleLayout(){},
            app:{vault:{process:async(file,edit)=>{text=edit(text)}}}}
    });
    await api.Gallery.prototype.saveItem.call(player,stale,{rotate:true});
    assert.equal(player.items[0].rotation,undefined);
    assert.equal(player.items[1].rotation,-90);
    assert.equal(players[1].source,api.galleryBlocks(text)[1].source);
    assert.equal(players[0].source,api.galleryBlocks(text)[0].source);
});
test('gallery syntax survives round trips including Windows line endings', () => {
    const row = {cover:'图集/测试 1.jpg',video:'图集/测试 1.mp4'};
    const block = api.writeGallery([row, row]).trim().split('\n');
    assert.equal(block[0], String.fromCharCode(96).repeat(3) + 'live-gallery');
    assert.deepEqual(api.readGallery(block.slice(1, -1).join('\r\n')), [row, row]);
});
test('rejects external URLs, Windows devices, traversal and malformed blocks', () => {
    for (const bad of ['a/../p', 'C:/file', 'file:///a','https://x','/a','..','NUL.jpg', 'aux', '.obsidian', 'a\\p', 'a//b', 'x:y'])
        assert.equal(api.validPath(bad), false, bad);
    for (const value of ['', '[]','{', '{"cover":"../p.jpg","video":"v.mp4"}', '{"cover":"p.jpg","video":"v.exe"}'])
        assert.throws(() => api.readGallery(value));
});
test('protects note on switching view, closing or editing during import', () => {
    const obj = { initial:'hello', file:{}, view:{ getMode:()=> 'source', editor:{ getValue:()=> 'hello' }, containerEl:{isConnected:true} } };
    const check = () => api.ImportModal.prototype.checkTarget.call(obj);
    assert.throws(check);
    obj.view.file = obj.file;
    check();
    obj.view.containerEl.isConnected = false;
    assert.throws(check);
    obj.view.containerEl.isConnected = true;
    obj.initial = 'changed';
    assert.throws(check);
});
test('same input reuses existing attachments; invalid existing files are never overwritten', async () => {
    let valid = true;
    const vault = {
        getAbstractFileByPath: () => new TFile(valid ? 5 : 0),
        readBinary: async () => new ArrayBuffer(5),
        createBinary: () => assert.fail('duplicate write')
    };
    const doc = { createElement: () => ({
        removeAttribute(){}, load(){}, naturalWidth:1, videoWidth:1,
        set src(url) { queueMicrotask(() => this.onload()); }
    }) };
    const pair = api.pairFiles(files(['test.HEIC', 'test.mov']))[0];
    const run = () => api.stagePair(vault, 'My Album', pair, null, doc, () => false);
    const first = await run();
    assert.deepEqual(await run(), first);
    assert.match(first.cover, /^My Album\/test-[0-9a-f]{20}\.jpg$/);
    valid = false;
    await assert.rejects(run, /未覆盖/);
});
