/**
 * 公共音源池：网上各家免费维护的 Meting 协议接口（全部允许跨域，所以扩展不装服务端插件时也能直接用）。
 *
 * 这些站点本质上都是网易云 / QQ 音乐的匿名代理：免费歌完整版、搜索、歌单、歌词、封面都好用，
 * 对硬 VIP 歌同样无能为力 —— 但作为「网易云直连被风控时的备用线路」和「导入/搜索/歌词源」很有价值。
 *
 * 音源列表可以在扩展设置里增删、排序、填自定义地址，这里只是出厂预设。
 */

import { fetchRaw, querystring, UA_PC } from '../http.mjs';

/**
 * @typedef {{id:string, name:string, base:string, style:'injahow'|'metowolf', servers:string[], search?:boolean}} PublicSource
 */
export const PUBLIC_SOURCES = [
    { id: 'qijieya', name: '祈杰 Meting', base: 'https://api.qijieya.cn/meting/', style: 'injahow', servers: ['netease', 'tencent'], search: true },
    { id: 'liiiu', name: '清羽 Meting', base: 'https://met.liiiu.cn/meting/api', style: 'metowolf', servers: ['netease', 'tencent'], search: true },
    { id: 'injahow', name: 'Meting (injahow)', base: 'https://api.injahow.cn/meting/', style: 'injahow', servers: ['netease', 'tencent'], search: false },
    { id: 'i-meto', name: 'Meting (i-meto)', base: 'https://api.i-meto.com/meting/api', style: 'metowolf', servers: ['netease', 'tencent'], search: true },
];

const SERVER_ALIAS = { netease: ['netease'], tencent: ['tencent'], qq: ['tencent'] };

function build(source, params) {
    return source.base + (source.base.includes('?') ? '&' : '?') + querystring(params, { sort: false });
}

/** 把各家字段名统一成候选结构。 */
function candOf(source, it, server) {
    const id = String(it.id || it.song_id || it.songid || '').trim();
    const urlId = String(it.url || '').match(/[?&]id=(\d+)/)?.[1] || id;
    const rid = urlId || id;
    return {
        source: server === 'tencent' ? 'qq' : 'netease',
        via: source.id,
        title: String(it.title || it.name || it.songname || '').trim(),
        artist: String(it.author || it.artist || '').trim(),
        album: String(it.album || '').trim(),
        duration: Number(it.duration) || 0,
        cover: it.pic || '',
        ids: server === 'tencent' ? { mid: String(it.songmid || id) } : { id: rid },
        fee: 0,
        _links: { url: it.url || '', lrc: it.lrc || '', pic: it.pic || '' },
    };
}

async function fetchList(source, params) {
    const res = await fetchRaw(build(source, params), { headers: { 'User-Agent': UA_PC }, timeout: 12000 });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    let data = await res.json();
    if (!Array.isArray(data)) data = data?.data || data?.playlist || [];
    return Array.isArray(data) ? data : [];
}

/** 搜索（只有标了 search:true 的音源支持）。 */
export async function search(source, keyword, { server = 'netease', limit = 10 } = {}) {
    if (!source.search) return [];
    const list = await fetchList(source, { server, type: 'search', id: keyword });
    return list.slice(0, limit).map((it) => candOf(source, it, server));
}

/** 歌单 / 专辑。 */
export async function playlist(source, { server = 'netease', type = 'playlist', id }) {
    const list = await fetchList(source, { server, type, id });
    return list.map((it) => candOf(source, it, server));
}

/**
 * 取真实音频地址：接口返回的 url 字段是一个会 302 的跳转地址，跟随它拿到 CDN 直链。
 * @returns {{url:string, duration:number, bitrate:number}|null}
 */
export async function resolveUrl(source, { server = 'netease', id, br = '', link = '' }) {
    // i-meto 这类实现要求带上它自己签发的 auth 参数，所以优先用搜索结果里给的完整链接
    const endpoint = link || build(source, { server, type: 'url', id, ...(br ? { br } : {}) });
    const res = await fetchRaw(endpoint, { headers: { Range: 'bytes=0-1', 'User-Agent': UA_PC }, timeout: 15000 });
    const type = res.headers.get('content-type') || '';
    try {
        await res.bodyStream()?.cancel();
    } catch {
        /* ignore */
    }
    if ((res.status !== 200 && res.status !== 206) || !/audio|octet-stream|mpeg/i.test(type)) return null;
    return { url: res.url, endpoint };
}

/** 歌词（LRC 文本）。 */
export async function lyric(source, { server = 'netease', id }) {
    const res = await fetchRaw(build(source, { server, type: 'lrc', id }), { headers: { 'User-Agent': UA_PC }, timeout: 10000 });
    const text = await res.text();
    if (!res.ok || !/\[\d{1,3}:\d{1,2}/.test(text)) return null;
    return { lrc: text, tlyric: '', source: source.id };
}

export const SERVERS = SERVER_ALIAS;
