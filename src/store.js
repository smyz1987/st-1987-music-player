/**
 * 1987音乐播放器 —— 歌单存储。
 * 歌曲存在设置里（settings.state.tracks），这里负责增删改查、查重、导入导出。
 */

import { normalizeText, uid, Emitter } from './util.js';

/**
 * 把各处来的歌曲数据（服务端导入 / 搜索结果 / 手动输入 / 直链）统一成一个结构。
 *
 * Track:
 *   id        唯一 id
 *   title     歌名（不含 <排除词>）
 *   artist    歌手
 *   album     专辑
 *   duration  时长（秒）
 *   cover     封面
 *   platform  来源平台：kugou/kuwo/netease/qq/bilibili/direct/manual
 *   ids       平台 id：{ kugou:{hash,albumId,audioId}, netease:{id}, qq:{mid,id}, kuwo:{rid}, bilibili:{bvid,cid} }
 *   exclude   排除词（歌名<伴奏> 这种写法）
 *   url       音频直链（platform = direct 时才有）
 *   pinned    收藏
 *   status    上次解析结果：'' 未知 / ok 完整版 / trial 只有试听 / fail 找不到
 *   via       上次用的音源
 *   addedAt   加入时间
 */
export function normalizeTrack(input = {}) {
    const ids = input.ids && typeof input.ids === 'object' && !Array.isArray(input.ids) ? input.ids : {};
    let platform = input.platform || input.source || '';
    if (!platform) {
        if (ids.kugou?.hash) platform = 'kugou';
        else if (ids.netease?.id) platform = 'netease';
        else if (ids.qq?.mid || ids.qq?.id) platform = 'qq';
        else if (ids.bilibili?.bvid) platform = 'bilibili';
        else if (ids.kuwo?.rid) platform = 'kuwo';
        else if (ids.audius?.id) platform = 'audius';
        else if (ids.itunes?.id) platform = 'itunes';
        else if (input.url) platform = 'direct';
        else platform = 'manual';
    }
    return {
        id: input.id ? String(input.id) : uid('m'),
        title: String(input.title ?? '').trim(),
        artist: String(input.artist ?? '').trim(),
        album: input.album ? String(input.album).trim() : '',
        duration: Number(input.duration) || 0,
        cover: input.cover ? String(input.cover) : '',
        platform,
        ids,
        exclude: Array.isArray(input.exclude) ? input.exclude.filter(Boolean) : [],
        url: input.url ? String(input.url).trim() : '',
        pinned: Boolean(input.pinned),
        status: ['ok', 'trial', 'fail'].includes(input.status) ? input.status : '',
        via: input.via ? String(input.via) : '',
        addedAt: Number(input.addedAt) || Date.now(),
    };
}

/** 查重用的键：平台 id 一样，或者「歌名+歌手」归一化后一样。 */
function sameSong(a, b) {
    const ia = a.ids || {};
    const ib = b.ids || {};
    if (ia.kugou?.hash && ib.kugou?.hash && String(ia.kugou.hash).toUpperCase() === String(ib.kugou.hash).toUpperCase()) return true;
    if (ia.netease?.id && ib.netease?.id && String(ia.netease.id) === String(ib.netease.id)) return true;
    if (ia.qq?.mid && ib.qq?.mid && String(ia.qq.mid) === String(ib.qq.mid)) return true;
    if (ia.kuwo?.rid && ib.kuwo?.rid && String(ia.kuwo.rid) === String(ib.kuwo.rid)) return true;
    if (a.url && b.url && a.url === b.url) return true;
    const title = normalizeText(a.title);
    return Boolean(title) && title === normalizeText(b.title) && normalizeText(a.artist) === normalizeText(b.artist);
}

/** 一行文本 -> 歌曲：支持「歌名+歌手」「歌名 - 歌手」。 */
export function trackFromLine(line) {
    let s = String(line ?? '').trim();
    if (!s) return null;
    // 去掉行首的序号："1. 歌名" "3、歌名" "01 歌名"
    s = s.replace(/^\s*\d{1,3}\s*[.、．)）]\s*/, '');
    // 优先按「空格 + 连字符 + 空格」分，避免把 C++ / A-Lin 这类名字拆坏
    const m = s.match(/^(.+?)\s+[-－—–]\s+(.+)$/);
    if (m) {
        return normalizeTrack({ title: m[1].trim(), artist: m[2].trim(), exclude: [...excludesOf(m[1]), ...excludesOf(m[2])] });
    }
    if (s.includes('+')) return normalizeTrack(parsePlus(s));
    return normalizeTrack({ title: s, exclude: excludesOf(s) });
}

function excludesOf(str) {
    const out = [];
    String(str ?? '').replace(/<([^>]+)>/g, (_, inner) => {
        const t = inner.trim();
        if (t) out.push(t);
        return '';
    });
    return out;
}

/** 「歌名<排除词>+歌手」：第一个 + 之前是歌名。 */
function parsePlus(s) {
    const plus = s.indexOf('+');
    const left = s.slice(0, plus).trim();
    const right = s.slice(plus + 1).trim();
    return { title: left.replace(/<[^>]*>/g, '').trim(), artist: right.replace(/<[^>]*>/g, '').trim(), exclude: [...excludesOf(left), ...excludesOf(right)] };
}

/** 解析一段用户粘贴的文本，拆成歌曲数组（每行一首）。 */
export function parseBulkText(text) {
    return String(text ?? '')
        .split(/\r?\n/)
        .map(trackFromLine)
        .filter(Boolean);
}

