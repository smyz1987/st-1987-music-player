/**
 * GD音乐台聚合接口（music-api.gdstudio.xyz）—— 原版播放器唯一使用的音源。
 *
 * 现状（2026-12 实测 / 官方文档 2026-09-16 版）：
 *   - 可用音源只剩 netease、joox、bilibili（kuwo / kugou / tencent 全部返回 400）；
 *   - 访问频率限制：5 分钟内不超过 50 次请求，超了返回 503；
 *   - 许可 CC BY-NC 4.0，仅供学习，使用需注明出处「GD音乐台(music.gdstudio.xyz)」。
 * 所以这里做两件事：令牌桶限流（留一点余量）+ 只当兜底音源用（joox / B 站有独家曲库）。
 */

import { getJson, querystring, HttpError } from '../http.mjs';

export const GDBASE = 'https://music-api.gdstudio.xyz/api.php';
/** 当前可用音源（官方文档动态更新）。 */
export const GD_SOURCES = ['netease', 'joox', 'bilibili'];

const CAPACITY = 44; // 官方 50，留 6 次余量
const WINDOW_MS = 5 * 60 * 1000;
const stamps = [];

function takeToken() {
    const now = Date.now();
    while (stamps.length && now - stamps[0] > WINDOW_MS) stamps.shift();
    if (stamps.length >= CAPACITY) {
        throw new HttpError('GD音乐台接口达到频率限制（5 分钟 50 次），请稍后再试', { code: 'RATE_LIMITED' });
    }
    stamps.push(now);
}

export function gdQuotaLeft() {
    const now = Date.now();
    while (stamps.length && now - stamps[0] > WINDOW_MS) stamps.shift();
    return Math.max(0, CAPACITY - stamps.length);
}

async function gd(params) {
    takeToken();
    const res = await getJson(`${GDBASE}?${querystring(params)}`, { headers: { 'User-Agent': 'Mozilla/5.0', Origin: 'https://music.gdstudio.xyz', Referer: 'https://music.gdstudio.xyz/' }, timeout: 15000 });
    return res;
}

function candOf(it, source) {
    return {
        source,
        via: 'gdstudio',
        title: String(it.name || ''),
        artist: Array.isArray(it.artist) ? it.artist.join('、') : String(it.artist || ''),
        album: String(it.album || ''),
        duration: 0,
        cover: '',
        ids: { id: String(it.id || ''), lyricId: String(it.lyric_id || it.id || '') },
        fee: 0,
    };
}

/** 搜索。 */
export async function search(keyword, source = 'netease', { limit = 10 } = {}) {
    const data = await gd({ types: 'search', source, name: keyword, count: limit, pages: 1 });
    return Array.isArray(data) ? data.map((it) => candOf(it, source)) : [];
}

/** 取播放地址。 */
export async function getStream(cand, { br = 320 } = {}) {
    const source = cand?.source || 'netease';
    const data = await gd({ types: 'url', source, id: cand?.ids?.id, br });
    if (!data?.url) return null;
    const isBili = source === 'bilibili';
    return {
        source,
        via: 'gdstudio',
        url: data.url,
        backups: [],
        bitrate: Number(data.br) || 0,
        size: Number(data.size) || 0,
        duration: 0,
        trial: false,
        // B 站的 CDN 校验 Referer，浏览器直连会 403，必须走中转
        directOk: !isBili,
        proxyHeaders: isBili ? { Referer: 'https://www.bilibili.com/', 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36' } : {},
    };
}

/** 歌词。 */
export async function lyric(cand) {
    const data = await gd({ types: 'lyric', source: cand?.source || 'netease', id: cand?.ids?.lyricId || cand?.ids?.id });
    if (!data?.lyric) return null;
    return { lrc: data.lyric, tlyric: data.tlyric || '', source: 'gdstudio' };
}

/** 网易云歌单。 */
export async function playlist(id) {
    const data = await gd({ types: 'playlist', source: 'netease', id });
    const tracks = data?.playlist?.tracks || [];
    return {
        name: data?.playlist?.name || '',
        owner: '',
        cover: data?.playlist?.coverImgUrl || '',
        count: tracks.length,
        tracks: tracks.map((s) => ({
            title: String(s.name || ''),
            artist: (s.ar || []).map((a) => a.name).join('、'),
            album: s.al?.name || '',
            duration: Math.round((Number(s.dt) || 0) / 1000),
            cover: s.al?.picUrl || '',
            platform: 'netease',
            ids: { netease: { id: String(s.id) } },
        })),
    };
}
