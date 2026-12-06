/**
 * 多源换源解析器 —— 整个插件的心脏。
 *
 * 给一首歌（歌名 / 歌手 / 时长 / 各平台 id），按音源池的顺序去找「真的能播」的地址：
 *   1. 歌曲自带平台 id（酷狗 hash / 网易云 id / 酷我 rid / B 站 BV）-> 直接取流；
 *   2. 拿不到、或只拿到试听 -> 用「歌名 + 歌手」去其它平台搜索，按相似度挑最像的那首再取流；
 *   3. 每一条地址都发一个 Range 请求实测：状态码不是 200/206、类型不是音频、
 *      或者文件长度明显短于歌曲时长（试听片段），都不算数。
 * 最后把验证过的地址按「完整版 > 试听、码率高 > 低」排好序交给前端，前端一条播不了自动换下一条。
 *
 * 音源 id：
 *   kugou     酷狗直连（含部分 VIP 歌的完整版）
 *   kuwo      酷我直连（免费歌完整版）
 *   netease   网易云直连（免费歌 320k）
 *   public    公共 Meting 音源池（网易云的备用线路 + 导入 / 歌词）
 *   bilibili  B 站视频音频（翻唱 / 小众曲库）
 *   gdstudio  GD音乐台（joox / B 站，有频率限制，兜底）
 *   audius    Audius 免费曲库（独立音乐 / 用户上传，完整版）
 *   itunes    iTunes 试听片段（主流曲库全，但只有 30 秒，最后兜底）
 */

import { probeAudio, HttpError } from './http.mjs';
import { matchScore, pickBest, settleAll, splitBrackets, normalizeText } from './util.mjs';
import * as kugou from './platforms/kugou.mjs';
import * as netease from './platforms/netease.mjs';
import * as kuwo from './platforms/kuwo.mjs';
import * as qq from './platforms/qq.mjs';
import * as publicSources from './platforms/public.mjs';
import * as gd from './platforms/gdstudio.mjs';
import * as bili from './platforms/bilibili.mjs';
import * as audius from './platforms/audius.mjs';
import * as itunes from './platforms/itunes.mjs';

export const ALL_SOURCES = ['kugou', 'kuwo', 'netease', 'public', 'bilibili', 'gdstudio', 'audius', 'itunes'];
export const DEFAULT_SOURCES = [...ALL_SOURCES];
/** 能参与「搜索换源」的平台（public 是网易云的备用线路，不是独立曲库）。 */
const SEARCHABLE = ['kugou', 'kuwo', 'netease', 'bilibili'];
/** 兜底源：Audius 接口慢、iTunes 只有试听，只在前面的平台都失败后才搜，避免拖慢正常解析。 */
const FALLBACK = ['audius', 'itunes'];

const CACHE_TTL = 8 * 60 * 1000;
const CACHE_MAX = 600;
const cache = new Map();

function cacheGet(key) {
    const hit = cache.get(key);
    if (!hit) return undefined;
    if (Date.now() - hit.at > CACHE_TTL) {
        cache.delete(key);
        return undefined;
    }
    cache.delete(key);
    cache.set(key, hit); // 挪到末尾，简单的 LRU
    return hit.value;
}
function cacheSet(key, value) {
    if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
    cache.set(key, { at: Date.now(), value });
}
export function clearCache() {
    cache.clear();
}
export function cacheSize() {
    return cache.size;
}

export function searchKeyword(track) {
    const core = splitBrackets(track?.title || '').core || track?.title || '';
    return `${core} ${track?.artist || ''}`.trim();
}

function trackKey(track, sources, deep) {
    return [normalizeText(track.title), normalizeText(track.artist || ''), track.duration || 0, JSON.stringify(track.ids || {}), JSON.stringify(track.exclude || []), sources.join(','), deep ? 1 : 0].join('|');
}

