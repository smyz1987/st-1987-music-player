/**
 * 1987音乐播放器 —— 浏览器直连音源（不装服务端插件时的降级模式）。
 *
 * 能直接在浏览器里用的只有允许跨域的公共 Meting 接口（网易云的匿名代理）和 GD音乐台：
 *   - 搜索、取流、歌词、导网易云歌单 / 专辑 / 单曲都走公共音源池；
 *   - GD音乐台当备用（joox 曲库是它独有的），但它 5 分钟只允许 50 次请求，这里做了限流；
 *   - 酷狗 / 酷我 / QQ / B 站的接口要么没有跨域头、要么要签名，浏览器里用不了，
 *     所以这些平台的链接导入和全平台换源必须装服务端插件。
 *
 * 返回的数据结构和服务端插件保持一致，上层（播放核心 / 换源面板）不需要区分模式。
 */

import { fetchWithTimeout } from '../util.js';
import { pickBest, splitBrackets } from '../lib/match.js';
import { parseMusicLink } from '../lib/links.js';

/** 出厂预设的公共音源（和 server/1987-music/lib/platforms/public.mjs 保持一致）。 */
export const PUBLIC_DEFAULTS = [
    { id: 'qijieya', name: '祈杰 Meting', base: 'https://api.qijieya.cn/meting/', style: 'injahow', search: true },
    { id: 'liiiu', name: '清羽 Meting', base: 'https://met.liiiu.cn/meting/api', style: 'metowolf', search: true },
    { id: 'injahow', name: 'Meting (injahow)', base: 'https://api.injahow.cn/meting/', style: 'injahow', search: false },
    { id: 'i-meto', name: 'Meting (i-meto)', base: 'https://api.i-meto.com/meting/api', style: 'metowolf', search: true },
];

export const GD_BASE = 'https://music-api.gdstudio.xyz/api.php';
/** GD音乐台官方限额 5 分钟 50 次，这里留 6 次余量。 */
const GD_CAPACITY = 44;
const GD_WINDOW = 5 * 60 * 1000;

const KIND_NAME = { playlist: '歌单', album: '专辑', song: '单曲', artist: '歌手' };
/** iTunes 试听：港区 / 日区 / 美区的华语曲库最全，接口带跨域头。 */
const ITUNES_COUNTRIES = ['hk', 'jp', 'us'];

const fixCover = (u) => String(u || '').replace(/^http:\/\//i, 'https://').replace('{size}', '400');
const cut = (s, n) => {
    const a = Array.from(String(s ?? ''));
    return a.length > n ? a.slice(0, n).join('') + '…' : a.join('');
};

function build(src, params) {
    return src.base + (src.base.includes('?') ? '&' : '?') + new URLSearchParams(params).toString();
}

function validSource(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const base = String(raw.base || '').trim();
    if (!/^https?:\/\/[^\s]+$/i.test(base)) return null;
    return {
        id: 'c_' + Math.abs([...base].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) | 0, 7)).toString(36),
        name: String(raw.name || '自定义音源').slice(0, 30),
        base,
        style: raw.style === 'metowolf' ? 'metowolf' : 'injahow',
        search: true,
    };
}

