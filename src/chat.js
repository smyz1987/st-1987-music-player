/**
 * 1987音乐播放器 —— 和聊天联动。
 *   1) 点歌：AI 回复（或用户消息）里出现 [点一首歌: 歌名 - 歌手] 就自动加进列表；这条是最后一条消息时顺便自动播放。
 *   2) 开场白绑定：把歌单里的歌绑到「第 N 个开场白」，左右滑开场白时自动切歌；也可以把某个开场白设成「安静」。
 *      绑定关系存在当前聊天的 chat_metadata 里，跟着聊天走。
 */

import { normalizeTrack } from './store.js';
import { Emitter, extractExcludes } from './util.js';

const META_KEY = '1987_music_player';

/** 默认点歌标签只要一个捕获组：方括号里的全部内容，再自己拆「歌名 - 歌手」。 */
const LOOSE_TAG = '\\[\\s*点一首歌\\s*[:：]\\s*([^\\[\\]]+?)\\s*\\]';

/** 「歌名 - 歌手」「歌名 — 歌手」「歌名+歌手」→ {title, artist}；只有歌名也行。 */
export function splitTagContent(raw) {
    const s = String(raw ?? '').trim();
    const m = s.match(/^(.{1,120}?)\s*[-－—–＋+]\s*(.{1,80})$/);
    if (m && m[1].trim() && m[2].trim()) return { title: m[1].trim(), artist: m[2].trim() };
    return { title: s, artist: '' };
}

/** 扫出一段文本里所有点歌标签 -> [{title, artist, exclude}]。 */
export function scanSongTags(text, pattern = '') {
    let re;
    try {
        re = new RegExp(pattern?.trim() || LOOSE_TAG, 'gi');
    } catch {
        re = new RegExp(LOOSE_TAG, 'gi');
    }
    const out = [];
    for (const m of String(text ?? '').matchAll(re)) {
        // 自定义写法给了两个分组就按「歌名 / 歌手」用，否则把整段内容交给我们拆
        const raw = m[2] !== undefined ? `${m[1]} - ${m[2]}` : m[1];
        if (!raw) continue;
        const { title, artist } = splitTagContent(raw);
        if (!title) continue;
        const t = extractExcludes(title);
        const a = extractExcludes(artist);
        out.push(normalizeTrack({ title: t.title, artist: a.title, exclude: [...t.excludes, ...a.excludes] }));
    }
    return out;
}

