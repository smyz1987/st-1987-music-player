/**
 * 1987音乐播放器 —— 歌词。
 * 负责取词、解析（原文 + 翻译）、缓存，以及「当前时间对应哪一行」的同步；
 * 面板和悬浮歌词的具体画法在 ui/lyricsView.js 里。
 */

import { Emitter, parseLrc, mergeTranslation, findLyricIndex } from './util.js';

const INSTRUMENTAL_RE = /纯音乐|純音樂|instrumental|请欣赏|請欣賞/i;

export function createLyrics({ engine, player }) {
    const bus = new Emitter();
    /** trackId -> {lines, source} | null（没找到） */
    const cache = new Map();
    const state = {
        lines: [],
        index: -1,
        trackId: '',
        source: '',
        loading: false,
        found: false,
        instrumental: false,
        searched: false, // 有没有真的去找过（没开歌词面板时不浪费请求）
    };
    let token = 0;

    function snapshot() {
        return { ...state };
    }

    function reset() {
        token++;
        Object.assign(state, { lines: [], index: -1, trackId: '', source: '', loading: false, found: false, instrumental: false, searched: false });
    }

    function apply(track, data) {
        Object.assign(state, {
            trackId: track.id,
            lines: data?.lines || [],
            source: data?.source || '',
            loading: false,
            found: Boolean(data?.lines?.length),
            instrumental: Boolean(data?.lines?.length) && data.lines.every((l) => INSTRUMENTAL_RE.test(l.text)),
            searched: true,
            index: -1,
        });
        bus.emit('load', snapshot());
    }

    /** 取歌词。没传 force 时命中缓存就直接用。 */
    async function load(track, { force = false } = {}) {
        if (!track?.title) return;
        if (!force && cache.has(track.id)) {
            apply(track, cache.get(track.id));
            return;
        }
        const t = ++token;
        Object.assign(state, { trackId: track.id, lines: [], index: -1, source: '', loading: true, found: false, instrumental: false, searched: true });
        bus.emit('load', snapshot());
        let result = null;
        try {
            result = await engine.lyric(track);
        } catch (err) {
            console.warn('[1987music] 取歌词失败', err);
        }
        if (t !== token) return; // 已经换歌了
        const data = result?.lrc ? { lines: mergeTranslation(parseLrc(result.lrc), result.tlyric), source: result.source || '' } : null;
        cache.set(track.id, data);
        if (cache.size > 200) cache.delete(cache.keys().next().value);
        if (player.track?.id !== track.id) return;
        apply(track, data);
    }

    /** 同步：返回当前时间对应的行下标（和上次不一样时才返回，否则返回 -2 表示没变化）。 */
    function sync(time) {
        if (!state.lines.length) return -2;
        const idx = findLyricIndex(state.lines, time);
        if (idx === state.index) return -2;
        state.index = idx;
        return idx;
    }

    return {
        bus,
        state,
        snapshot,
        load,
        sync,
        reset,
        invalidate: (trackId) => cache.delete(trackId),
        clearCache: () => cache.clear(),
    };
}
