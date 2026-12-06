/**
 * 1987音乐播放器 —— 组装。
 * 把设置、歌单、引擎、播放核心、歌词、界面、聊天联动接在一起；index.js 只负责对接酒馆。
 *
 * createApp(host) -> app
 *   app.start() / app.destroy() / app.player / app.panels / app.engine
 *
 * host 需要提供：
 *   settings              extension_settings
 *   saveSettings()        保存设置（防抖）
 *   getRequestHeaders()   请求头（含 CSRF 令牌）
 *   getContext()          酒馆上下文 { chat, chatMetadata, saveMetadataDebounced, ... }
 *   eventSource / eventTypes   酒馆事件
 *   toastr                { success, info, warning, error }
 *   confirm(text, { ok, cancel }) -> Promise<boolean>
 *   openSettings()        打开扩展设置面板
 */

import { clamp, copyText, throttle } from './util.js';
import { sourceLabel } from './constants.js';
import { createSettings } from './settings.js';
import { createStore, trackToLine, pushHistory } from './store.js';
import { createEngine } from './engine/index.js';
import { createPlayer } from './player.js';
import { createLyrics } from './lyrics.js';
import { createChatIntegration } from './chat.js';
import { createPlayerView } from './ui/playerView.js';
import { createLyricsView } from './ui/lyricsView.js';
import { createPanelsView } from './ui/panelsView.js';
import { createSettingsPanel } from './ui/settingsPanel.js';
import { getCustomCover, setCustomCover, clearCustomCover } from './ui/coverStore.js';

