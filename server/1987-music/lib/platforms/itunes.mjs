/**
 * iTunes Search 试听（Apple 公开接口，不需要 key）。
 *
 * 主流中文曲库在日区 / 港区 / 美区都能搜到，但只给 30 秒试听片段。
 * 所以它永远排在最后：别的音源都拿不到时才用它兜底，并在播放器里明确标成「试听版」。
 * 接口和试听地址都带跨域头，不装服务端插件也能用。
 */

import { getJson, UA_PC } from '../http.mjs';

const COUNTRIES = ['hk', 'jp', 'us'];
const entity = 'song';

function candOf(it) {
    if (!it?.previewUrl || !it?.trackId) return null;
    return {
        source: 'itunes',
        via: 'itunes',
        title: String(it.trackName || '').trim(),
        artist: String(it.artistName || '').trim(),
        album: String(it.collectionName || '').trim(),
        // 不填 30 秒，避免相似度打分被时长差距拖垮
        duration: 0,
        cover: String(it.artworkUrl100 || '').replace('100x100', '400x400'),
        ids: { id: String(it.trackId), itunes: { id: String(it.trackId), preview: String(it.previewUrl) } },
        fee: 0,
        _preview: String(it.previewUrl),
    };
}

/** 搜索；港区 / 日区 / 美区并行，按歌名+歌手去重。 */
export async function search(keyword, { limit = 10 } = {}) {
    const jobs = COUNTRIES.map(async (country) => {
        const url = `https://itunes.apple.com/search?term=${encodeURIComponent(keyword)}&media=music&entity=${entity}&limit=${Math.min(limit, 10)}&country=${country}`;
        try {
            const data = await getJson(url, { headers: { 'User-Agent': UA_PC }, timeout: 8000 });
            return data?.results || [];
        } catch {
            return [];
        }
    });
    const lists = await Promise.all(jobs);
    const seen = new Set();
    const out = [];
    for (const it of lists.flat()) {
        const c = candOf(it);
        if (!c) continue;
        const key = `${c.title}|${c.artist}`.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(c);
        if (out.length >= limit) break;
    }
    return out;
}

/** 取流：iTunes 的 previewUrl 本身就是音频直链。 */
export async function getStream(cand) {
    const url = cand?._preview || cand?.ids?.itunes?.preview || '';
    if (!url) return null;
    return {
        source: 'itunes',
        via: 'itunes',
        url,
        backups: [],
        bitrate: 0,
        size: 0,
        duration: 0,
        trial: true,
        directOk: true,
    };
}

/** 没有歌词。 */
export function lyric() {
    return null;
}