export function createDirect(settings) {
    /** @type {Map<string, {url:string, lrc:string}>>} 搜索结果自带的取流 / 歌词地址（i-meto 这类要带签名，只在当次会话有效） */
    const linkCache = new Map();
    const gdStamps = [];
    /** 临时拉黑的音源：id -> 恢复时间。连续失败 / 超时的接口先跳过 5 分钟，免得每次搜索都卡一遍。 */
    const health = new Map();
    const BAD_TTL = 5 * 60 * 1000;

    const sources = () => [...PUBLIC_DEFAULTS, ...(settings.state.customSources || []).map(validSource).filter(Boolean)];
    const enabled = (id) => (settings.state.sources || []).includes(id);
    const isAbort = (e) => e?.name === 'AbortError' || e?.code === 'ABORT_ERR';
    const healthy = (src) => (health.get(src.id) || 0) <= Date.now();
    const markBad = (src) => health.set(src.id, Date.now() + BAD_TTL);

    function gdQuotaLeft() {
        const now = Date.now();
        while (gdStamps.length && now - gdStamps[0] > GD_WINDOW) gdStamps.shift();
        return Math.max(0, GD_CAPACITY - gdStamps.length);
    }

    async function gd(params, signal) {
        const left = gdQuotaLeft();
        if (left <= 0) {
            const err = new Error('GD音乐台接口达到频率限制（5 分钟 50 次），请稍后再试');
            err.code = 'RATE_LIMITED';
            throw err;
        }
        gdStamps.push(Date.now());
        const r = await fetchWithTimeout(`${GD_BASE}?${new URLSearchParams(params)}`, { cache: 'no-store', signal }, 15000);
        if (!r.ok) {
            const err = new Error(`GD音乐台返回 HTTP ${r.status}`);
            err.code = r.status === 503 ? 'RATE_LIMITED' : 'UPSTREAM';
            throw err;
        }
        return r.json();
    }

    // -------------------------------------------------------------------------
    // 公共音源
    // -------------------------------------------------------------------------

    async function fetchList(src, params, signal) {
        const r = await fetchWithTimeout(build(src, params), { cache: 'no-store', signal }, 12000);
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        let data = await r.json();
        if (!Array.isArray(data)) data = data?.data || data?.playlist || [];
        return Array.isArray(data) ? data : [];
    }

    const cacheKey = (c) => `${c.via}|${c.source}|${c.ids?.id ?? c.ids?.mid ?? ''}`;

    function candOf(src, it, server) {
        const rawId = String(it.id || it.song_id || it.songid || it.songmid || '').trim();
        const fromLink = String(it.url || '').match(/[?&]id=(\d+)/)?.[1];
        const artist = Array.isArray(it.artist) ? it.artist.join('、') : it.artist;
        const cand = {
            source: server === 'tencent' ? 'qq' : 'netease',
            via: src.id,
            title: String(it.title || it.name || '').trim(),
            artist: String(it.author || artist || '').trim(),
            album: String(it.album || '').trim(),
            duration: Number(it.duration) || 0,
            cover: fixCover(it.pic || it.cover || ''),
            ids: server === 'tencent' ? { mid: rawId } : { id: fromLink || rawId },
        };
        if (it.url || it.lrc) linkCache.set(cacheKey(cand), { url: String(it.url || ''), lrc: String(it.lrc || '') });
        return cand;
    }

    async function publicSearch(keyword, limit, signal) {
        for (const src of sources()) {
            if (!src.search || !healthy(src)) continue;
            try {
                const list = await fetchList(src, { server: 'netease', type: 'search', id: keyword }, signal);
                const out = list.slice(0, limit).map((it) => candOf(src, it, 'netease')).filter((c) => c.title);
                if (out.length) return out;
            } catch (err) {
                if (isAbort(err)) throw err;
                markBad(src);
                /* 换下一家 */
            }
        }
        return [];
    }

    /**
     * 取流：接口地址本身会 302 到 CDN，<audio> 可以直接播，所以「地址」就是接口地址。
     * 再用 Range 请求实测一下是不是音频、有没有被换成试听片段。
     */
    async function publicStream(src, cand, expectedDuration = 0, signal) {
        const link = linkCache.get(cacheKey(cand))?.url || '';
        if (src.id === 'i-meto' && !link) return null; // 这家必须带它自己签的签名
        const id = cand?.ids?.id;
        if (!id && !link) return null;
        const endpoint = link || build(src, { server: 'netease', type: 'url', id });
        const stream = {
            source: 'netease',
            via: src.id,
            url: endpoint,
            backups: [],
            bitrate: 0,
            size: 0,
            duration: cand?.duration || expectedDuration || 0,
            trial: false,
            verified: false,
            total: 0,
            directOk: true,
        };
        try {
            const r = await fetchWithTimeout(endpoint, { headers: { Range: 'bytes=0-1' }, cache: 'no-store', signal }, 15000);
            const type = r.headers.get('content-type') || '';
            const range = r.headers.get('content-range') || '';
            try {
                await r.body?.cancel();
            } catch {
                /* ignore */
            }
            if ((r.status === 200 || r.status === 206) && /audio|mpeg|octet-stream/i.test(type)) {
                stream.verified = true;
                stream.total = Number(range.split('/')[1] || r.headers.get('content-length') || 0) || 0;
                if (stream.duration > 0 && stream.total > 0) {
                    stream.bitrate = Math.round((stream.total * 8) / stream.duration);
                    // 128k 的完整版每秒 16KB；文件不到一半大小，多半只有试听片段
                    if (stream.total < stream.duration * 8000) stream.trial = true;
                }
                return stream;
            }
            return null;
        } catch (err) {
            if (isAbort(err)) throw err;
            // 跨域 / 网络问题测不了，但 <audio> 不受跨域限制，先当「没验证过」留着
            return stream;
        }
    }

    async function publicLyric(cand, signal) {
        for (const src of sources()) {
            if (!healthy(src)) continue;
            try {
                const link = linkCache.get(cacheKey({ ...cand, via: src.id }))?.lrc;
                if (src.id === 'i-meto' && !link) continue;
                const r = await fetchWithTimeout(link || build(src, { server: 'netease', type: 'lrc', id: cand?.ids?.id }), { cache: 'no-store', signal }, 10000);
                const text = await r.text();
                if (r.ok && /\[\d{1,3}:\d{1,2}/.test(text)) return { lrc: text, tlyric: '', source: src.id };
            } catch (err) {
                if (isAbort(err)) throw err;
                markBad(src);
                /* 换下一家 */
            }
        }
        return null;
    }

    // -------------------------------------------------------------------------
    // iTunes 试听（最后兜底，只有 30 秒）
    // -------------------------------------------------------------------------

    async function itunesSearch(keyword, limit, signal) {
        const jobs = ITUNES_COUNTRIES.map(async (country) => {
            try {
                const url = `https://itunes.apple.com/search?term=${encodeURIComponent(keyword)}&media=music&entity=song&limit=${Math.min(limit, 10)}&country=${country}`;
                const r = await fetchWithTimeout(url, { cache: 'no-store', signal }, 10000);
                if (!r.ok) return [];
                const data = await r.json();
                return Array.isArray(data?.results) ? data.results : [];
            } catch {
                return [];
            }
        });
        const lists = await Promise.all(jobs);
        const seen = new Set();
        const out = [];
        for (const it of lists.flat()) {
            if (!it?.previewUrl || !it?.trackId) continue;
            const title = String(it.trackName || '').trim();
            if (!title) continue;
            const key = `${title}|${it.artistName || ''}`.toLowerCase();
            if (seen.has(key)) continue;
            seen.add(key);
            out.push({
                source: 'itunes',
                via: 'itunes',
                title,
                artist: String(it.artistName || '').trim(),
                album: String(it.collectionName || '').trim(),
                duration: 0,
                cover: String(it.artworkUrl100 || '').replace('100x100', '400x400'),
                ids: { id: String(it.trackId), itunes: { id: String(it.trackId), preview: String(it.previewUrl) } },
                _preview: String(it.previewUrl),
            });
            if (out.length >= limit) break;
        }
        return out;
    }

    // -------------------------------------------------------------------------
    // GD音乐台
    // -------------------------------------------------------------------------

    const gdCand = (it, source) => ({
        source,
        via: 'gdstudio',
        title: String(it.name || '').trim(),
        artist: Array.isArray(it.artist) ? it.artist.join('、') : String(it.artist || '').trim(),
        album: String(it.album || '').trim(),
        duration: 0,
        cover: '',
        ids: { id: String(it.id || ''), lyricId: String(it.lyric_id || it.id || '') },
    });

    async function gdSearch(keyword, source, limit, signal) {
        const data = await gd({ types: 'search', source, name: keyword, count: limit, pages: 1 }, signal);
        return Array.isArray(data) ? data.map((it) => gdCand(it, source)).filter((c) => c.title && c.ids.id) : [];
    }

    async function gdStream(cand, signal) {
        const source = cand?.source === 'joox' ? 'joox' : 'netease';
        const data = await gd({ types: 'url', source, id: cand?.ids?.id, br: 320 }, signal);
        if (!data?.url) return null;
        return { source, via: 'gdstudio', url: data.url, backups: [], bitrate: Number(data.br) || 0, size: Number(data.size) || 0, duration: 0, trial: false, verified: false, total: 0, directOk: true };
    }

    // -------------------------------------------------------------------------
    // 对外接口（结构和服务端插件一致）
    // -------------------------------------------------------------------------

    const brief = (cand, score = 0) => ({ source: cand.source, via: cand.via || '', title: cand.title, artist: cand.artist, album: cand.album, duration: cand.duration || 0, cover: cand.cover || '', score, ids: cand.ids || {} });
    const searchKeyword = (track) => `${splitBrackets(track?.title || '').core || track?.title || ''} ${track?.artist || ''}`.trim();

    /** 可换的候选（换源面板 / 搜索添加共用）。 */
    async function searchAll(keyword, { limit = 10, reference = null, signal } = {}) {
        const groups = {};
        const order = [];
        let netease = await publicSearch(keyword, limit, signal);
        if (!netease.length && enabled('gdstudio')) {
            try {
                netease = await gdSearch(keyword, 'netease', limit, signal);
            } catch (err) {
                if (isAbort(err)) throw err;
                /* ignore */
            }
        }
        if (netease.length) {
            groups.netease = netease.map((c) => brief(c, reference ? pickBest(reference, [c], { min: 0 }).bestScore : 0));
            order.push('netease');
        }
        if (enabled('gdstudio') && gdQuotaLeft() > 4) {
            try {
                const joox = await gdSearch(keyword, 'joox', limit, signal);
                if (joox.length) {
                    groups.joox = joox.map((c) => brief(c, reference ? pickBest(reference, [c], { min: 0 }).bestScore : 0));
                    order.push('joox');
                }
            } catch (err) {
                if (isAbort(err)) throw err;
                /* ignore */
            }
        }
        if (enabled('itunes')) {
            try {
                const itunes = await itunesSearch(keyword, limit, signal);
                if (itunes.length) {
                    groups.itunes = itunes.map((c) => brief(c, reference ? pickBest(reference, [c], { min: 0 }).bestScore : 0));
                    order.push('itunes');
                }
            } catch (err) {
                if (isAbort(err)) throw err;
                /* ignore */
            }
        }
        return { ok: true, keyword, groups, order };
    }

    async function listMatches(track, opts = {}) {
        const keyword = searchKeyword(track);
        const { groups, order } = await searchAll(keyword, { limit: 12, reference: track, signal: opts.signal });
        return { ok: true, keyword, matches: groups, order };
    }

    async function importLink(url, opts = {}) {
        const signal = opts.signal;
        const p = parseMusicLink(url);
        if (!p.ok) return { ok: false, message: p.message };
        if (p.platform !== 'netease') {
            return {
                ok: false,
                code: 'NEED_PLUGIN',
                platform: p.platform,
                message: '不装服务端插件时只能解析网易云链接。要导入酷狗 / 酷狗概念版 / QQ 音乐 / B 站的链接，请按 README 把 server/1987-music 文件夹放进酒馆的 plugins 目录。',
            };
        }
        if (!KIND_NAME[p.kind]) return { ok: false, message: '这种网易云链接暂不支持（支持歌单 / 专辑 / 单曲）' };
        let lastError = '';
        for (const src of sources()) {
            if (!healthy(src)) continue;
            try {
                const list = await fetchList(src, { server: 'netease', type: p.kind, id: p.id }, signal);
                if (!list.length) continue;
                const tracks = list.map((it) => candOf(src, it, 'netease')).map((c) => ({ title: c.title, artist: c.artist, album: c.album, duration: c.duration, cover: c.cover, platform: 'netease', ids: c.ids }));
                return { ok: true, platform: 'netease', kind: p.kind, name: `网易云${KIND_NAME[p.kind]}`, owner: '', cover: tracks[0]?.cover || '', count: tracks.length, tracks, url };
            } catch (err) {
                if (isAbort(err)) throw err;
                markBad(src);
                lastError = err.message;
            }
        }
        return { ok: false, message: `公共音源都没取到这个${KIND_NAME[p.kind]}（可能需要登录，或者链接里的 id 不对）${lastError ? `：${lastError}` : ''}` };
    }

    async function resolve(track, opts = {}) {
        const signal = opts.signal;
        const started = Date.now();
        const streams = [];
        const matches = {};
        const notes = [];
        const usePublic = enabled('public') || enabled('netease');

        const push = (s) => {
            if (s && s.url && !streams.some((x) => x.url === s.url)) streams.push(s);
        };

        // 1. 直链
        if (track.url) push({ source: 'direct', via: 'direct', url: track.url, backups: [], bitrate: 0, size: 0, duration: track.duration || 0, trial: false, verified: false, total: 0, directOk: true });
        // 从搜索结果里直接选中的 iTunes 试听
        const itPreview = track.ids?.itunes?.preview;
        if (itPreview) push({ source: 'itunes', via: 'itunes', url: itPreview, backups: [], bitrate: 0, size: 0, duration: 0, trial: true, verified: false, total: 0, directOk: true });

        // 2. 网易云 id 直取（每家公共音源各试一次，拿到两条就够）
        const neId = track.ids?.netease?.id;
        if (neId && usePublic) {
            let n = 0;
            for (const src of sources()) {
                if (!healthy(src)) continue;
                const s = await publicStream(src, { source: 'netease', via: src.id, ids: { id: String(neId) }, duration: track.duration }, track.duration, signal);
                if (s?.verified) push(s);
                if (s?.verified && !s.trial && ++n >= 2) break;
            }
        }

        // 3. 按歌名歌手搜，挑最像的
        if (!streams.some((s) => s.verified && !s.trial)) {
            const keyword = searchKeyword(track);
            const list = await publicSearch(keyword, 10, signal);
            if (list.length) {
                const { all } = pickBest(track, list, { min: 0 });
                matches.netease = all.slice(0, 12).map((x) => brief(x.cand, x.score));
                for (const { cand } of all) {
                    if (streams.length >= 3) break;
                    if (String(cand.ids.id) === String(neId) && streams.some((s) => s.verified)) continue;
                    const s = await publicStream(sources().find((x) => x.id === cand.via) || sources()[0], cand, track.duration, signal);
                    if (s) push(s);
                }
            } else notes.push('公共音源没搜到这首歌');
        }

        // 4. GD音乐台兜底（joox 曲库是它独有的）
        if (enabled('gdstudio') && !streams.some((s) => s.verified && !s.trial)) {
            for (const source of ['netease', 'joox']) {
                try {
                    const list = await gdSearch(searchKeyword(track), source, 10, signal);
                    if (!list.length) continue;
                    const { best, all } = pickBest(track, list, { min: 60 });
                    matches[source] = all.slice(0, 12).map((x) => brief(x.cand, x.score));
                    if (!best) continue;
                    const s = await gdStream(best, signal);
                    if (s) {
                        push(s);
                        if (!s.trial) break;
                    }
                } catch (err) {
                    if (isAbort(err)) throw err;
                    notes.push(`GD音乐台：${cut(err.message, 60)}`);
                    break;
                }
            }
        }

        // 5. iTunes 30 秒试听：主流平台都拿不到时，至少让人听到一段
        if (enabled('itunes') && !streams.some((s) => s.verified && !s.trial)) {
            try {
                const list = await itunesSearch(searchKeyword(track), 10, signal);
                if (list.length) {
                    const { best, all } = pickBest(track, list, { min: 65 });
                    matches.itunes = all.slice(0, 12).map((x) => brief(x.cand, x.score));
                    if (best) {
                        push({ source: 'itunes', via: 'itunes', url: best._preview, backups: [], bitrate: 0, size: 0, duration: 0, trial: true, verified: false, total: 0, directOk: true });
                    }
                }
            } catch (err) {
                if (isAbort(err)) throw err;
                notes.push(`iTunes：${cut(err.message, 60)}`);
            }
        }

        const rank = (s) => (s.verified && !s.trial ? 0 : !s.trial ? 1 : 2);
        streams.sort((a, b) => rank(a) - rank(b) || b.bitrate - a.bitrate);
        const trialOnly = streams.length > 0 && streams.every((s) => s.trial);
        return { ok: streams.length > 0, trialOnly, streams, matches, keyword: searchKeyword(track), notes, elapsedMs: Date.now() - started, mode: 'direct' };
    }

    async function lyric(track, opts = {}) {
        const signal = opts.signal;
        const cand = { source: 'netease', via: '', ids: track?.ids?.netease?.id ? { id: String(track.ids.netease.id) } : {} };
        if (cand.ids.id) {
            const l = await publicLyric(cand, signal);
            if (l) return l;
        }
        if (enabled('gdstudio') && gdQuotaLeft() > 2) {
            try {
                const list = await gdSearch(searchKeyword(track), 'netease', 5, signal);
                const { best } = pickBest(track, list, { min: 60 });
                if (best) {
                    const data = await gd({ types: 'lyric', source: 'netease', id: best.ids.lyricId || best.ids.id }, signal);
                    if (data?.lyric) return { lrc: data.lyric, tlyric: data.tlyric || '', source: 'gdstudio' };
                }
            } catch (err) {
                if (isAbort(err)) throw err;
                /* ignore */
            }
        }
        return null;
    }

    return {
        sources,
        searchAll,
        listMatches,
        importLink,
        resolve,
        lyric,
        gdQuotaLeft,
        /** 拉黑的音源也一起恢复，给「清空缓存 / 重新检测」用。 */
        clearCaches: () => {
            linkCache.clear();
            health.clear();
        },
    };
}