/** 实测一条地址能不能播，顺手把试听片段识别出来。 */
async function verify(stream) {
    if (!stream || !stream.url) return null;
    const candidates = [stream.url, ...(stream.backups || [])];
    for (const url of candidates) {
        const p = await probeAudio(url, { headers: stream.proxyHeaders || {} });
        if (!p.ok) continue;
        // 公共音源拿到的直链不知道码率，用「文件大小 / 歌曲时长」估一个，用来排序和识别试听片段
        if (!stream.bitrate && stream.duration > 0 && p.total > 0) stream.bitrate = Math.round((p.total * 8) / stream.duration);
        const est = stream.bitrate > 0 ? (p.total * 8) / stream.bitrate : 0;
        if (stream.duration > 0 && est > 0 && est < stream.duration * 0.6) stream.trial = true;
        stream.url = url;
        stream.verified = true;
        stream.total = p.total;
        stream.cors = p.cors;
        return stream;
    }
    stream.verified = false;
    stream.reason = 'probe failed';
    return stream;
}

// ---------------------------------------------------------------------------
// 搜索
// ---------------------------------------------------------------------------

/** 公共音源池搜索：按顺序试，谁先给结果用谁。 */
async function publicSearch(keyword, limit) {
    for (const source of publicSources.PUBLIC_SOURCES) {
        try {
            const list = await publicSources.search(source, keyword, { limit });
            if (list.length > 0) return list;
        } catch {
            /* try next */
        }
    }
    return [];
}

/** 网易云搜索：直连失败或空结果时，走公共音源池。 */
async function searchNetease(keyword, limit, usePublic) {
    try {
        const list = await netease.search(keyword, { limit });
        if (list.length > 0) return list;
    } catch {
        /* fall through */
    }
    return usePublic ? publicSearch(keyword, limit) : [];
}

async function search(source, keyword, limit, usePublic) {
    switch (source) {
        case 'kugou':
            return kugou.search(keyword, { limit });
        case 'kuwo':
            return kuwo.search(keyword, { limit });
        case 'netease':
            return searchNetease(keyword, limit, usePublic);
        case 'public':
            return publicSearch(keyword, limit);
        case 'bilibili':
            return bili.search(keyword, { limit });
        case 'audius':
            return audius.search(keyword, { limit });
        case 'itunes':
            return itunes.search(keyword, { limit });
        default:
            return [];
    }
}

// ---------------------------------------------------------------------------
// 取流
// ---------------------------------------------------------------------------

/** 通过某一家公共 Meting 音源，把网易云的歌解析成真实音频地址。 */
async function streamViaPublic(cand, { server = 'netease' } = {}) {
    const preferred = publicSources.PUBLIC_SOURCES.find((s) => s.id === cand.via);
    const order = preferred ? [preferred, ...publicSources.PUBLIC_SOURCES.filter((s) => s !== preferred)] : publicSources.PUBLIC_SOURCES;
    for (const source of order) {
        try {
            const link = cand.via === source.id ? cand._links?.url || '' : '';
            const r = await publicSources.resolveUrl(source, { server, id: cand.ids?.id || cand.ids?.mid, link });
            if (r?.url) {
                return {
                    source: server === 'tencent' ? 'qq' : 'netease',
                    via: source.id,
                    url: r.url,
                    endpoint: r.endpoint,
                    backups: [],
                    bitrate: 0,
                    size: 0,
                    duration: Number(cand.duration) || 0,
                    trial: false,
                    directOk: true,
                };
            }
        } catch {
            /* try next */
        }
    }
    return null;
}

async function attempt(source, cand, expectedDuration, usePublic) {
    switch (source) {
        case 'kugou':
            return kugou.getStream(cand, { expectedDuration });
        case 'kuwo':
            return kuwo.getStream(cand);
        case 'bilibili':
            return bili.getStream(cand);
        case 'gdstudio':
            return gd.getStream(cand);
        case 'audius':
            return audius.getStream(cand);
        case 'itunes':
            return itunes.getStream(cand);
        case 'netease': {
            let direct = null;
            try {
                direct = await netease.getStream(cand);
            } catch {
                direct = null;
            }
            if (direct && !direct.trial) return direct;
            if (usePublic) {
                const alt = await streamViaPublic({ ...cand, source: 'netease' });
                if (alt) return alt;
            }
            return direct;
        }
        case 'public':
            return streamViaPublic(cand);
        default:
            return null;
    }
}

function brief(cand, score) {
    return {
        source: cand.source,
        via: cand.via || '',
        title: cand.title,
        artist: cand.artist,
        album: cand.album,
        duration: cand.duration || 0,
        cover: cand.cover || '',
        score,
        ids: cand.ids || {},
    };
}