export function createApp(host) {
    const settings = createSettings(host);
    const store = createStore(settings);
    const engine = createEngine(host, settings);
    const player = createPlayer({ engine, settings, store });
    const lyrics = createLyrics({ engine, player });
    const st = settings.state;

    /** @type {ReturnType<createPlayerView>|null} */
    let view = null;
    /** @type {ReturnType<createLyricsView>|null} */
    let lyricView = null;
    /** @type {ReturnType<createPanelsView>|null} */
    let panels = null;
    let chat = null;
    let settingsPanel = null;
    let customCover = '';
    let sleepTimer = null;
    let toastEl = null;
    let toastTimer = null;
    let started = false;

    // -------------------------------------------------------------------------
    // 提示（酒馆有 toastr 就用它，测试页里用自己画的）
    // -------------------------------------------------------------------------

    function fallbackToast(message, type = 'info', duration = 5000) {
        if (!toastEl) {
            toastEl = document.createElement('div');
            document.body.appendChild(toastEl);
        }
        toastEl.className = `mp1987-toast mp1987-themed theme-${st.theme} show ${type}`;
        toastEl.textContent = message;
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => toastEl?.classList.remove('show'), duration);
    }

    function toast(message, type = 'info', duration = 5000) {
        if (!message) return;
        const t = host.toastr;
        if (t && typeof t[type] === 'function') {
            try {
                t[type](String(message), '', { timeOut: duration, extendedTimeOut: Math.min(duration, 3000) });
                return;
            } catch (err) {
                console.warn('[1987music] toastr 调用失败', err);
            }
        }
        fallbackToast(message, type, duration);
    }

    // -------------------------------------------------------------------------
    // 聊天联动
    // -------------------------------------------------------------------------

    chat = createChatIntegration({ host, settings, store, player, toast, isVisible: () => st.showPlayer });

    // -------------------------------------------------------------------------
    // 界面要用到的动作
    // -------------------------------------------------------------------------

    function setPlayerVisible(visible) {
        st.showPlayer = Boolean(visible);
        settings.save();
        if (view) {
            view.root.style.display = st.showPlayer ? '' : 'none';
            if (st.showPlayer) view.restore();
        }
        settingsPanel?.render();
    }

    const confirmLike = async (text, ok, cancel) => {
        if (typeof host.confirm === 'function') return Boolean(await host.confirm(text, { ok, cancel }));
        return window.confirm(text);
    };

    const actions = {
        toast,
        getCover: () => customCover,
        setCustomCover: async (file) => {
            const r = await setCustomCover(file);
            customCover = r.ok ? ((await getCustomCover()) || '') : customCover;
            player.setArtwork(customCover);
            return r;
        },
        clearCustomCover: async () => {
            await clearCustomCover();
            customCover = '';
            player.setArtwork('');
        },
        onLyricStyle: () => lyricView?.applyStyle(),
        confirmRemove: async (count) => confirmLike(`从列表里删除选中的 ${count} 首歌？`, '删除', '取消'),
        smartPickNow: () => chat.smartPickNow({ autoplay: true }),
        openList: () => panels?.toggle('list'),
        openSearch: () => panels?.open('search'),
        openSwap: (track) => panels?.swapFor(track),
        toggleLyrics: () => lyricView?.toggle(),
        onCollapsePanels: () => panels?.close(),
        onMoved: () => lyricView?.fit(),
        sourceLabel: (stream) => sourceLabelOf(stream),
        copyTrack: async (track) => {
            const line = trackToLine(track);
            if (await copyText(line)) toast(`已复制：${line}`, 'success');
        },
        copyList: async () => {
            if (!store.length) return toast('列表是空的', 'info');
            if (await copyText(store.all.map(trackToLine).join('\n'))) toast(`已复制 ${store.length} 首`, 'success');
        },
        confirmClear: async () => {
            if (!store.length) {
                toast('列表已经是空的', 'info');
                return false;
            }
            const ok = await confirmLike(`确定清空列表里的 ${store.length} 首歌吗？`, '清空', '取消');
            if (ok) {
                store.clear();
                player.stop();
                toast('列表已清空', 'success');
            }
            return ok;
        },
        confirmReset: async () => {
            const ok = await confirmLike('恢复默认设置会清空歌单和所有设置，确定吗？', '恢复默认', '取消');
            if (ok) {
                player.stop();
                settings.reset();
                view?.restore();
                panels?.refreshList();
                toast('已恢复默认设置', 'success');
            }
            return ok;
        },
        togglePlayer: () => setPlayerVisible(!st.showPlayer),
        resetPosition: () => {
            st.pos = null;
            settings.save();
            view?.restore();
            toast('播放器位置已复位', 'success');
        },
        setSleep: (minutes) => {
            // 如果上一次定时已经在淡出，先把淡出停掉并恢复音量
            player.cancelFadeOut();
            clearTimeout(sleepTimer);
            sleepTimer = null;
            if (!minutes) return toast('已取消睡眠定时', 'info');
            // 最后 5 秒开始淡出，到点刚好静音暂停
            const fadeMs = 5000;
            const at = Math.max(0, minutes * 60000 - fadeMs);
            sleepTimer = setTimeout(() => {
                sleepTimer = null;
                player.fadeOutAndPause(fadeMs).then(() => toast('睡眠时间到，已暂停播放', 'info'));
            }, at);
            toast(`${minutes} 分钟后停止播放（最后 5 秒淡出；右键播放器 → 睡眠定时 可以取消）`, 'success');
        },
        hide: () => setPlayerVisible(false),
        getOpeningBinding: (id) => chat?.getOpeningBinding(id),
        bindOpening: (track) => {
            if (!chat) return;
            const index = chat.currentSwipe();
            chat.bindOpening(track.id);
            toast(`已绑定：滑到第 ${index + 1} 个开场白时播放「${track.title}」`, 'success');
            settingsPanel?.render();
        },
        onNeedPlugin: () => openSettings(),
        onSettingsChanged: () => chat?.syncSmartPrompt(),
        onEngineChange: () => {
            panels?.setEngineMode?.(engine.mode);
        },
    };

    /** 「酷狗 · 直连」这样的音源名。 */
    function sourceLabelOf(stream) {
        return stream ? sourceLabel(stream) : '';
    }

    // -------------------------------------------------------------------------
    // 断点续播：进度只在内存里跟着走，暂停 / 切歌 / 关页面时才落盘
    // -------------------------------------------------------------------------

    function trackResume() {
        if (!st.playback.resumePosition || !player.track) return;
        st.resume = { id: player.track.id, time: player.time };
    }
    function saveResume() {
        trackResume();
        if (st.resume) settings.save();
    }
    const onPageHide = () => saveResume();

    /** 真正开始出声时才记进「最近播放」。 */
    function recordHistory(track) {
        if (!track?.id) return;
        const next = pushHistory(st.history, track);
        if (!Array.isArray(next) || next === st.history) return;
        st.history = next;
        settings.save();
    }

    // -------------------------------------------------------------------------
    // 组装
    // -------------------------------------------------------------------------

    function build() {
        view = createPlayerView({ player, store, settings, host, actions });
        lyricView = createLyricsView({ view, player, lyrics, settings });
        panels = createPanelsView({ view, player, store, settings, engine, actions });
        document.body.appendChild(view.root);
        view.restore();
        view.root.style.display = st.showPlayer ? '' : 'none';

        // 开着歌词时换歌就取词；没开着的话等打开歌词面板时再取
        player.bus.on('track', (track) => {
            lyrics.reset();
            lyricView?.render();
            if (st.lyric.enabled) lyrics.load(track);
        });
        player.bus.on('time', throttle(trackResume, 3000));
        player.bus.on('state', (snap) => {
            if (snap.status === 'playing' && snap.track) recordHistory(snap.track);
            if (snap.status === 'paused' && snap.track) saveResume();
        });
        player.bus.on('error', ({ message }) => {
            if (message) toast(`这首歌放不出来：${message}`, 'warning', 6000);
        });

        chat.bus.on('startup', handleStartup);
        chat.start();
        window.addEventListener('pagehide', onPageHide);
    }

    /** 打开酒馆 / 切换聊天时：没有开场白绑定时按设置自动播放。 */
    function handleStartup() {
        if (!started || !st.showPlayer || !st.playback.autoplayOnStart) return;
        if (player.status === 'playing' || player.status === 'loading') return;
        const id = st.currentId && store.get(st.currentId) ? st.currentId : store.all[0]?.id;
        if (!id) return;
        let at = 0;
        if (st.playback.resumePosition && st.resume?.id === id && Number.isFinite(st.resume.time)) {
            const dur = store.get(id).duration;
            at = dur ? clamp(st.resume.time, 0, Math.max(0, dur - 5)) : Math.max(0, st.resume.time);
        }
        player.play(id, { startPosition: at });
    }

    function openSettings() {
        try {
            host.openSettings?.();
        } catch (err) {
            console.warn('[1987music] 打开设置面板失败', err);
        }
    }

    async function start() {
        if (started) return;
        started = true;
        getCustomCover()
            .then((c) => {
                customCover = c || '';
                view?.render();
                player.setArtwork(customCover);
            })
            .catch(() => {});
        build();
        // 探测服务端插件（没装就自动走浏览器直连）
        await engine.probe();
        panels?.setEngineMode?.(engine.mode);
    }

    function destroy() {
        started = false;
        clearTimeout(sleepTimer);
        clearTimeout(toastTimer);
        saveResume();
        window.removeEventListener('pagehide', onPageHide);
        chat?.stop();
        panels?.destroy();
        lyricView?.destroy();
        view?.destroy();
        player.destroy();
        settingsPanel?.destroy();
        toastEl?.remove();
        toastEl = null;
    }

    return {
        settings,
        store,
        engine,
        player,
        lyrics,
        chat,
        start,
        destroy,
        toast,
        openList: () => panels?.open('list'),
        openSearch: () => panels?.open('search'),
        openSettings,
        /** 把设置面板挂到酒馆的扩展设置区。 */
        mountSettings(container) {
            settingsPanel?.destroy();
            settingsPanel = createSettingsPanel({ settings, store, engine, actions: { ...actions, chat } });
            container.appendChild(settingsPanel.root);
            return settingsPanel;
        },
        get view() {
            return view;
        },
        get panels() {
            return panels;
        },
        get settingsPanel() {
            return settingsPanel;
        },
        get started() {
            return started;
        },
    };
}
