/**
 * QQ 音乐（匿名接口）。
 * QQ 现在匿名拿不到播放地址（vkey 接口返回 500003），所以这里只做「导入」和「搜索」：
 * 导进来的歌靠换源到酷狗 / 酷我 / 网易云来播。
 */

import { getJson, querystring, UA_PC } from '../http.mjs';
import { decodeHtmlEntities, qqCover, stripHtml } from '../util.mjs';

const HEADERS = { 'User-Agent': UA_PC, Referer: 'https://y.qq.com/' };

function candOf(it) {
    return {
        source: 'qq',
        title: decodeHtmlEntities(it.songname || it.name || it.songName || it.title || ''),
        artist: (Array.isArray(it.singer) ? it.singer : []).map((s) => decodeHtmlEntities(s?.name || '')).filter(Boolean).join('、'),
        album: decodeHtmlEntities(it.albumname || it.albumName || ''),
        duration: Number(it.interval) || 0,
        cover: qqCover(it.albummid || it.albumMid),
        ids: { mid: String(it.songmid || it.mid || ''), id: String(it.songid || it.id || ''), mediaMid: String(it.strMediaMid || it.media_mid || it.file?.media_mid || '') },
        fee: Number(it.pay?.payplay ?? it.pay?.payPlay ?? 0),
    };
}

/** 搜索。 */
export async function search(keyword, { limit = 10 } = {}) {
    const data = await getJson(`https://c.y.qq.com/soso/fcgi-bin/client_search_cp?${querystring({ w: keyword, format: 'json', p: 1, n: limit })}`, { headers: HEADERS, timeout: 12000 });
    return (data?.data?.song?.list || []).map(candOf);
}

/** 歌单（公开歌单）。 */
export async function importPlaylist(dissid) {
    const qs = querystring({ type: 1, utf8: 1, disstid: dissid, loginUin: 0, format: 'json', inCharset: 'GB2312', outCharset: 'utf-8', notice: 0, platform: 'yqq.json', needNewCode: 0 });
    const data = await getJson(`https://c.y.qq.com/qzone/fcg-bin/fcg_ucc_getcdinfo_byids_cp.fcg?${qs}`, { headers: HEADERS, timeout: 15000 });
    const cd = data?.cdlist?.[0];
    if (!cd) throw new Error(Number(data?.code) === 10 ? '这个 QQ 音乐歌单不存在、已删除或不是公开的' : data?.message || 'QQ 音乐歌单读取失败');
    return {
        name: decodeHtmlEntities(cd.dissname || ''),
        owner: decodeHtmlEntities(cd.creator?.name || cd.nickname || cd.creatorname || ''),
        cover: cd.logo || '',
        count: Number(cd.songnum ?? cd.total_song_num) || (cd.songlist || []).length,
        tracks: (cd.songlist || []).map((it) => ({ ...toTrack(candOf(it)), platform: 'qq' })),
    };
}

/** 专辑。 */
export async function importAlbum(albummid) {
    const qs = querystring({ albummid, format: 'json', platform: 'yqq.json', sin: 0, ein: 500 });
    const data = await getJson(`https://c.y.qq.com/v8/fcg-bin/fcg_v8_album_info_cp.fcg?${qs}`, { headers: HEADERS, timeout: 15000 });
    const al = data?.data;
    if (!al || Number(data?.code) !== 0) throw new Error(data?.message || 'QQ 音乐专辑读取失败');
    return {
        name: decodeHtmlEntities(al.name || ''),
        owner: decodeHtmlEntities(al.singername || ''),
        cover: qqCover(al.mid),
        count: Number(al.total_song_num ?? al.total) || (al.list || []).length,
        tracks: (al.list || []).map((it) => ({ ...toTrack(candOf(it)), platform: 'qq' })),
    };
}

/** 单曲。 */
export async function importSong(mid) {
    const data = await getJson(`https://c.y.qq.com/v8/fcg-bin/fcg_play_single_song.fcg?${querystring({ songmid: mid, format: 'json', platform: 'yqq.json' })}`, { headers: HEADERS, timeout: 12000 });
    const it = Array.isArray(data?.data) ? data.data[0] : null;
    if (!it) throw new Error('QQ 音乐歌曲不存在');
    const t = candOf({ ...it, songname: it.name || it.title, songmid: it.mid, songid: it.id });
    const track = { ...toTrack(t), platform: 'qq' };
    return { name: track.title, owner: track.artist, cover: track.cover, count: 1, tracks: [track] };
}

/** 候选 -> 播放器曲目。 */
export function toTrack(cand) {
    return { title: cand.title, artist: cand.artist, album: cand.album, duration: cand.duration, cover: cand.cover, ids: { qq: { mid: cand.ids.mid, id: cand.ids.id } } };
}

/** 歌词（含翻译）。 */
export async function lyric(mid) {
    if (!mid) return null;
    const data = await getJson(`https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?${querystring({ songmid: mid, format: 'json', nobase64: 1, inCharset: 'utf-8', outCharset: 'utf-8' })}`, { headers: HEADERS, timeout: 10000 });
    const lrc = stripHtml(data?.lyric || '');
    if (!lrc) return null;
    return { lrc, tlyric: stripHtml(data?.trans || ''), source: 'qq' };
}
