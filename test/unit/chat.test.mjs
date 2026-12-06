/**
 * 聊天联动：点歌标签解析。
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scanSongTags, splitTagContent, parseSmartPick } from '../../src/chat.js';

test('splitTagContent: 歌名 - 歌手 / 歌名+歌手 / 只有歌名', () => {
    assert.deepEqual(splitTagContent('晴天 - 周杰伦'), { title: '晴天', artist: '周杰伦' });
    assert.deepEqual(splitTagContent('晴天—周杰伦'), { title: '晴天', artist: '周杰伦' });
    assert.deepEqual(splitTagContent('晴天+周杰伦'), { title: '晴天', artist: '周杰伦' });
    assert.deepEqual(splitTagContent('晴天'), { title: '晴天', artist: '' });
    assert.deepEqual(splitTagContent('  起风了  '), { title: '起风了', artist: '' });
});

test('scanSongTags: 默认 [点一首歌: ...] 标签', () => {
    const text = '好啊，来一首吧。[点一首歌: 晴天 - 周杰伦] 还有 [点一首歌：起风了] 这首也不错。';
    const tags = scanSongTags(text);
    assert.equal(tags.length, 2);
    assert.equal(tags[0].title, '晴天');
    assert.equal(tags[0].artist, '周杰伦');
    assert.equal(tags[1].title, '起风了');
    assert.equal(tags[1].artist, '');
});

test('scanSongTags: 排除词 <...> 写进 exclude', () => {
    const [t] = scanSongTags('[点一首歌: 晴天<伴奏> - 周杰伦<live>]');
    assert.equal(t.title, '晴天');
    assert.equal(t.artist, '周杰伦');
    assert.deepEqual(t.exclude, ['伴奏', 'live']);
});

test('scanSongTags: 支持自定义正则（两个捕获组 = 歌名 / 歌手）', () => {
    const tags = scanSongTags('「点歌:晴天/周杰伦」然后「点歌:夜曲/周杰伦」', '「点歌[:：]([^/」]+)/([^」]+)」');
    assert.equal(tags.length, 2);
    assert.equal(tags[0].title, '晴天');
    assert.equal(tags[0].artist, '周杰伦');
    assert.equal(tags[1].title, '夜曲');
});

test('scanSongTags: 非法正则回退默认规则，普通文本不产生标签', () => {
    assert.deepEqual(scanSongTags('普通聊天内容，没有点歌'), []);
    const tags = scanSongTags('[点一首歌: 晴天]', '([');
    assert.equal(tags.length, 1);
    assert.equal(tags[0].title, '晴天');
});

test('parseSmartPick: 模型返回的一行「歌名 - 歌手」', () => {
    assert.deepEqual(parseSmartPick('晴天 - 周杰伦'), { title: '晴天', artist: '周杰伦' });
    assert.deepEqual(parseSmartPick('[点一首歌: 起风了 - 买辣椒也用券]'), { title: '起风了', artist: '买辣椒也用券' });
    assert.deepEqual(parseSmartPick('「夜曲 — 周杰伦」\n这首歌很合适'), { title: '夜曲', artist: '周杰伦' });
    assert.deepEqual(parseSmartPick('《海底》'), { title: '海底', artist: '' });
    assert.deepEqual(parseSmartPick('推荐歌曲：晴天 - 周杰伦'), { title: '晴天', artist: '周杰伦' });
});

test('splitTagContent: 优先按「空格 + 连字符 + 空格」分，不拆坏 A-Lin', () => {
    assert.deepEqual(splitTagContent('A-Lin - 给我一个理由忘记'), { title: 'A-Lin', artist: '给我一个理由忘记' });
    assert.deepEqual(splitTagContent('周杰伦-晴天'), { title: '周杰伦', artist: '晴天' });
    assert.deepEqual(splitTagContent('夜曲 + 周杰伦'), { title: '夜曲', artist: '周杰伦' });
});

test('parseSmartPick: NONE / 空内容 / 超长内容返回 null', () => {
    assert.equal(parseSmartPick('NONE'), null);
    assert.equal(parseSmartPick('none'), null);
    assert.equal(parseSmartPick('   '), null);
    assert.equal(parseSmartPick('a'.repeat(81)), null);
});
