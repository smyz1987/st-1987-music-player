/**
 * 酷狗音源（含酷狗概念版）。
 *
 * 接口来自酷狗官方的 H5 分享页 / 移动版页面，签名算法（NVPh5oo... 盐 + 参数字典序 + md5）
 * 是从分享页前端包里还原的公开算法，只用于读取分享链接里本来就公开的歌单和歌曲信息。
 */

import { fetchRaw, getJson, querystring, UA_MB, UA_PC } from '../http.mjs';
import { md5, splitArtistTitle, stripHtml, kugouCover, matchScore } from '../util.mjs';

export const H5_KEY = 'NVPh5oo715z5DIWAeQlhMDsWXXQV4hwt';

/**
 * 酷狗 H5 接口签名。
 * @param {object} params 业务参数
 * @param {object|null} body POST 的 JSON body（签名字符串末尾要拼上它的 JSON）
 * @param {{useH5?: boolean}} opts useH5 会补上 srcappid / clientver / clienttime / mid / uuid / dfid
 */
export function kgSign(params, body = null, { useH5 = false } = {}) {
    let p = { ...params };
    if (useH5) {
        const t = Date.now();
        p = { srcappid: '2919', clientver: '20000', clienttime: t, mid: t, uuid: t, dfid: '-', ...p };
    }
    const parts = Object.keys(p)
        .sort()
        .map((k) => `${k}=${p[k]}`);
    if (body != null) parts.push(JSON.stringify(body));
    parts.unshift(H5_KEY);
    parts.push(H5_KEY);
    p.signature = md5(parts.join(''));
    return p;
}

const KG_HEADERS = { 'User-Agent': UA_MB, Referer: 'https://activity.kugou.com/' };
const BASE_H5 = { mid: '-', uid: 0, appid: 1058, token: '', dfid: '-' };

async function kgGet(url, params, { h5 = false, headers = {} } = {}) {
    const p = kgSign(params, null, { useH5: h5 });
    // 分享页在发 H5 请求时，会把 clienttime / dfid / mid 同时放进请求头 —— info_v2 会校验这个
    const h5Headers = h5 ? { clienttime: String(p.clienttime), dfid: String(p.dfid), mid: String(p.mid) } : {};
    const res = await fetchRaw(`${url}?${querystring(p)}`, { headers: { ...KG_HEADERS, ...h5Headers, ...headers }, timeout: 12000 });
    return res.json();
}

function coverOf(item) {
    return kugouCover(item?.trans_param?.union_cover || item?.cover || item?.album_img || item?.img || '');
}

/** 搜索结果 / 歌单曲目 -> 统一的候选结构。 */
function normalizeSearchItem(t) {
    return {
        source: 'kugou',
        title: stripHtml(t.songname || t.songName || t.name || ''),
        artist: stripHtml(t.singername || t.author_name || ''),
        album: stripHtml(t.album_name || t.albumname || t.albumName || ''),
        duration: Number(t.duration) || 0,
        cover: coverOf(t),
        ids: { hash: String(t.hash || '').toUpperCase(), albumId: Number(t.album_id) || 0, audioId: Number(t.album_audio_id || t.audio_id) || 0 },
        fee: Number(t.privilege ?? t.feetype ?? 0),
    };
}

/** 搜索歌曲（无需签名）。 */
export async function search(keyword, { limit = 10 } = {}) {
    const res = await fetchRaw(`https://mobiles.kugou.com/api/v3/search/song?${querystring({ format: 'json', keyword, page: 1, pagesize: limit })}`, {
        headers: { 'User-Agent': UA_MB, Referer: 'https://m.kugou.com/' },
        timeout: 12000,
    });
    const data = await res.json();
    if (data?.status !== 1 || !Array.isArray(data?.data?.info)) return [];
    return data.data.info.map(normalizeSearchItem);
}

/** 按 hash 取歌曲信息（无需签名）。拿不到 url 时 data[0].url 是空串。 */
export async function songInfo(hash, albumId = 0) {
    const params = JSON.stringify([{ hash, albumid: Number(albumId) || 0 }]);
    const res = await fetchRaw(`https://m3ws.kugou.com/api/v1/song/get_by_hashs_album?${querystring({ params, format: 'json' })}`, {
        headers: { 'User-Agent': UA_MB, Referer: 'https://m.kugou.com/' },
        timeout: 12000,
    });
    const data = await res.json();
    const item = Array.isArray(data?.data) ? data.data[0] : null;
    if (!item || data?.status !== 1) return null;
    return item;
}