/** 把曲目自带的平台 id 变成候选，顺序跟随音源优先级。 */
function idCandidates(track, sources) {
    const out = [];
    const ids = track.ids || {};
    const mk = (source, id) => ({ source, cand: { source, title: track.title, artist: track.artist, duration: track.duration, ids: id } });
    if (ids.kugou?.hash) out.push(mk('kugou', ids.kugou));
    if (ids.bilibili?.bvid) out.push(mk('bilibili', ids.bilibili));
    if (ids.kuwo?.rid) out.push(mk('kuwo', ids.kuwo));
    if (ids.netease?.id) out.push(mk('netease', ids.netease));
    if (ids.audius?.id) out.push(mk('audius', ids.audius));
    if (ids.itunes?.preview) out.push(mk('itunes', ids.itunes));
    out.sort((a, b) => sources.indexOf(a.source) - sources.indexOf(b.source));
    return out;
}

/** 解析结果里的候选 带 _links，返回给前端前去掉。 */
function pruneMatch(m) {
    const { _links, ...rest } = m;
    return rest;
}

/**
 * 解析一首歌的可播放地址。
 * @param {object} track {title, artist, album?, duration?, ids?, url?}
 * @param {{sources?: string[], deep?: boolean, noCache?: boolean}} [opts] sources: 启用的音源（顺序即优先级）；deep: 是否跨平台搜索
 */
export async function resolveTrack(track, opts = {}) {
    const sources = (opts.sources?.length ? opts.sources : DEFAULT_SOURCES).filter((s) => ALL_SOURCES.includes(s));
    const deep = opts.deep !== false;
    const usePublic = sources.includes('public');
    const key = trackKey(track, sources, deep);
    if (!opts.noCache) {
        const hit = cacheGet(key);
        if (hit) return { ...hit, cached: true };
    }

    const started = Date.now();
    const streams = [];
    const notes = [];
    const matches = {};
    const enabled = (s) => sources.includes(s);
    const expectedDuration = Number(track.duration) || 0;
    const keyword = searchKeyword(track);

    const add = async (raw, label) => {
        if (!raw || !raw.url) return null;
        if (streams.some((s) => s.url === raw.url)) return null;
        const s = await verify(raw);
        if (s) {
            streams.push(s);
            if (!s.verified) notes.push(`${label || s.source}: 地址实测不通`);
        }
        return s;
    };
    const good = () => streams.filter((s) => s.verified && !s.trial);
    const hasFull = () => good().length > 0;

    // 1. 用户直接给的音频直链
    if (track.url) {
        await add({ source: 'direct', via: 'direct', url: track.url, backups: [], bitrate: 0, size: 0, duration: expectedDuration, trial: false, directOk: true }, 'direct');
    }

    // 2. 自带平台 id 的直取
    if (!hasFull()) {
        for (const { source, cand } of idCandidates(track, sources)) {
            try {
                const s = await add(await attempt(source, cand, expectedDuration, usePublic), source);
                if (s?.verified && !s.trial) break;
            } catch (err) {
                notes.push(`${source}: ${err.message}`);
            }
        }
    }

    // 3. 跨平台搜索换源
    if (deep && !hasFull()) {
        const platforms = sources.filter((s) => SEARCHABLE.includes(s));
        const results = await settleAll(platforms, async (p) => {
            try {
                return { p, list: await search(p, keyword, 12, usePublic) };
            } catch (err) {
                notes.push(`${p} 搜索失败: ${err.message}`);
                return { p, list: [] };
            }
        });
        const targets = [];
        for (const item of results) {
            if (!item?.list?.length) continue;
            const { best, bestScore, all } = pickBest(track, item.list, { min: 70 });
            matches[item.p] = all.slice(0, 8).map((x) => pruneMatch(brief(x.cand, x.score)));
            if (best) targets.push({ p: item.p, cand: best, score: bestScore });
        }
        targets.sort((a, b) => sources.indexOf(a.p) - sources.indexOf(b.p) || b.score - a.score);
        for (const t of targets) {
            if (hasFull() && good().length >= 2) break;
            try {
                await add(await attempt(t.p, t.cand, expectedDuration, usePublic), t.p);
            } catch (err) {
                notes.push(`${t.p}: ${err.message}`);
            }
        }
    }

    // 4. GD音乐台兜底（joox / B 站有独家曲库；有频率限制，所以放最后）
    if (enabled('gdstudio') && !hasFull() && deep) {
        for (const src of ['joox', 'bilibili']) {
            try {
                const list = await gd.search(keyword, src, { limit: 10 });
                const { best } = pickBest(track, list, { min: 55 });
                if (!best) continue;
                const s = await add(await gd.getStream(best), `gdstudio/${src}`);
                if (s?.verified && !s.trial) break;
            } catch (err) {
                const limited = err instanceof HttpError && err.code === 'RATE_LIMITED';
                notes.push(`gdstudio/${src}: ${limited ? '接口限额，稍后再试' : err.message}`);
                if (limited) break;
            }
        }
    }

    // 5. 兜底源：Audius 免费完整版（独立音乐 / 用户上传）
    if (enabled('audius') && deep && !hasFull()) {
        try {
            const list = await audius.search(keyword, { limit: 10 });
            const { best, all } = pickBest(track, list, { min: 70 });
            if (all.length) matches.audius = all.slice(0, 8).map((x) => pruneMatch(brief(x.cand, x.score)));
            if (best) await add(await audius.getStream(best), 'audius');
        } catch (err) {
            notes.push(`audius: ${err.message}`);
        }
    }

    // 6. 最后才是 iTunes 30 秒试听
    if (enabled('itunes') && deep && !hasFull()) {
        try {
            const list = await itunes.search(keyword, { limit: 10 });
            const { best, all } = pickBest(track, list, { min: 70 });
            if (all.length) matches.itunes = all.slice(0, 8).map((x) => pruneMatch(brief(x.cand, x.score)));
            if (best) await add(await itunes.getStream(best), 'itunes');
        } catch (err) {
            notes.push(`itunes: ${err.message}`);
        }
    }

    // 排序：验证过且完整 > 验证过的试听 > 没验证过；同档按码率
    streams.sort((a, b) => {
        const rank = (s) => (s.verified ? (s.trial ? 1 : 0) : 2);
        return rank(a) - rank(b) || (b.bitrate || 0) - (a.bitrate || 0);
    });

    const result = {
        // 有验证过的完整版最好；只有试听片段也算能播（前端「只有试听版时跳过」的开关再决定要不要放）
        ok: streams.some((s) => s.verified),
        trialOnly: good().length === 0 && streams.some((s) => s.verified && s.trial),
        streams,
        matches,
        keyword,
        notes,
        elapsedMs: Date.now() - started,
        at: Date.now(),
    };
    cacheSet(key, result);
    return result;
}

