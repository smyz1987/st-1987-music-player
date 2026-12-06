/**
 * 链接识别（前端 src/lib/links.js，和服务端是同一份生成物）。
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseMusicLink, extractLinks } from '../../src/lib/links.js';
import { parseMusicLink as parseServer } from '../../server/1987-music/lib/links.mjs';
import { hostAllowed } from '../../server/1987-music/lib/http.mjs';

const cases = [
    ['https://t1.kugou.com/vKWL80G8V3', 'kugou', 'short'],
    ['https://t3.kugou.com/song.html?id=abc', 'kugou', 'short'],
    ['https://music.163.com/#/playlist?id=3778678', 'netease', 'playlist', '3778678'],
    ['https://music.163.com/playlist?id=3778678&userid=1', 'netease', 'playlist', '3778678'],
    ['https://music.163.com/song?id=186016', 'netease', 'song', '186016'],
    ['https://music.163.com/#/song?id=186016', 'netease', 'song', '186016'],
    ['https://y.music.163.com/m/playlist?id=123', 'netease', 'playlist', '123'],
    ['https://music.163.com/#/album?id=123', 'netease', 'album', '123'],
    ['https://music.163.com/#/artist?id=123', 'netease', 'artist', '123'],
    ['https://163cn.tv/abc', 'netease', 'short'],
    ['https://www.kugou.com/song/#hash=B3A52A7A958BF0AED0EBFBA2E9A818B7', 'kugou', 'song', 'B3A52A7A958BF0AED0EBFBA2E9A818B7'],
    ['https://www.kugou.com/yy/special/single/8499397.html', 'kugou', 'playlist', '8499397'],
    ['https://www.kugou.com/yy/album/17500506.html', 'kugou', 'album', '17500506'],
    ['https://y.qq.com/n/ryqq/playlist/7666376432', 'qq', 'playlist', '7666376432'],
    ['https://i.y.qq.com/n2/m/share/details/taoge.html?id=7666376432', 'qq', 'playlist', '7666376432'],
    ['https://y.qq.com/n/ryqq/albumDetail/000MkMni19ClKG', 'qq', 'album', '000MkMni19ClKG'],
    ['https://y.qq.com/n/ryqq/songDetail/0039MnYb0qxYhV', 'qq', 'song', '0039MnYb0qxYhV'],
    ['https://c6.y.qq.com/base/fcgi-bin/u?__=abc', 'qq', 'short'],
    ['https://www.kuwo.cn/playlist_detail/123456', 'kuwo', 'playlist', '123456'],
    ['https://www.kuwo.cn/album_detail/123', 'kuwo', 'album', '123'],
    ['https://www.bilibili.com/video/BV1GJ411x7h7', 'bilibili', 'video', 'BV1GJ411x7h7'],
    ['https://m.bilibili.com/video/BV1GJ411x7h7?p=2', 'bilibili', 'video', 'BV1GJ411x7h7'],
    ['https://b23.tv/abc123', 'bilibili', 'short'],
    ['https://example.com/a.mp3', 'direct', 'direct'],
];

test('parseMusicLink: 各平台的分享链接都能认出来', () => {
    for (const [url, platform, kind, id] of cases) {
        const r = parseMusicLink(url);
        assert.equal(r.ok, true, `${url} 应该能识别`);
        assert.equal(r.platform, platform, url);
        assert.equal(r.kind, kind, url);
        if (id !== undefined) assert.equal(r.id, id, url);
    }
});

test('parseMusicLink: 认不出来的链接给出可读的原因', () => {
    for (const url of ['https://example.com/x', '', '   ', '随便一段文字', 'javascript:alert(1)']) {
        const r = parseMusicLink(url);
        assert.equal(r.ok, false, url);
        assert.ok(r.reason && r.message, url);
    }
});

test('酷狗概念版分享页：specialid 原样保留（-2147483648 是「合集」的标记，不能当成无效值丢掉）', () => {
    const url = 'https://activity.kugou.com/share/v-a00a45b0/index.html?u=1507877093&h1=xx&specialid=-2147483648&global_specialid=collection_3_1507877093_10_0&cType=0';
    const r = parseMusicLink(url);
    assert.equal(r.ok, true);
    assert.equal(r.platform, 'kugou');
    assert.equal(r.kind, 'playlist');
    assert.equal(r.id, '-2147483648');
    assert.ok(JSON.stringify(r.extra || {}).includes('collection_3_1507877093_10_0'), JSON.stringify(r));
});

test('extractLinks: 从一大段聊天文字里把链接抠出来（没写 http 的也要）', () => {
    const text = '给你 https://music.163.com/#/playlist?id=1 还有 t1.kugou.com/vKWL80G8V3 和（https://y.qq.com/n/ryqq/songDetail/0039MnYb0qxYhV?adtag=1）。完事';
    assert.deepEqual(extractLinks(text), ['https://music.163.com/#/playlist?id=1', 't1.kugou.com/vKWL80G8V3', 'https://y.qq.com/n/ryqq/songDetail/0039MnYb0qxYhV?adtag=1']);
});

test('前后端用的是同一份链接解析', () => {
    for (const [url] of cases) {
        assert.deepEqual(parseMusicLink(url), parseServer(url), url);
    }
});

test('hostAllowed: 白名单按后缀匹配，拦住 IP / 内网 / 伪装后缀', () => {
    const list = ['kugou.com', 'music.126.net'];
    assert.equal(hostAllowed('https://webfs.cloud.kugou.com/a.mp3', list), true);
    assert.equal(hostAllowed('https://kugou.com/', list), true);
    assert.equal(hostAllowed('https://m801.music.126.net/a.mp3', list), true);
    assert.equal(hostAllowed('https://notkugou.com/a.mp3', list), false, '后缀相似不算');
    assert.equal(hostAllowed('https://kugou.com.evil.io/a.mp3', list), false, '不能靠子域名伪装');
    assert.equal(hostAllowed('http://127.0.0.1:8000/x', list), false);
    assert.equal(hostAllowed('http://192.168.1.2/x', list), false);
    assert.equal(hostAllowed('http://localhost/x', list), false);
    assert.equal(hostAllowed('http://[::1]/x', list), false);
    assert.equal(hostAllowed('not a url', list), false);
});
