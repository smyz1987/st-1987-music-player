/**
 * 哔哩哔哩（匿名）。把视频的音频当歌来听 —— 翻唱 / 鬼畜 / 纯音乐 / 小众曲子的兜底曲库。
 * 视频信息从页面里的 __INITIAL_STATE__ 取；取流用 playurl（需要一枚游客 buvid3 cookie）。
 */

import { fetchRaw, getJson, querystring, UA_PC, parseLoose } from '../http.mjs';
import { stripHtml } from '../util.mjs';

const HEAD = { 'User-Agent': UA_PC, Referer: 'https://www.bilibili.com/' };
// B 站的 CDN 会校验 Referer，中转时带上
export const BILI_PROXY_HEADERS = { Referer: 'https://www.bilibili.com/', 'User-Agent': UA_PC };

let cookieCache = { cookie: '', at: 0 };

/** 游客 cookie（buvid3/buvid4），没有它 playurl / 搜索会 412。缓存 2 小时。 */
async function visitorCookie() {
    if (cookieCache.cookie && Date.now() - cookieCache.at < 2 * 60 * 60 * 1000) return cookieCache.cookie;
    const spi = await getJson('https://api.bilibili.com/x/frontend/finger/spi', { headers: { 'User-Agent': UA_PC, Referer: 'https://www.bilibili.com/' }, timeout: 12000 });
    const cookie = `buvid3=${spi?.data?.b_3 || ''}; buvid4=${spi?.data?.b_4 || ''}; b_nut=${Math.floor(Date.now() / 1000)}`;
    cookieCache = { cookie, at: Date.now() };
    return cookie;
}

/** 视频信息（标题 / UP 主 / 封面 / 分 P）。 */
export async function view(bvid) {
    const page = await fetchRaw(`https://www.bilibili.com/video/${bvid}`, { headers: { ...HEAD, 'Accept-Language': 'zh-CN,zh;q=0.9' }, timeout: 15000 });
    const html = await page.text();
    const m = html.match(/window\.__INITIAL_STATE__\s*=\s*(\{[\s\S]*?\});\s*\(function/s);
    const state = m ? parseLoose(m[1]) : null;
    const vd = state?.videoData;
    if (!vd) return null;
    const pages = Array.isArray(vd.pages) && vd.pages.length ? vd.pages : [{ cid: vd.cid, part: '', duration: vd.duration }];
    return {
        title: stripHtml(vd.title || ''),
        owner: stripHtml(vd.owner?.name || ''),
        cover: String(vd.pic || '').replace(/^http:\/\//, 'https://'),
        duration: Number(vd.duration) || 0,
        bvid: vd.bvid || bvid,
        pages: pages.map((p) => ({ cid: Number(p.cid), part: stripHtml(p.part || ''), duration: Number(p.duration) || 0 })),
    };
}

/** 导入一个视频（多 P 的每个 P 算一首）。 */
export async function importVideo(bvid) {
    const info = await view(bvid);
    if (!info) throw new Error('B 站视频读取失败（可能不存在、限流或需要登录）');
    const multi = info.pages.length > 1;
    return {
        name: info.title,
        owner: info.owner,
        cover: info.cover,
        count: info.pages.length,
        tracks: info.pages.map((p) => ({
            title: multi && p.part ? `${info.title} - ${p.part}` : info.title,
            artist: info.owner,
            album: 'B站视频',
            duration: p.duration || info.duration,
            cover: info.cover,
            platform: 'bilibili',
            ids: { bilibili: { bvid: info.bvid, cid: p.cid } },
        })),
    };
}

function durText(text) {
    const m = String(text || '').match(/^(?:(\d+):)?(\d{1,2}):(\d{2})$/);
    if (!m) return 0;
    return Number(m[1] || 0) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

/** 搜索视频。 */
export async function search(keyword, { limit = 10 } = {}) {
    const cookie = await visitorCookie();
    const data = await getJson(`https://api.bilibili.com/x/web-interface/search/type?${querystring({ search_type: 'video', keyword, page: 1 })}`, { headers: { ...HEAD, Cookie: cookie }, timeout: 12000 });
    const list = data?.data?.result || [];
    return list.slice(0, limit).map((it) => ({
        source: 'bilibili',
        title: stripHtml(it.title || ''),
        artist: stripHtml(it.author || ''),
        album: 'B站视频',
        duration: durText(it.duration),
        cover: String(it.pic || '').replace(/^http:\/\//, 'https://'),
        ids: { bvid: it.bvid || '' },
        fee: 0,
    }));
}

/** 取音频流。 */
export async function getStream(cand) {
    const ids = cand?.ids || {};
    let bvid = ids.bvid;
    let cid = ids.cid;
    if (!bvid) return null;
    if (!cid) {
        const info = await view(bvid);
        if (!info) return null;
        cid = info.pages?.[0]?.cid;
    }
    if (!cid) return null;
    const cookie = await visitorCookie();
    const data = await getJson(`https://api.bilibili.com/x/player/playurl?${querystring({ bvid, cid, fnval: 16, fnver: 0, fourk: 1 })}`, { headers: { ...HEAD, Cookie: cookie }, timeout: 12000 });
    const audio = (data?.data?.dash?.audio || []).filter((a) => a.baseUrl || a.base_url);
    if (audio.length === 0) return null;
    audio.sort((a, b) => (b.bandwidth || 0) - (a.bandwidth || 0));
    // 优先 https 的地址（酒馆跑在 https 下时 http 会被当成混合内容）
    const best = audio.find((a) => /^https:\/\//.test(a.baseUrl || a.base_url)) || audio[0];
    return {
        source: 'bilibili',
        via: 'dash',
        url: best.baseUrl || best.base_url,
        backups: audio.slice(1, 4).map((a) => a.baseUrl || a.base_url),
        bitrate: Math.round((best.bandwidth || 0) / 1000) * 1000,
        size: 0,
        duration: Number(cand.duration) || 0,
        trial: false,
        directOk: false,
        proxyHeaders: BILI_PROXY_HEADERS,
    };
}