/** 分享页用的取流接口（H5 签名）。list[0] 为 null 表示这首歌网页端不给听。 */
export async function audioIdInfo(hash, albumId = 0, audioId = 0) {
    const p = kgSign({ hash, album_id: Number(albumId) || 0, album_audio_id: Number(audioId) || 0, mid: '-', uid: 0, appid: 1058, token: '', version: 1000 }, null, { useH5: true });
    const res = await fetchRaw(`https://m3ws.kugou.com/v2/song/album_audio_id_info?${querystring(p)}`, { headers: KG_HEADERS, timeout: 12000 });
    const data = await res.json();
    const item = Array.isArray(data?.data?.list) ? data.data.list[0] : null;
    // 返回的 hash 和请求的不一致就当没拿到（分享页自己也是这么判的）
    if (!item || data?.status !== 1) return null;
    if (item.hash && String(item.hash).toUpperCase() !== String(hash).toUpperCase()) return null;
    return item;
}

function buildStream(item, { via, expectedDuration = 0 }) {
    if (!item || !item.url) return null;
    const duration = Number(item.timeLength || item.timelength || 0) || 0;
    const trial = Number(item.audition_status) === 1 || (expectedDuration > 0 && duration > 0 && duration < expectedDuration * 0.6);
    const backups = Array.isArray(item.backup_url) ? item.backup_url.filter(Boolean) : [];
    return {
        source: 'kugou',
        via,
        url: item.url,
        backups,
        bitrate: Number(item.bitRate || item.bitrate || 0),
        size: Number(item.fileSize || item.size || 0),
        duration,
        trial: Boolean(trial),
        directOk: true, // sharefs.kugou.com 允许跨域、不校验 Referer
    };
}

/**
 * 取酷狗播放地址。先走免签名的 get_by_hashs_album（免费歌），拿不到再走分享页的 album_audio_id_info。
 * @returns {object|null} 见 buildStream
 */
export async function getStream(cand, { expectedDuration = 0 } = {}) {
    const { hash, albumId, audioId } = cand.ids || {};
    if (!hash) return null;
    let first = null;
    try {
        first = await songInfo(hash, albumId);
    } catch {
        first = null;
    }
    const s1 = buildStream(first, { via: 'hash', expectedDuration: expectedDuration || cand.duration || 0 });
    if (s1 && !s1.trial) return s1;
    try {
        const second = await audioIdInfo(hash, albumId, audioId);
        const s2 = buildStream(second, { via: 'audio_id', expectedDuration: expectedDuration || cand.duration || 0 });
        if (s2 && (!s1 || s1.trial)) return s2;
    } catch {
        /* ignore */
    }
    return s1;
}

// ---------------------------------------------------------------------------
// 歌单 / 专辑 / 单曲导入
// ---------------------------------------------------------------------------

function normalizeListTrack(t) {
    const split = splitArtistTitle(stripHtml(t.name || ''));
    const artists = Array.isArray(t.singerinfo) && t.singerinfo.length ? t.singerinfo.map((s) => stripHtml(s.name || '')).filter(Boolean) : [];
    const title = stripHtml(t.audio_name || t.songname || split.title || '');
    const album = stripHtml(t.albuminfo?.name || t.album_name || '');
    return {
        title,
        artist: artists.length ? artists.join('、') : split.artist,
        album,
        duration: Math.round((Number(t.timelen || t.timelength || 0) || 0) / 1000) || Number(t.duration) || 0,
        cover: t.cover || coverOf(t),
        platform: 'kugou',
        ids: { kugou: { hash: String(t.hash || '').toUpperCase(), albumId: Number(t.album_id) || 0, audioId: Number(t.mixsongid || t.add_mixsongid || t.audio_id) || 0 } },
    };
}

/** 取一页歌单曲目。globalCollectionId 形如 collection_3_1507877093_10_0（酷狗概念版的“我的收藏”）。 */
async function listTracks({ specialid, globalCollectionId, type = 0 }, page, pagesize) {
    const lp = { ...BASE_H5, type, module: 'playlist', page, pagesize };
    if (globalCollectionId) lp.global_collection_id = globalCollectionId;
    else lp.specialid = specialid;
    const data = await kgGet('https://pubsongscdn.kugou.com/v2/get_other_list_file', lp, { h5: true });
    if (data?.status !== 1 || !data?.data) return null;
    return { count: Number(data.data.count) || 0, tracks: (data.data.info || []).map(normalizeListTrack) };
}