/** 「歌名+歌手」文本（导出 / 复制用）。排除词还原成 <...> 写法。 */
export function trackToLine(t) {
    const ex = t.exclude?.length ? `<${[...new Set(t.exclude)].join(' ')}>` : '';
    return t.artist ? `${t.title}${ex}+${t.artist}` : `${t.title}${ex}`;
}

/** 播放历史最多保留多少条。 */
export const HISTORY_LIMIT = 50;

/**
 * 记录一次播放：最新的排最前，同一首去重（重播会移到最前并更新时间），最多 50 条。
 * 返回新数组，不修改传入的 history。
 */
export function pushHistory(history, track, at = Date.now()) {
    const list = Array.isArray(history) ? history : [];
    if (!track?.id) return list;
    const entry = {
        id: String(track.id),
        title: String(track.title || ''),
        artist: String(track.artist || ''),
        at: Number(at) || Date.now(),
    };
    return [entry, ...list.filter((h) => h && h.id !== entry.id)].slice(0, HISTORY_LIMIT);
}

export function createStore(settings) {
    const bus = new Emitter();
    const state = () => settings.state;
    const tracks = () => state().tracks;
    const save = () => settings.save();

    function get(id) {
        return tracks().find((t) => t.id === id) || null;
    }
    function indexOf(id) {
        return tracks().findIndex((t) => t.id === id);
    }
    function findDuplicate(track, exceptId = '') {
        return tracks().find((t) => t.id !== exceptId && sameSong(t, track)) || null;
    }

    /** 批量加入。返回 { added, dup }。 */
    function add(inputs, { dedupe = true } = {}) {
        const added = [];
        let dup = 0;
        const list = tracks();
        for (const raw of Array.isArray(inputs) ? inputs : [inputs]) {
            if (!raw) continue;
            const t = normalizeTrack(raw);
            if (!t.title && !t.url) continue;
            if (dedupe && findDuplicate(t)) {
                dup++;
                continue;
            }
            list.push(t);
            added.push(t);
        }
        if (added.length) {
            save();
            bus.emit('change', { added, removed: [] });
        }
        return { added, dup };
    }

    function remove(ids) {
        const list = tracks();
        const set = new Set(Array.isArray(ids) ? ids : [ids]);
        const removed = [];
        for (let i = list.length - 1; i >= 0; i--) {
            if (set.has(list[i].id)) removed.unshift(list.splice(i, 1)[0]);
        }
        if (removed.length) {
            save();
            bus.emit('change', { added: [], removed });
        }
        return removed;
    }

    function clear() {
        const removed = tracks().splice(0, tracks().length);
        if (removed.length) {
            save();
            bus.emit('change', { added: [], removed });
        }
        return removed;
    }

    function move(id, delta) {
        const list = tracks();
        const from = list.findIndex((t) => t.id === id);
        const to = Math.min(list.length - 1, Math.max(0, from + delta));
        if (from < 0 || from === to) return -1;
        const [item] = list.splice(from, 1);
        list.splice(to, 0, item);
        save();
        bus.emit('reorder', { id, from, to });
        return to;
    }

    function moveTo(id, toIndex) {
        const list = tracks();
        const from = list.findIndex((t) => t.id === id);
        if (from < 0) return -1;
        let to = Math.min(list.length - 1, Math.max(0, toIndex));
        if (from < to) to--;
        if (from === to) return to;
        const [item] = list.splice(from, 1);
        list.splice(to, 0, item);
        save();
        bus.emit('reorder', { id, from, to });
        return to;
    }

    function update(id, patch) {
        const t = get(id);
        if (!t) return null;
        Object.assign(t, patch);
        save();
        bus.emit('update', t);
        return t;
    }

    const togglePin = (id) => update(id, { pinned: !get(id)?.pinned });

    /** 播放顺序：返回给定下标的上一首 / 下一首下标（不越过两端时返回 -1）。 */
    function neighbor(index, dir) {
        const n = tracks().length;
        if (n === 0) return -1;
        if (state().mode === 'shuffle') {
            if (n === 1) return -1;
            let next = index;
            while (next === index) next = Math.floor(Math.random() * n);
            return next;
        }
        return index + dir >= 0 && index + dir < n ? index + dir : -1;
    }

    /** 导出成 JSON 文本。 */
    function toJSON() {
        return JSON.stringify({ app: '1987-music-player', version: 1, exportedAt: new Date().toISOString(), count: tracks().length, tracks: tracks() }, null, 1);
    }

    /**
     * 导入：支持本扩展导出的 JSON，也支持纯文本「每行一首」。
     * @returns {{added:number, dup:number, error?:string}}
     */
    function importText(text, { dedupe = true } = {}) {
        const s = String(text ?? '').trim();
        if (!s) return { added: 0, dup: 0, error: '内容是空的' };
        if (s.startsWith('{') || s.startsWith('[')) {
            try {
                let data = JSON.parse(s);
                if (!Array.isArray(data)) data = data.tracks || data.playlist || data;
                if (!Array.isArray(data)) return { added: 0, dup: 0, error: '没认出这个 JSON 的结构' };
                const { added, dup } = add(
                    data.filter((t) => t && typeof t === 'object' && (t.title || t.url)),
                    { dedupe },
                );
                return { added: added.length, dup };
            } catch (err) {
                return { added: 0, dup: 0, error: `JSON 解析失败：${err.message}` };
            }
        }
        const { added, dup } = add(parseBulkText(s), { dedupe });
        return { added: added.length, dup };
    }

    return {
        bus,
        get,
        indexOf,
        findDuplicate,
        add,
        remove,
        clear,
        move,
        moveTo,
        update,
        togglePin,
        neighbor,
        toJSON,
        importText,
        get length() {
            return tracks().length;
        },
        get all() {
            return tracks();
        },
    };
}