/** 给「换源」面板用：只搜不取流，返回各平台的候选。 */
export async function listMatches(track, { sources = DEFAULT_SOURCES, limit = 12 } = {}) {
    const usePublic = sources.includes('public');
    const keyword = searchKeyword(track);
    const platforms = sources.filter((s) => [...SEARCHABLE, ...FALLBACK].includes(s));
    const results = await settleAll(platforms, async (p) => {
        try {
            return { p, list: await search(p, keyword, limit, usePublic) };
        } catch {
            return { p, list: [] };
        }
    });
    const out = {};
    for (const item of results) {
        if (!item?.list?.length) continue;
        const { all } = pickBest(track, item.list, { min: 0 });
        out[item.p] = all.slice(0, limit).map((x) => pruneMatch(brief(x.cand, x.score)));
    }
    return { keyword, matches: out };
}

/** 跨平台搜索（给“搜索添加”用）。返回按平台分组的结果。 */
export async function searchAll(keyword, { sources = DEFAULT_SOURCES, limit = 10, reference } = {}) {
    const usePublic = sources.includes('public');
    const platforms = sources.filter((s) => [...SEARCHABLE, ...FALLBACK, 'qq'].includes(s));
    const results = await settleAll(platforms, async (p) => {
        try {
            return { p, list: p === 'qq' ? await qq.search(keyword, { limit }) : await search(p, keyword, limit, usePublic) };
        } catch {
            return { p, list: [] };
        }
    });
    const groups = {};
    const order = [];
    for (const item of results) {
        if (!item?.list?.length) continue;
        if (!groups[item.p]) {
            groups[item.p] = [];
            order.push(item.p);
        }
        groups[item.p].push(...item.list.map((c) => pruneMatch(brief(c, reference ? matchScore(reference, c) : 0))));
    }
    return { keyword, groups, order };
}
