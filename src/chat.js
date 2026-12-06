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
    // 优先用「空格 + 连字符 + 空格」分，避免把 A-Lin 这类带连字符的名字拆坏
    let m = s.match(/^(.{1,120}?)\s+[-－—–]\s+(.{1,80})$/);
    if (!m) m = s.match(/^(.{1,120}?)\s*[＋+]\s*(.{1,80})$/);
    if (!m && (s.match(/[-－—–]/g) || []).length === 1) m = s.match(/^(.{1,120}?)\s*[-－—–]\s*(.{1,80})$/);
    if (m && m[1].trim() && m[2].trim()) return { title: m[1].trim(), artist: m[2].trim() };
    return { title: s, artist: '' };
}

/** 解析 AI 配乐返回的一行「歌名 - 歌手」；NONE / 空 / 无效内容返回 null。 */
export function parseSmartPick(raw) {
    let s = String(raw ?? '').trim();
    if (!s) return null;
    s = s.split(/\r?\n/).map((x) => x.trim()).find(Boolean) || '';
    s = s
        .replace(/^\[?\s*点一首歌\s*[:：]\s*/i, '')
        .replace(/^(推荐(歌曲)?|歌名|曲名|歌曲)\s*[:：]\s*/i, '')
        .replace(/\]\s*$/, '')
        .replace(/^["'“”‘’「」《【]+|["'“”‘’「」》】]+$/g, '')
        .trim();
    if (!s || /^(none|null|无|没有)$/i.test(s)) return null;
    const { title, artist } = splitTagContent(s);
    if (!title || title.length > 80) return null;
    return { title, artist };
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
    let smartBusy = false;

    /** 配乐提示：跟着正文一起生成，不额外请求模型。 */
    const BGM_PROMPT_KEY = '1987music-bgm-prompt';
    const BGM_PROMPT = [
        '【配乐】写正文时顺便判断当前场景需不需要音乐。需要的话，在回复最后单独加一行：[点一首歌: 歌名 - 歌手]。',
        '歌名要真实存在、能在音乐平台搜到；不确定就不要写，不要每轮都写，也不要解释这一行。',
    ].join('\n');

    function syncSmartPrompt() {
        if (typeof host.setExtensionPrompt !== 'function') return;
        const on = Boolean(cfg().smartPick && cfg().enabled);
        const position = host.extensionPromptTypes?.IN_PROMPT ?? 0;
        const role = host.extensionPromptRoles?.SYSTEM ?? 0;
        host.setExtensionPrompt(BGM_PROMPT_KEY, on ? BGM_PROMPT : '', position, 0, false, role);
    }

    function syncSmartPromptOff() {
        if (typeof host.setExtensionPrompt !== 'function') return;
        const position = host.extensionPromptTypes?.IN_PROMPT ?? 0;
        const role = host.extensionPromptRoles?.SYSTEM ?? 0;
        host.setExtensionPrompt(BGM_PROMPT_KEY, '', position, 0, false, role);
    }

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

    // -------------------------------------------------------------------------
    // AI 配乐：分析最近剧情，自动挑一首贴合的歌
    // -------------------------------------------------------------------------

    /** 最近几段剧情，压成短文本喂给模型。 */
    function recentPlot(limit = 6) {
        const list = chat();
        if (!list?.length) return '';
        return list
            .slice(-limit)
            .filter((m) => m && !m.is_system && String(m.mes ?? '').trim())
            .map((m) => {
                const who = m.is_user ? '用户' : m.name || '角色';
                return `${who}：${String(m.mes ?? '').replace(/\s+/g, ' ').trim().slice(0, 350)}`;
            })
            .join('\n');
    }

    function buildPickPrompt() {
        const playlist = store.all.slice(0, 40).map((t) => `${t.title}${t.artist ? ` - ${t.artist}` : ''}`).join('\n');
        return [
            '你是酒馆里的 BGM 选曲助手。请根据下面最近的剧情，挑一首最贴合当前气氛的歌。',
            '优先从「现有歌单」里选；如果都不合适，可以推荐一首真实存在的、能在音乐平台搜到的歌（华语流行优先，也可以是日语 / 英语）。',
            '只输出一行：歌名 - 歌手。不要解释、不要引号、不要编号。如果剧情不适合放歌，只输出 NONE。',
            '',
            '【最近剧情】',
            recentPlot(6) || '（还没有聊天内容）',
            '',
            '【现有歌单】',
            playlist || '（空）',
        ].join('\n');
    }

    function withTimeout(promise, ms) {
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error('timeout')), ms);
            promise.then(
                (v) => {
                    clearTimeout(timer);
                    resolve(v);
                },
                (e) => {
                    clearTimeout(timer);
                    reject(e);
                },
            );
        });
    }

    async function callModel(prompt) {
        if (typeof host.generateRaw === 'function') return host.generateRaw({ prompt, responseLength: 40, trimNames: true });
        if (typeof host.generateQuietPrompt === 'function') return host.generateQuietPrompt({ quietPrompt: prompt, responseLength: 40 });
        throw new Error('no-model');
    }

    /**
     * 让模型看最近剧情挑一首歌；返回选中的 track（没选出来返回 null）。
     * 手动「试一次」和自动触发都走这里。
     */
    async function smartPickNow({ autoplay = false } = {}) {
        if (smartBusy) return null;
        if (!chat()?.length) {
            toast('还没有聊天内容，没法根据剧情选歌', 'info');
            return null;
        }
        if (typeof host.generateRaw !== 'function' && typeof host.generateQuietPrompt !== 'function') {
            toast('当前酒馆版本不支持调用模型', 'warning');
            return null;
        }
        smartBusy = true;
        try {
            const raw = await withTimeout(callModel(buildPickPrompt()), 30000);
            const pick = parseSmartPick(raw);
            if (!pick) return null;
            const norm = (s) => String(s || '').toLowerCase().replace(/[\s·・,，.。()（）[\]【】]/g, '');
            let track = store.all.find(
                (t) => norm(t.title) === norm(pick.title) && (!pick.artist || norm(t.artist).includes(norm(pick.artist)) || norm(pick.artist).includes(norm(t.artist))),
            );
            if (!track) {
                const { added } = store.add([normalizeTrack(pick)]);
                track = added[0] || store.all.find((t) => norm(t.title) === norm(pick.title)) || null;
            }
            if (!track) return null;
            toast(`AI 配乐：${track.title}${track.artist ? ` - ${track.artist}` : ''}`, 'info');
            // 这个功能本身就是「按剧情自动放」，不受「点歌自动播放」开关影响
            if (autoplay && isVisible() && player.track?.id !== track.id) player.play(track.id);
            return track;
        } catch (err) {
            if (err?.message === 'timeout') toast('AI 配乐超时，这次先不切歌', 'warning');
            else if (err?.message !== 'no-model') console.warn('[1987music] AI 配乐失败', err);
            return null;
        } finally {
            smartBusy = false;
        }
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
        syncSmartPrompt();
        setTimeout(() => checkOpeningBGM({ startup: true }), 800);
    }

    function stop() {
        started = false;
        // 扩展关了 / 重载时把注入的配乐提示撤掉，别留在正文提示里
        syncSmartPromptOff();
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
        smartPickNow,
        syncSmartPrompt,
        /** 刚打开聊天 / 切换聊天时应该自动播放吗（没有任何开场白绑定时）。 */
        recheck: (opts) => checkOpeningBGM(opts),
        get started() {
            return started;
        },
    };
}
