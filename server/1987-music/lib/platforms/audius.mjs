/**
 * Audius 免费音乐库（https://audius.co）。
 *
 * 公开 API，不需要 key：独立音乐人和用户上传的曲目，能拿到完整音频。
 * 中文歌主要靠用户上传（翻唱 / 现场 / 搬运），所以只作为「主流平台都拿不到时」的补充曲库。
 * 需要服务端插件：audius 的搜索接口没有给浏览器跨域头。
 */

import { getJson, UA_PC } from '../http.mjs';

const APP_NAME = '1987music';
const API = 'https://api.audius.co/v1';

function streamUrl(id) {
    return `${API}/tracks/${encodeURIComponent(id)}/stream?app_name=${APP_NAME}`;
}

function candOf(it) {
    const id = String(it.id || '').trim();
    if (!id) return null;
    // Audius 的上传标题经常写成「歌手 - 歌名」，拆一下才能和正常歌曲对上
    let title = String(it.title || '').trim();
    let artist = String(it.user?.name || '').trim();
    const m = title.match(/^(.{1,40}?)\s+[-–—]\s+(.{1,120})$/);
    if (m) {
        artist = m[1].trim();
        title = m[2].trim();
    }
    return {
        source: 'audius',
        via: 'audius',
        title,
        artist,
        album: '',
        duration: Number(it.duration) || 0,
        cover: it.artwork?.['480x480'] || it.artwork?.['150x150'] || '',
        ids: { id, audius: { id } },
        fee: 0,
        _stream: streamUrl(id),
    };
}

/** 搜索。 */
export async function search(keyword, { limit = 10 } = {}) {
    const url = `${API}/tracks/search?query=${encodeURIComponent(keyword)}&app_name=${APP_NAME}&limit=${limit}`;
    const data = await getJson(url, { headers: { 'User-Agent': UA_PC }, timeout: 8000 });
    return (data?.data || [])
        .filter((it) => it && it.id && it.is_streamable !== false)
        .map(candOf)
        .filter((c) => c && c.title);
}

/** 取播放地址（会 302 到 Audius 的 CDN）。 */
export async function getStream(cand) {
    const id = cand?.ids?.id || cand?.ids?.audius?.id;
    const url = cand?._stream || (id ? streamUrl(id) : '');
    if (!url) return null;
    return {
        source: 'audius',
        via: 'audius',
        url,
        backups: [],
        bitrate: 0,
        size: 0,
        duration: Number(cand?.duration) || 0,
        trial: false,
        directOk: true,
    };
}

/** Audius 没有 LRC 歌词。 */
export function lyric() {
    return null;
}
