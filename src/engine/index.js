/**
 * 1987音乐播放器 —— 引擎入口。
 * 把「服务端插件模式」和「浏览器直连模式」统一成一套接口；装了插件就全平台可用，
 * 没装就自动降级成公共音源直连。调用方（播放核心 / 面板）不用关心当前是哪种模式。
 *
 * 所有方法都不会因为「业务上的失败」抛异常，而是返回 { ok:false, message }。
 */

import { SOURCE_INFO } from '../constants.js';
import { createBridge } from './bridge.js';
import { createDirect } from './direct.js';

export function createEngine(host, settings) {
    const bridge = createBridge(host);
    const direct = createDirect(settings);

    /** 启用中的音源（保持用户排的顺序）。 */
    function activeSources() {
        const known = new Set(SOURCE_INFO.map((s) => s.id));
        const list = (settings.state.sources || []).filter((id) => known.has(id));
        return list.length ? list : [...known];
    }

    /** 发给引擎的歌曲数据：只带解析要用的字段。 */
    function payload(track) {
        return {
            title: track.title || '',
            artist: track.artist || '',
            album: track.album || '',
            duration: Number(track.duration) || 0,
            ids: track.ids && typeof track.ids === 'object' ? track.ids : {},
            exclude: Array.isArray(track.exclude) ? track.exclude : [],
            url: track.url || '',
        };
    }

    /** 先确认插件在不在，再决定走哪条路。 */
    async function usePlugin() {
        return Boolean(await bridge.probe());
    }

    /** 统一的错误出口。 */
    const guard = (fn) => async (...args) => {
        try {
            return await fn(...args);
        } catch (err) {
            if (err?.name === 'AbortError' || err?.code === 'ABORT_ERR') return { ok: false, aborted: true, code: 'ABORTED', message: '已取消' };
            if (err?.code === 'NO_PLUGIN') bridge.invalidate();
            console.warn('[1987music]', err);
            return { ok: false, message: err?.message || '出错了', code: err?.code || '' };
        }
    };

    return {
        bridge,
        direct,

        /** 当前模式（探测完成后才有意义）。 */
        get mode() {
            return bridge.available ? 'plugin' : 'direct';
        },
        get info() {
            return bridge.info;
        },
        activeSources,

        /** 探测服务端插件。返回 true = 插件模式。 */
        async probe() {
            const st = await bridge.probe();
            return Boolean(st);
        },
        /** 重新探测（用户刚装完插件时用）。 */
        async reprobe() {
            bridge.invalidate();
            return this.probe();
        },

        /** 给设置面板看的概况。 */
        async status() {
            const ok = await usePlugin();
            const st = bridge.info;
            return {
                mode: ok ? 'plugin' : 'direct',
                pluginVersion: ok ? st.version : '',
                sources: ok && Array.isArray(st.sources) ? st.sources : SOURCE_INFO,
                gdQuota: ok ? Number(st.gdQuota) : direct.gdQuotaLeft(),
                customSources: direct.sources().filter((s) => s.id.startsWith('c_')).length,
            };
        },

        /** 清空引擎缓存（切换自定义音源后调用）。 */
        clearCaches: guard(async () => {
            direct.clearCaches();
            if (await usePlugin()) await bridge.clearCache();
            return { ok: true };
        }),

        /** 解析分享链接 -> 歌单 / 专辑 / 单曲。 */
        importLink: guard(async (url, opts = {}) => {
            let input = String(url ?? '').trim();
            if (!input) return { ok: false, message: '链接是空的' };
            // 从微信 / QQ 里复制出来的链接常常不带 http(s)://，补上
            if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(input) && /^[\w.-]+\.[a-z]{2,}(?:[/?#]|$)/i.test(input)) input = `https://${input}`;
            return (await usePlugin()) ? bridge.importLink(input, opts) : direct.importLink(input, opts);
        }),

        /** 跨平台搜索。 */
        search: guard(async (keyword, opts = {}) => {
            const kw = String(keyword ?? '').trim();
            if (!kw) return { ok: false, message: '关键词是空的' };
            const o = { limit: Math.min(Math.max(Number(opts.limit) || 10, 1), 30), reference: opts.reference ? payload(opts.reference) : null };
            if (await usePlugin()) {
                const r = await bridge.search(kw, { ...o, sources: activeSources(), signal: opts.signal });
                return { ...r, mode: 'plugin' };
            }
            return { ...(await direct.searchAll(kw, { ...o, signal: opts.signal })), mode: 'direct' };
        }),

        /** 多源换源，拿到实测能播的地址列表。 */
        resolve: guard(async (track, opts = {}) => {
            if (!track?.title && !track?.url) return { ok: false, message: '这首歌没有歌名', streams: [] };
            const o = { deep: opts.deep !== false, noCache: opts.noCache === true, signal: opts.signal };
            if (await usePlugin()) {
                const r = await bridge.resolve(payload(track), { ...o, sources: activeSources() });
                return { ...r, mode: 'plugin' };
            }
            return { ...(await direct.resolve(payload(track), o)), mode: 'direct' };
        }),

        /** 只搜索不取流（换源面板用）。 */
        matches: guard(async (track, opts = {}) => {
            if (!track?.title) return { ok: false, message: '这首歌没有歌名', matches: {}, order: [] };
            const o = { sources: activeSources(), signal: opts.signal };
            const r = (await usePlugin()) ? await bridge.matches(payload(track), o) : await direct.listMatches(payload(track), o);
            return { ...r, matches: r.matches || {}, order: r.order || Object.keys(r.matches || {}), mode: bridge.available ? 'plugin' : 'direct' };
        }),

        /** 歌词（含翻译）。没找到返回 null。 */
        async lyric(track, opts = {}) {
            if (!track?.title) return null;
            const r = await guard(async () => ((await usePlugin()) ? bridge.lyric(payload(track), opts) : direct.lyric(payload(track), opts)))();
            return r?.lrc ? { lrc: r.lrc, tlyric: r.tlyric || '', source: r.source || '' } : null;
        },
    };
}