/** 歌单信息。概念版收藏（global_specialid）能拿到完整信息；普通歌单 info_v2 常常报 1001，退回网页标题。 */
async function playlistInfo({ specialid, globalCollectionId }) {
    if (globalCollectionId) {
        try {
            // 分享链接里 specialid 是 -2147483648（哨兵值），原样传回去接口才认
            const params = { specialid: specialid || 0, global_specialid: globalCollectionId, sign: 'h5' };
            const data = await kgGet('https://mobiles.kugou.com/v5/special/info_v2', params, { h5: true });
            if (data?.status === 1 && data?.data) {
                const d = data.data;
                return { name: stripHtml(d.specialname || ''), owner: stripHtml(d.nickname || ''), cover: kugouCover(d.imgurl || ''), count: Number(d.songcount) || 0, type: Number(d.type) || 0, private: Number(d.is_pri) === 1 };
            }
        } catch {
            /* fall through */
        }
        return { name: '酷狗歌单', owner: '', cover: '', count: 0, type: 0, private: false };
    }
    // 普通歌单：网页标题
    try {
        const html = await fetchRaw(`https://www.kugou.com/yy/special/single/${specialid}.html`, { headers: { 'User-Agent': UA_PC, Referer: 'https://www.kugou.com/' }, timeout: 12000 }).then((r) => r.text());
        const title = (html.match(/<title>([^<]*)<\/title>/i)?.[1] || '').split(/[_|]/)[0].trim();
        const cover = html.match(/https?:\/\/imge\.kugou\.com\/[^"'\s\\]+?"/i)?.[0]?.replace(/"$/, '') || '';
        const owner = html.match(/data-original="[^"]*"[^>]*>\s*<\/a>\s*<[^>]*>([^<]{1,40})</i)?.[1]?.trim() || '';
        return { name: title || `酷狗歌单 ${specialid}`, owner, cover: cover.replace('{size}', '400'), count: 0, type: 0, private: false };
    } catch {
        return { name: `酷狗歌单 ${specialid}`, owner: '', cover: '', count: 0, type: 0, private: false };
    }
}

/**
 * 导入酷狗歌单 / 概念版收藏。
 * @returns {{name, owner, cover, count, tracks: object[]}}
 */
export async function importPlaylist({ specialid, globalCollectionId }, { maxTracks = 3000, pageSize = 100 } = {}) {
    const info = await playlistInfo({ specialid, globalCollectionId });
    const tracks = [];
    let count = 0;
    for (let page = 1; page <= 60; page++) {
        const size = Math.min(pageSize, 300);
        const chunk = await listTracks({ specialid, globalCollectionId, type: info.type || 0 }, page, size);
        if (!chunk) break;
        count = chunk.count || count;
        tracks.push(...chunk.tracks);
        if (chunk.tracks.length < size || tracks.length >= count || tracks.length >= maxTracks) break;
    }
    // 概念版收藏第一页拿不到时（type 不对），换 type 再试一次
    if (tracks.length === 0 && globalCollectionId && info.type !== 0) {
        const chunk = await listTracks({ specialid, globalCollectionId, type: 0 }, 1, pageSize);
        if (chunk) tracks.push(...chunk.tracks);
    }
    return { name: info.name, owner: info.owner, cover: info.cover, count: count || tracks.length, tracks };
}

/** 专辑信息（H5 签名）。 */
async function albumInfo(albumId) {
    const p = kgSign({ albumid: Number(albumId) || 0, version: 1000, plat: 5 }, null, { useH5: true });
    const data = await fetchRaw(`https://m3ws.kugou.com/api/v1/album/info?${querystring(p)}`, { headers: { 'User-Agent': UA_MB, Referer: 'https://m.kugou.com/' }, timeout: 12000 }).then((r) => r.json());
    if (data?.status !== 1 || !data?.data) return null;
    return data.data;
}

/** 专辑曲目（走 gateway，POST JSON）。 */
async function albumTracks(albumId, page, pagesize) {
    const body = { album_id: Number(albumId), page, pagesize, is_buy: 1 };
    const p = kgSign(body, body, { useH5: true }); // 实测：签名字符串末尾必须拼上 body 的 JSON
    const res = await fetchRaw(`https://gateway.kugou.com/kmr/v1/album_songlist?${querystring(p)}`, {
        method: 'POST',
        headers: { 'User-Agent': UA_MB, Referer: 'https://activity.kugou.com/', 'Content-Type': 'application/json;charset=utf8', 'KG-TID': '82', 'x-router': 'openapi.kugou.com' },
        body: JSON.stringify(body),
        timeout: 12000,
    });
    const data = await res.json();
    if (!data?.data || Number(data.error_code) !== 0) return null; // 成功时没有 status 字段，只有 error_code: 0
    return { count: Number(data.data.total) || 0, tracks: (data.data.songs || []).map(albumSongToTrack) };
}

function albumSongToTrack(s) {
    const audio = s.audio_info || {};
    return {
        title: stripHtml(s.base?.audio_name || ''),
        artist: stripHtml(s.base?.author_name || ''),
        album: '',
        duration: Math.round((Number(audio.duration) || 0) / 1000),
        cover: s.copyright?.union_cover || s.trans_param?.union_cover || '',
        platform: 'kugou',
        ids: { kugou: { hash: String(audio.hash || '').toUpperCase(), albumId: Number(s.base?.album_id) || 0, audioId: Number(s.base?.album_audio_id) || 0 } },
    };
}

/** 导入酷狗专辑。 */
export async function importAlbum(albumId, { maxTracks = 500 } = {}) {
    let info = null;
    try {
        info = await albumInfo(albumId);
    } catch {
        info = null;
    }
    const tracks = [];
    let count = 0;
    for (let page = 1; page <= 20; page++) {
        const chunk = await albumTracks(albumId, page, 100);
        if (!chunk) break;
        count = chunk.count || count;
        tracks.push(...chunk.tracks);
        if (chunk.tracks.length < 100 || tracks.length >= count || tracks.length >= maxTracks) break;
    }
    return {
        name: stripHtml(info?.albumname || '') || `酷狗专辑 ${albumId}`,
        owner: stripHtml(info?.singername || '') || tracks[0]?.artist || '',
        cover: kugouCover(info?.imgurl || '') || tracks[0]?.cover || '',
        count: count || tracks.length,
        tracks,
    };
}

/** 导入单曲（按 hash）。 */
export async function importSong(hash, albumId = 0) {
    const item = await songInfo(hash, albumId);
    if (!item) return null;
    const authors = Array.isArray(item.authors) && item.authors.length ? item.authors.map((a) => stripHtml(a.author_name || '')).filter(Boolean) : [];
    return {
        title: stripHtml(item.songName || ''),
        artist: authors.length ? authors.join('、') : stripHtml(item.author_name || ''),
        album: '',
        duration: Number(item.timeLength) || 0,
        cover: item.album_img || item.imgUrl || '',
        platform: 'kugou',
        ids: { kugou: { hash: String(item.hash || hash).toUpperCase(), albumId: Number(item.albumid || albumId) || 0, audioId: Number(item.album_audio_id || item.audio_id) || 0 } },
    };
}

// ---------------------------------------------------------------------------
// 歌词
// ---------------------------------------------------------------------------

/**
 * 酷狗歌词（LRC，无需签名）。这是全平台的「通用歌词源」：
 * 任何平台导入的歌都能按「歌名 + 歌手 + 时长」在这里找到歌词。
 * @returns {Promise<{lrc: string, tlyric: string, source: 'kugou'}|null>}
 */
export async function lyric({ title, artist, duration = 0, hash = '', audioId = 0 } = {}) {
    const keyword = [artist, title].filter(Boolean).join(' - ');
    if (!keyword) return null;
    const params = { ver: 1, man: 'yes', client: 'mobi', keyword, duration: Math.round(duration * 1000), hash: hash || '', album_audio_id: audioId || '' };
    const search = await getJson(`https://krcs.kugou.com/search?${querystring(params)}`, { headers: { 'User-Agent': UA_MB }, timeout: 10000 });
    const candidates = Array.isArray(search?.candidates) ? search.candidates : [];
    if (candidates.length === 0) return null;
    // 按 歌名 / 歌手 / 时长 挑最像的一份歌词，避免拿到同名不同歌的词
    let best = null;
    let bestScore = -Infinity;
    for (const cand of candidates) {
        const score = matchScore({ title, artist, duration }, { title: cand.song || '', artist: cand.singer || '', duration: Math.round((Number(cand.duration) || 0) / 1000) });
        if (score > bestScore) {
            best = cand;
            bestScore = score;
        }
    }
    if (!best?.id || !best?.accesskey) return null;
    const dl = await getJson(`https://krcs.kugou.com/download?${querystring({ ver: 1, client: 'pc', id: best.id, accesskey: best.accesskey, fmt: 'lrc', charset: 'utf8' })}`, { headers: { 'User-Agent': UA_MB }, timeout: 10000 });
    if (!dl?.content) return null;
    const lrc = Buffer.from(String(dl.content), 'base64').toString('utf8');
    if (!/\[\d{1,3}:\d{1,2}/.test(lrc)) return null;
    return { lrc, tlyric: '', source: 'kugou' };
}