export function createChatIntegration({ host, settings, store, player, toast = () => {}, isVisible = () => true }) {
    const bus = new Emitter();
    const cfg = () => settings.state.chat;
    /** @type {Map<number, ReturnType<typeof setTimeout>>} */
    const scanTimers = new Map();
    let lastSwipe = null;
    let started = false;

    const ctx = () => host.getContext?.() || {};
    const chat = () => (Array.isArray(ctx().chat) ? ctx().chat : null);

    // -------------------------------------------------------------------------
    // chat_metadata 里的绑定关系
    // -------------------------------------------------------------------------

    function meta() {
        const cm = ctx().chatMetadata;
        if (!cm || typeof cm !== 'object') return null;
        if (!cm[META_KEY] || typeof cm[META_KEY] !== 'object') cm[META_KEY] = { openings: {}, silent: [] };
        const m = cm[META_KEY];
        if (!m.openings || typeof m.openings !== 'object') m.openings = {};
        if (!Array.isArray(m.silent)) m.silent = [];
        return m;
    }

    const saveMeta = () => {
        try {
            ctx().saveMetadataDebounced?.();
        } catch (err) {
            console.warn('[1987music] 保存聊天元数据失败', err);
        }
    };

    /** 当前开场白是第几个（第 0 条消息的 swipe）。 */
    const currentSwipe = () => {
        const first = chat()?.[0];
        return Number(first?.swipe_id ?? 0) || 0;
    };

    function bindings() {
        const m = meta();
        return m ? { openings: { ...m.openings }, silent: [...m.silent] } : { openings: {}, silent: [] };
    }

    /** 这首歌绑定在哪个开场白上（返回序号，没绑定返回 null）。 */
    function getOpeningBinding(trackId) {
        const m = meta();
        if (!m) return null;
        const hit = Object.entries(m.openings).find(([, id]) => id === trackId);
        return hit ? Number(hit[0]) : null;
    }

    function bindOpening(trackId) {
        const m = meta();
        if (!m) return false;
        const idx = currentSwipe();
        // 一首歌只绑一个开场白；一个开场白也只绑一首歌
        for (const [k, v] of Object.entries(m.openings)) if (v === trackId) delete m.openings[k];
        m.openings[String(idx)] = trackId;
        m.silent = m.silent.filter((n) => n !== idx);
        saveMeta();
        bus.emit('bindings', bindings());
        return true;
    }

    function unbindOpening(idx) {
        const m = meta();
        if (!m) return;
        delete m.openings[String(idx)];
        saveMeta();
        bus.emit('bindings', bindings());
    }

    function toggleSilent(idx) {
        const m = meta();
        if (!m) return;
        const has = m.silent.includes(idx);
        m.silent = has ? m.silent.filter((n) => n !== idx) : [...m.silent, idx];
        if (!has) delete m.openings[String(idx)];
        saveMeta();
        bus.emit('bindings', bindings());
    }

    // -------------------------------------------------------------------------
    // 开场白 BGM
    // -------------------------------------------------------------------------

    function checkOpeningBGM({ force = false, startup = false } = {}) {
        if (!started) return;
        const list = chat();
        if (!list || list.length === 0) {
            // 还没打开任何聊天（停在欢迎页）：同样按「启动时自动播放」来
            if (startup) bus.emit('startup', { hasBindings: false });
            return;
        }
        const swipe = currentSwipe();
        if (!force && swipe === lastSwipe) return;
        lastSwipe = swipe;
        const b = bindings();
        const hasBindings = Object.keys(b.openings).length > 0 || b.silent.length > 0;

        if (b.silent.includes(swipe)) {
            if (player.status !== 'idle') {
                player.stop();
                toast('这个开场白设成了「安静」，已停止播放', 'info');
            }
            return;
        }
        const bound = b.openings[String(swipe)];
        if (bound) {
            const track = store.get(bound);
            if (track && player.track?.id !== bound) player.play(track.id);
            else if (!track) toast('这个开场白绑定的歌已经不在列表里了', 'warning');
            return;
        }
        // 这个开场白没绑歌：刚打开聊天 / 切到别的聊天时按「启动时自动播放」来；之后滑到它就不打扰
        if (startup) bus.emit('startup', { hasBindings });
    }

    // -------------------------------------------------------------------------
    // 点歌
    // -------------------------------------------------------------------------

    function scanAndAdd(text, { autoplay = false } = {}) {
        const tracks = scanSongTags(text, cfg().pattern);
        const { added, dup } = store.add(tracks);
        if (added.length) {
            toast(`点歌：${added.map((t) => `${t.title}${t.artist ? ` - ${t.artist}` : ''}`).join('、')}`, 'success');
            // 空闲时才自动播，别打断正在放的
            if (autoplay && cfg().autoplay && isVisible() && ['idle', 'paused', 'error'].includes(player.status)) player.play(added[0].id);
        } else if (dup) toast('点的歌已经在列表里了', 'info');
        return added.length;
    }

    function onMessage(id, { user = false } = {}) {
        if (!started || !cfg().enabled) return;
        const list = chat();
        if (!list) return;
        if (!user && id === 0) setTimeout(() => checkOpeningBGM(), 120);

        if (user && !cfg().scanUser) return;
        // 只有最后一条消息里点的歌才自动播放
        const isLast = Number(id) === list.length - 1;
        // 等 2 秒再扫：流式输出 / 编辑可能还在进行，避免重复触发
        if (scanTimers.has(id)) clearTimeout(scanTimers.get(id));
        scanTimers.set(
            id,
            setTimeout(() => {
                scanTimers.delete(id);
                const msg = chat()?.[id];
                if (!msg) return;
                if (!user && msg.is_user) return;
                scanAndAdd(msg.mes || '', { autoplay: isLast });
            }, 2000),
        );
    }

    // -------------------------------------------------------------------------
    // 事件绑定
    // -------------------------------------------------------------------------

    const handlers = [];
    const on = (type, fn) => {
        if (!type) return;
        host.eventSource?.on?.(type, fn);
        handlers.push([type, fn]);
    };

    function start() {
        if (started) return;
        started = true;
        const t = host.eventTypes || {};
        on(t.MESSAGE_RECEIVED, (id) => onMessage(id));
        on(t.MESSAGE_UPDATED, (id) => onMessage(id));
        on(t.MESSAGE_SWIPED, (id) => onMessage(id));
        on(t.CHARACTER_MESSAGE_RENDERED, (id) => onMessage(id));
        on(t.USER_MESSAGE_RENDERED, (id) => onMessage(id, { user: true }));
        on(t.CHAT_CHANGED, () => {
            lastSwipe = null;
            setTimeout(() => checkOpeningBGM({ startup: true }), 500);
        });
        setTimeout(() => checkOpeningBGM({ startup: true }), 800);
    }

    function stop() {
        started = false;
        for (const [type, fn] of handlers) host.eventSource?.removeListener?.(type, fn);
        handlers.length = 0;
        for (const timer of scanTimers.values()) clearTimeout(timer);
        scanTimers.clear();
    }

    return {
        bus,
        start,
        stop,
        bindings,
        getOpeningBinding,
        bindOpening,
        unbindOpening,
        toggleSilent,
        currentSwipe,
        scanAndAdd,
        /** 刚打开聊天 / 切换聊天时应该自动播放吗（没有任何开场白绑定时）。 */
        recheck: (opts) => checkOpeningBGM(opts),
        get started() {
            return started;
        },
    };
}
