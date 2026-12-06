/**
 * 歌单：文本解析、结构归一化、增删查重、导入导出。
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeTrack, trackFromLine, parseBulkText, trackToLine, createStore, pushHistory, HISTORY_LIMIT } from '../../src/store.js';

function makeStore() {
    const settings = { state: { tracks: [], mode: 'order' }, save() {} };
    return { store: createStore(settings), settings };
}

test('normalizeTrack: 根据 ids / url 推断平台与默认值', () => {
    assert.equal(normalizeTrack({ title: 'A', ids: { kugou: { hash: 'x' } } }).platform, 'kugou');
    assert.equal(normalizeTrack({ title: 'A', ids: { netease: { id: 1 } } }).platform, 'netease');
    assert.equal(normalizeTrack({ title: 'A', ids: { qq: { mid: 'm' } } }).platform, 'qq');
    assert.equal(normalizeTrack({ title: 'A', ids: { bilibili: { bvid: 'BV1' } } }).platform, 'bilibili');
    assert.equal(normalizeTrack({ title: 'A', ids: { audius: { id: 'x' } } }).platform, 'audius');
    assert.equal(normalizeTrack({ title: 'A', ids: { itunes: { id: '1' } } }).platform, 'itunes');
    assert.equal(normalizeTrack({ title: 'A', url: 'https://x/a.mp3' }).platform, 'direct');
    assert.equal(normalizeTrack({ title: 'A' }).platform, 'manual');

    const t = normalizeTrack({ title: ' 晴天 ', artist: ' 周杰伦 ', duration: '269', status: 'bad' });
    assert.equal(t.title, '晴天');
    assert.equal(t.artist, '周杰伦');
    assert.equal(t.duration, 269);
    assert.equal(t.status, '');
    assert.ok(t.id.length > 1);
});

test('trackFromLine: 序号、「歌名 - 歌手」、「歌名+歌手」、排除词', () => {
    const a = trackFromLine('1. 晴天 - 周杰伦');
    assert.equal(a.title, '晴天');
    assert.equal(a.artist, '周杰伦');

    const b = trackFromLine('02、起风了<伴奏>+买辣椒也用券');
    assert.equal(b.title, '起风了');
    assert.equal(b.artist, '买辣椒也用券');
    assert.deepEqual(b.exclude, ['伴奏']);

    const c = trackFromLine('纯歌名');
    assert.equal(c.title, '纯歌名');
    assert.equal(c.artist, '');
    const d = trackFromLine('C++ - 某人');
    assert.equal(d.title, 'C++');
    assert.equal(d.artist, '某人');

    assert.equal(trackFromLine('   '), null);
});

test('parseBulkText: 多行文本跳过空行', () => {
    const list = parseBulkText('晴天 - 周杰伦\n\n3、起风了+买辣椒也用券\n夜曲 - 周杰伦');
    assert.equal(list.length, 3);
    assert.deepEqual(list.map((t) => t.title), ['晴天', '起风了', '夜曲']);
});

test('trackToLine / parseBulkText: 往返不丢歌名歌手和排除词', () => {
    const line = trackToLine(normalizeTrack({ title: '晴天', artist: '周杰伦', exclude: ['live'] }));
    assert.equal(line, '晴天<live>+周杰伦');
    const back = parseBulkText(line)[0];
    assert.equal(back.title, '晴天');
    assert.equal(back.artist, '周杰伦');
    assert.deepEqual(back.exclude, ['live']);
});

test('store: 加入 / 查重 / 删除 / 数量', () => {
    const { store } = makeStore();
    const { added, dup } = store.add([
        { title: '晴天', artist: '周杰伦' },
        { title: '晴天！', artist: '周杰伦' }, // 归一化后重复
        { title: '七里香', artist: '周杰伦' },
    ]);
    assert.equal(added.length, 2);
    assert.equal(dup, 1);
    assert.equal(store.length, 2);

    const id = added[0].id;
    assert.ok(store.get(id));
    assert.equal(store.get('nope'), null);
    store.remove(id);
    assert.equal(store.length, 1);
});

test('store: dedupe=false 允许重复加入', () => {
    const { store } = makeStore();
    store.add([{ title: '晴天', artist: '周杰伦' }, { title: '晴天', artist: '周杰伦' }], { dedupe: false });
    assert.equal(store.length, 2);
});

test('store: 导出 JSON 再导入，内容一致且重复被跳过', () => {
    const { store } = makeStore();
    store.add([
        { title: '晴天', artist: '周杰伦', duration: 269 },
        { title: '起风了', artist: '买辣椒也用券', duration: 325, ids: { kugou: { hash: 'ABC' } } },
    ]);
    const json = store.toJSON();
    const data = JSON.parse(json);
    assert.equal(data.app, '1987-music-player');
    assert.equal(data.count, 2);

    const { store: other } = makeStore();
    const r1 = other.importText(json);
    assert.equal(r1.added, 2);
    const r2 = other.importText(json);
    assert.equal(r2.added, 0);
    assert.equal(r2.dup, 2);
});

test('store: 导入纯文本歌单与错误提示', () => {
    const { store } = makeStore();
    const r = store.importText('晴天 - 周杰伦\n起风了+买辣椒也用券');
    assert.equal(r.added, 2);
    assert.equal(store.importText('   ').error, '内容是空的');
    assert.ok(store.importText('{坏 JSON').error.startsWith('JSON 解析失败'));
});

test('pushHistory: 最新在前、同一首去重、最多 50 条、不修改原数组', () => {
    const original = [];
    let history = original;
    for (let i = 0; i < HISTORY_LIMIT + 5; i++) {
        history = pushHistory(history, { id: `id${i}`, title: `T${i}`, artist: 'A' }, i + 1);
    }
    assert.equal(original.length, 0);
    assert.equal(history.length, HISTORY_LIMIT);
    assert.equal(history[0].id, `id${HISTORY_LIMIT + 4}`);
    assert.equal(history[0].title, `T${HISTORY_LIMIT + 4}`);
    assert.equal(history[0].at, HISTORY_LIMIT + 5);

    const replay = pushHistory(history, { id: 'id10', title: 'T10', artist: 'A' }, 999);
    assert.equal(replay.length, HISTORY_LIMIT);
    assert.equal(replay[0].id, 'id10');
    assert.equal(replay[0].at, 999);
    assert.equal(replay.filter((h) => h.id === 'id10').length, 1);

    // 没有 id 的歌曲直接忽略
    assert.equal(pushHistory(history, null).length, HISTORY_LIMIT);
    assert.equal(pushHistory(history, { title: '没有 id' }).length, HISTORY_LIMIT);
});

test('store: 上下移动不越界', () => {
    const { store } = makeStore();
    const { added } = store.add([{ title: 'A' }, { title: 'B' }, { title: 'C' }]);
    assert.equal(store.move(added[0].id, 1), 1);
    assert.deepEqual(store.all.map((t) => t.title), ['B', 'A', 'C']);
    assert.equal(store.move(added[0].id, -5), 0);
    assert.equal(store.move('nope', 1), -1);
});
