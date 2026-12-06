/**
 * 网易云音乐（匿名接口，不需要登录）。
 * 免费歌给完整版（320k）；VIP 歌匿名拿不到 —— 那部分交给换源。
 */

import { fetchRaw, getJson, querystring, UA_PC } from '../http.mjs';
import { stripHtml } from '../util.mjs';

const HEADERS = { 'User-Agent': UA_PC, Referer: 'https://music.163.com/', Cookie: 'os=pc; appver=2.9.7' };

function candOf(song) {
    const ar = Array.isArray(song.ar) ? song.ar : Array.isArray(song.artists) ? song.artists : [];
    const al = song.al || song.album || {};
    return {
        source: 'netease',
        title: stripHtml(song.name || ''),
        artist: ar.map((a) => stripHtml(a?.name || '')).filter(Boolean).join('、'),
        album: stripHtml(al.name || ''),
        duration: Math.round((Number(song.dt) || Number(song.duration) || 0) / 1000),
        cover: String(al.picUrl || '').replace(/^http:\/\//, 'https://'),
        ids: { id: String(song.id) },
        fee: Number(song.fee ?? song.privilege?.fee ?? 0),
    };
}

/** 搜索（cloudsearch，带封面地址）。 */
export async function search(keyword, { limit = 10 } = {}) {
    const res = await fetchRaw('https://music.163.com/api/cloudsearch/pc', {
        method: 'POST',
        headers: { ...HEADERS, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ s: keyword, type: 1, offset: 0, limit: String(limit) }).toString(),
        timeout: 12000,
    });
    let data = await res.json();
    if (!Array.isArray(data?.result?.songs)) {
        // cloudsearch 偶尔风控，退回老的 get/web
        data = await getJson(`https://music.163.com/api/search/get/web?${querystring({ s: keyword, type: 1, offset: 0, limit })}`, { headers: HEADERS, timeout: 12000 });
    }
    const songs = data?.result?.songs || [];
    return songs.map(candOf);
}

/**
 * 取播放地址。level: standard(128k) / exhigh(320k) / lossless。
 * @returns {{url:string, backups:string[], bitrate:number, size:number, duration:number, trial:boolean}|null}
 */
export async function getStream(cand, { level = 'exhigh' } = {}) {
    const id = cand?.ids?.id || cand?.id;
    if (!id) return null;
    const data = await getJson(`https://music.163.com/api/song/enhance/player/url/v1?${querystring({ ids: `[${id}]`, level, encodeType: 'mp3' })}`, { headers: HEADERS, timeout: 12000 });
    const item = data?.data?.[0];
    if (!item?.url) return null;
    // 接口偶尔给 http://，酒馆如果是 https 会被当成混合内容拦掉，统一升级
    const url = String(item.url).replace(/^http:\/\//, 'https://');
    // freeTrialInfo 有值 = 只给了一段试听
    const trial = Boolean(item.freeTrialInfo);
    return {
        source: 'netease',
        via: 'url',
        url,
        backups: [],
        bitrate: Number(item.br) || 0,
        size: Number(item.size) || 0,
        duration: Math.round((Number(item.time) || 0) / 1000),
        trial,
        directOk: true, // *.music.126.net 允许跨域
    };
}

/** 歌曲详情（批量）。 */
export async function songDetail(ids) {
    const list = (Array.isArray(ids) ? ids : [ids]).filter(Boolean);
    if (list.length === 0) return [];
    const data = await getJson(`https://music.163.com/api/song/detail?${querystring({ ids: JSON.stringify(list.map(Number)) })}`, { headers: HEADERS, timeout: 12000 });
    return (data?.songs || []).map(candOf);
}

/** 歌单 / 榜单。n 给大一点，一次把全部曲目拿回来。 */
export async function importPlaylist(id, { maxTracks = 3000 } = {}) {
    const data = await getJson(`https://music.163.com/api/v6/playlist/detail?${querystring({ id, n: 1000000 })}`, { headers: HEADERS, timeout: 25000 });
    const p = data?.playlist;
    if (!p) throw new Error(data?.code === 406 ? '网易云风控了，稍后再试' : data?.message || '歌单不存在或不是公开的');
    const tracks = (p.tracks || []).slice(0, maxTracks).map(candOf);
    return {
        name: stripHtml(p.name || ''),
        owner: stripHtml(p.creator?.nickname || ''),
        cover: p.coverImgUrl || '',
        count: Number(p.trackCount) || tracks.length,
        tracks: tracks.map((t) => ({ ...toTrack(t), platform: 'netease' })),
    };
}

/** 专辑。 */
export async function importAlbum(id, { maxTracks = 500 } = {}) {
    const data = await getJson(`https://music.163.com/api/v1/album/${Number(id)}`, { headers: HEADERS, timeout: 20000 });
    const al = data?.album;
    if (!al) throw new Error(data?.message || '专辑不存在');
    const songs = data.songs || al.songs || [];
    return {
        name: stripHtml(al.name || ''),
        owner: stripHtml((al.artists || al.artist || []).map((a) => a?.name || '').filter(Boolean).join('、')),
        cover: String(al.picUrl || '').replace(/^http:\/\//, 'https://'),
        count: Number(al.size) || songs.length,
        tracks: songs.slice(0, maxTracks).map((s) => ({ ...toTrack(candOf(s)), platform: 'netease' })),
    };
}

/** 歌手热门 50 首。 */
export async function importArtist(id) {
    const data = await getJson(`https://music.163.com/api/v1/artist/${Number(id)}`, { headers: HEADERS, timeout: 20000 });
    const ar = data?.artist;
    if (!ar) throw new Error(data?.message || '歌手不存在');
    return {
        name: `${stripHtml(ar.name || '')} 的热门歌曲`,
        owner: stripHtml(ar.name || ''),
        cover: ar.picUrl || '',
        count: (data.hotSongs || []).length,
        tracks: (data.hotSongs || []).map((s) => ({ ...toTrack(candOf(s)), platform: 'netease' })),
    };
}

/** 候选 -> 播放器曲目（统一字段）。 */
export function toTrack(cand) {
    return { title: cand.title, artist: cand.artist, album: cand.album, duration: cand.duration, cover: cand.cover, ids: { netease: { id: cand.ids.id } } };
}

/** 歌词（含翻译）。 */
export async function lyric(id) {
    if (!id) return null;
    const data = await getJson(`https://music.163.com/api/song/lyric?${querystring({ id, lv: 1, kv: 1, tv: -1 })}`, { headers: HEADERS, timeout: 10000 });
    const lrc = data?.lrc?.lyric || '';
    if (!lrc) return null;
    return { lrc, tlyric: data?.tlyric?.lyric || '', source: 'netease' };
}
