/**
 * 1987音乐播放器 —— 播放核心。
 * 一个 <audio>，负责「解析 -> 取流 -> 播放」，地址放不出来就自动换下一条
 * （同一首歌的备用直链 -> 中转 -> 其它音源 -> 重新深度解析一次）。
 *
 * 事件（player.bus）：
 *   'state'   快照            loading / playing / paused / error / idle 之间切换
 *   'track'   track           换歌
 *   'time'    {current, duration, buffered}   进度（跟随 timeupdate）
 *   'streams' {track, streams, result}         解析结果出来了
 *   'error'   {track, message, trialOnly}      这首歌彻底播不了
 */

import { Emitter, clamp } from './util.js';

export function createPlayer({ engine, settings, store }) {
    const bus = new Emitter();
    const audio = new Audio();
    audio.preload = 'auto';
    audio.crossOrigin = null;

    const S = {
        status: 'idle', // idle | loading | playing | paused | error
        track: null,
        streams: [],
        streamIndex: -1,
        urls: [],
        urlIndex: -1,
        result: null,
        token: 0,
        retried: false,
        failStreak: 0,
        loading: false,
        message: '',
        trialOnly: false,
        artwork: '',
        fadedTrack: '',
    };

    /** 当前解析请求的取消句柄：换歌 / 停止 / 销毁时把上一个请求中止掉。 */
    let resolveCtrl = null;
    let fadeTimer = null;
    let fadeOutTimer = null;
    let fadeSession = 0;

    const pb = () => settings.state.playback;
    const emitState = () => bus.emit('state', snapshot());

    /** 设置里的目标音量（静音就是 0）。 */
    const targetVolume = () => {
        const { volume, muted } = settings.state;
        return muted ? 0 : clamp(Number(volume) || 0, 0, 1);
    };

    function cancelFade() {
        if (fadeTimer) {
            clearInterval(fadeTimer);
            fadeTimer = null;
        }
    }

    /** 取消「睡眠淡出并暂停」：用户主动换歌 / 停止时调用，避免定时器把新歌也停掉。 */
    function cancelFadeOut() {
        fadeSession++;
        if (fadeOutTimer) {
            clearTimeout(fadeOutTimer);
            fadeOutTimer = null;
        }
        const hadFade = Boolean(fadeTimer);
        cancelFade();
        // 淡出到一半被取消时把音量恢复成设置值，不然进度条和实际音量对不上
        if (hadFade) audio.volume = targetVolume();
    }

    /** 换歌时轻轻淡入，避免一上来就轰的一声。 */
    function fadeIn(ms = 600) {
        const target = targetVolume();
        if (target <= 0 || audio.muted) return;
        cancelFade();
        audio.volume = 0;
        const started = Date.now();
        fadeTimer = setInterval(() => {
            const k = Math.min(1, (Date.now() - started) / ms);
            audio.volume = target * k;
            if (k >= 1) {
                cancelFade();
                audio.volume = target;
            }
        }, 40);
    }

    /** 睡眠定时用：在 ms 内把音量降到 0，然后暂停，并把音量恢复成设置值。 */
    function fadeOutAndPause(ms = 5000) {
        if (S.status === 'idle' || !audio.getAttribute('src')) {
            audio.pause();
            return Promise.resolve();
        }
        return new Promise((resolve) => {
            const session = ++fadeSession;
            let done = false;
            const finish = () => {
                if (done) return;
                done = true;
                if (fadeOutTimer) {
                    clearTimeout(fadeOutTimer);
                    fadeOutTimer = null;
                }
                cancelFade();
                audio.pause();
                audio.volume = targetVolume();
                resolve();
            };
            cancelFade();
            const from = audio.volume;
            const started = Date.now();
            fadeTimer = setInterval(() => {
                if (session !== fadeSession) return;
                const k = Math.min(1, (Date.now() - started) / Math.max(200, ms));
                audio.volume = from * (1 - k);
                if (k >= 1) finish();
            }, 40);
            // 兜底：就算用户中途拖了音量条（cancelFade 会停掉动画），到点也要暂停
            fadeOutTimer = setTimeout(finish, Math.max(200, ms) + 150);
        });
    }

    function snapshot() {
        return {
            status: S.status,
            track: S.track,
            streams: S.streams,
            streamIndex: S.streamIndex,
            current: audio.currentTime || 0,
            duration: duration(),
            loading: S.loading,
            message: S.message,
            trialOnly: S.trialOnly,
        };
    }

    /** 时长：优先用音频自己的，拿不到（还在加载）就用歌曲信息里的。 */
    function duration() {
        const d = audio.duration;
        if (Number.isFinite(d) && d > 0) return d;
        return S.streams[S.streamIndex]?.duration || S.track?.duration || 0;
    }

    /** 一条流可以尝试的地址：直链（含备用）和中转。 */
    function urlCandidates(s) {
        const direct = s.directOk === false ? [] : [s.url, ...(Array.isArray(s.backups) ? s.backups : [])].filter(Boolean);
        const proxy = s.proxy ? [s.proxy] : [];
        return pb().alwaysProxy ? [...proxy, ...direct] : [...direct, ...proxy];
    }

    function prepareStreams(list) {
        let out = (Array.isArray(list) ? list : []).filter((s) => s?.url && urlCandidates(s).length > 0);
        if (pb().skipTrial) {
            const full = out.filter((s) => !s.trial);
            if (full.length) out = full;
        }
        return out;
    }

    // -------------------------------------------------------------------------
    // 加载一个地址，直到「开始播 / 被浏览器拦住 / 失败」
    // -------------------------------------------------------------------------

    function loadUrl(url, autoplay, startPosition) {
        return new Promise((resolve) => {
            const token = S.token;
            let settled = false;
            let timer = null;
            const done = (v) => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                audio.removeEventListener('playing', onPlaying);
                audio.removeEventListener('canplay', onReady);
                audio.removeEventListener('error', onError);
                resolve(v);
            };
            const onPlaying = () => done('ok');
            const onReady = () => {
                if (startPosition > 0 && Number.isFinite(audio.duration) && audio.duration > startPosition + 1) {
                    try {
                        audio.currentTime = startPosition;
                    } catch {
                        /* ignore */
                    }
                }
                if (autoplay) return; // 等 playing
                done('ok');
            };
            const onError = () => done(audio.error?.code === MediaError.MEDIA_ERR_ABORTED ? 'aborted' : 'error');
            const onPlayRejected = (err) => {
                if (settled) return;
                if (err?.name === 'NotAllowedError') done('blocked');
                else if (err?.name === 'AbortError') done('aborted');
                else done('error');
            };

            S.loading = true;
            audio.addEventListener('playing', onPlaying);
            audio.addEventListener('canplay', onReady);
            audio.addEventListener('error', onError);
            // 25 秒还没出声就当这条地址不行
            timer = setTimeout(() => (token === S.token ? done('error') : done('aborted')), 25000);
            audio.pause();
            audio.src = url;
            audio.load();
            if (autoplay) audio.play().then(() => done('ok')).catch(onPlayRejected);
        }).finally(() => {
            S.loading = false;
        });
    }

    async function startStream(i, autoplay, startPosition = 0, urlStart = 0) {
        const s = S.streams[i];
        if (!s) return false;
        const token = S.token;
        S.streamIndex = i;
        S.urls = urlCandidates(s);
        for (let ui = urlStart; ui < S.urls.length; ui++) {
            if (token !== S.token) return false;
            S.urlIndex = ui;
            const outcome = await loadUrl(S.urls[ui], autoplay, startPosition);
            if (token !== S.token) return false;
            if (outcome === 'ok') {
                S.failStreak = 0;
                S.trialOnly = false;
                S.status = autoplay ? 'playing' : 'paused';
                if (S.track) store.update(S.track.id, { status: s.trial ? 'trial' : 'ok', via: [s.source, s.via].filter(Boolean).join('/') });
                updateMediaSession(S.track, s);
                setMediaState(S.status);
                emitState();
                // 每首歌第一次出声时淡入（中途换地址 / 断线重连不重复淡入）
                if (S.status === 'playing' && S.track?.id !== S.fadedTrack) {
                    S.fadedTrack = S.track?.id || '';
                    fadeIn();
                }
                return true;
            }
            if (outcome === 'blocked') {
                // 浏览器不让自动播放（用户还没和页面交互过）：停在待播状态
                S.status = 'paused';
                S.trialOnly = Boolean(s.trial);
                setMediaState('paused');
                emitState();
                return true;
            }
            if (outcome === 'aborted') return false;
            S.message = '音源地址失效';
        }
        return false;
    }

    function giveUp(track, message, trialOnly = false) {
        S.status = 'error';
        S.message = message;
        S.trialOnly = trialOnly;
        S.failStreak++;
        if (track?.id) store.update(track.id, { status: trialOnly ? 'trial' : 'fail', via: '' });
        emitState();
        bus.emit('error', { track, message, trialOnly });
        // 连着放不出来就自动跳下一首；连跳 3 首还不行就停下来，免得把整个列表刷完
        if (pb().autoSkipFailed && S.failStreak <= 3 && store.length > 1) {
            const token = S.token;
            setTimeout(() => {
                if (token === S.token && S.status === 'error') next({ auto: true });
            }, 1500);
        }
        return false;
    }

    async function tryFrom(i, autoplay, token, startPosition = 0, urlStart = 0) {
        for (; i < S.streams.length; i++) {
            if (token !== S.token) return false;
            // urlStart 只对第一条生效（中途断线时跳过已经试过的地址）
            if (await startStream(i, autoplay, startPosition, urlStart)) return true;
            urlStart = 0;
            if (token !== S.token) return false;
        }
        // 全部失败：丢开缓存、强制深度搜索，重新解析一次
        if (!S.retried && token === S.token) {
            S.retried = true;
            emitState();
            const r = await engine.resolve(S.track, { noCache: true, deep: true, signal: resolveCtrl?.signal });
            if (token !== S.token) return false;
            const streams = prepareStreams(r.streams);
            if (r.ok && streams.length) {
                S.streams = streams;
                bus.emit('streams', { track: S.track, streams, result: r });
                return tryFrom(0, autoplay, token, startPosition, 0);
            }
        }
        return giveUp(S.track, S.message || (S.trialOnly ? '只找到试听版' : '没有找到能播的音源'), S.trialOnly);
    }

    // -------------------------------------------------------------------------
    // 对外：播放控制
    // -------------------------------------------------------------------------

    /** 播放指定歌曲（下标或 id）。autoplay=false 时只加载不播。 */
    async function play(target, { autoplay = true, force = false, startPosition = 0 } = {}) {
        const index = typeof target === 'string' ? store.indexOf(target) : Number(target);
        const track = store.all[index];
        if (!track) return false;
        // 换歌：先中止上一次还在跑的解析，把睡眠淡出取消掉，再把音量恢复成设置值
        resolveCtrl?.abort();
        resolveCtrl = new AbortController();
        cancelFadeOut();
        applyVolume();
        const token = ++S.token;
        S.track = track;
        S.streams = [];
        S.streamIndex = -1;
        S.urls = [];
        S.urlIndex = -1;
        S.retried = false;
        S.message = '';
        S.trialOnly = false;
        S.fadedTrack = '';
        S.status = 'loading';
        audio.pause();
        settings.state.currentId = track.id;
        settings.save();
        bus.emit('track', track);
        emitState();

        const r = await engine.resolve(track, { noCache: force, signal: resolveCtrl.signal });
        if (token !== S.token) return false;
        if (!r.ok) return giveUp(track, r.message || '没有找到能播的音源', Boolean(r.trialOnly));

        const streams = prepareStreams(r.streams);
        S.result = r;
        if (!streams.length) return giveUp(track, r.trialOnly ? '只找到试听版' : '没有找到能播的音源', Boolean(r.trialOnly));
        S.trialOnly = Boolean(r.trialOnly);
        S.streams = streams;
        bus.emit('streams', { track, streams, result: r });
        return tryFrom(0, autoplay, token, startPosition);
    }

    function stop() {
        resolveCtrl?.abort();
        resolveCtrl = null;
        cancelFadeOut();
        S.token++;
        S.status = 'idle';
        S.track = null;
        S.streams = [];
        S.streamIndex = -1;
        S.message = '';
        S.fadedTrack = '';
        audio.pause();
        audio.removeAttribute('src');
        audio.load();
        applyVolume();
        if ('mediaSession' in navigator) {
            try {
                navigator.mediaSession.setPositionState();
                navigator.mediaSession.playbackState = 'none';
            } catch {
                /* ignore */
            }
        }
        emitState();
    }

    /** 下一首下标。wrap=true 时到末尾回到开头。 */
    function nextIndex(dir, { wrap = true } = {}) {
        const n = store.length;
        if (n === 0) return -1;
        const cur = store.indexOf(S.track?.id);
        if (settings.state.mode === 'shuffle') {
            if (n === 1) return cur;
            let next = cur;
            while (next === cur) next = Math.floor(Math.random() * n);
            return next;
        }
        const ni = cur + dir;
        if (ni >= 0 && ni < n) return ni;
        return wrap ? (dir > 0 ? 0 : n - 1) : -1;
    }

    function next(opts = {}) {
        const i = nextIndex(1, { wrap: true });
        if (i < 0) return stop();
        return play(i, { autoplay: opts.autoplay !== false });
    }

    function prev() {
        // 播了 3 秒以上：回到开头（和常见播放器一致）
        if (audio.currentTime > 3 && S.status !== 'loading') {
            audio.currentTime = 0;
            if (S.status === 'paused') audio.play().catch(() => {});
            return Promise.resolve(true);
        }
        const i = nextIndex(-1, { wrap: true });
        if (i < 0) return Promise.resolve(false);
        return play(i);
    }

    function toggle() {
        if (S.status === 'loading') return Promise.resolve(false);
        if (!S.track || S.status === 'idle') {
            const saved = settings.state.currentId && store.get(settings.state.currentId) ? settings.state.currentId : store.all[0]?.id;
            if (!saved) return Promise.resolve(false);
            return play(saved);
        }
        if (S.status === 'error') return play(S.track.id, { force: true });
        if (audio.paused) {
            if (!audio.getAttribute('src')) return play(S.track.id);
            return audio.play().then(
                () => true,
                () => play(S.track.id, { force: true }),
            );
        }
        audio.pause();
        return Promise.resolve(true);
    }

    function seek(sec) {
        if (!audio.getAttribute('src')) return;
        audio.currentTime = clamp(Number(sec) || 0, 0, Number.isFinite(audio.duration) ? audio.duration : sec);
        updatePositionState();
    }

    /** 手动改用解析结果里的第 i 条地址（换源面板里的「改用」）。 */
    function switchStream(i) {
        if (!S.streams[i] || S.status === 'idle') return Promise.resolve(false);
        const token = S.token;
        S.status = 'loading';
        S.message = '';
        emitState();
        return startStream(i, true, 0, 0).then((ok) => (ok || token !== S.token ? ok : tryFrom(i + 1, true, token)));
    }

    function applyVolume() {
        cancelFade();
        const { volume, muted } = settings.state;
        audio.volume = muted ? 0 : clamp(Number(volume) || 0, 0, 1);
        audio.muted = Boolean(muted);
    }

    // -------------------------------------------------------------------------
    // audio 元素事件
    // -------------------------------------------------------------------------

    const onEnded = () => {
        if (settings.state.mode === 'repeat_one') {
            audio.currentTime = 0;
            audio.play().catch(() => {});
            return;
        }
        next({ auto: true });
    };

    const setMediaState = (state) => {
        if ('mediaSession' in navigator) {
            try {
                navigator.mediaSession.playbackState = state;
            } catch {
                /* ignore */
            }
        }
    };

    // 换歌加载期间 audio 元素自己的 play/pause 事件不算数（loadUrl 会先暂停再换源）
    const onPlay = () => {
        if (S.loading || S.status === 'idle') return;
        S.status = 'playing';
        setMediaState('playing');
        emitState();
    };
    const onPause = () => {
        if (S.loading) return;
        if (S.status === 'playing') {
            S.status = 'paused';
            setMediaState('paused');
            emitState();
        }
    };
    const onTime = () => {
        bus.emit('time', { current: audio.currentTime || 0, duration: duration(), buffered: audio.buffered.length ? audio.buffered.end(audio.buffered.length - 1) : 0 });
        updatePositionState();
    };

    /** 播放中途断了：从断点换地址。 */
    const onRuntimeError = () => {
        if (S.loading || S.status === 'idle' || !audio.getAttribute('src')) return;
        const at = audio.currentTime || 0;
        console.warn('[1987music] 播放中断，换地址重试', audio.error?.code);
        S.status = 'loading';
        S.message = '';
        emitState();
        const token = S.token;
        (async () => {
            if (await startStream(S.streamIndex, true, at, S.urlIndex + 1)) return;
            if (token !== S.token) return;
            await tryFrom(S.streamIndex + 1, true, token, at);
        })();
    };

    // 卡住不动太久（网络半死）也当作断了
    let stallTimer = null;
    const clearStall = () => {
        clearTimeout(stallTimer);
        stallTimer = null;
    };
    const onWaiting = () => {
        if (S.loading || S.status !== 'playing') return;
        clearStall();
        stallTimer = setTimeout(() => {
            if (S.status === 'playing' && audio.paused === false && audio.readyState < 3) onRuntimeError();
        }, 20000);
    };

    audio.addEventListener('ended', onEnded);
    audio.addEventListener('play', onPlay);
    audio.addEventListener('pause', onPause);
    audio.addEventListener('timeupdate', onTime);
    audio.addEventListener('error', onRuntimeError);
    audio.addEventListener('waiting', onWaiting);
    audio.addEventListener('playing', clearStall);
    audio.addEventListener('playing', updatePositionState);
    audio.addEventListener('pause', clearStall);
    audio.addEventListener('loadedmetadata', () => {
        bus.emit('time', { current: audio.currentTime || 0, duration: duration(), buffered: 0 });
        updatePositionState();
    });

    /** 系统媒体面板 / 锁屏上的进度条（支持的话）。 */
    function updatePositionState() {
        const session = navigator.mediaSession;
        if (!session || typeof session.setPositionState !== 'function') return;
        const d = duration();
        if (!Number.isFinite(d) || d <= 0) return;
        try {
            session.setPositionState({
                duration: d,
                playbackRate: audio.playbackRate || 1,
                position: clamp(audio.currentTime || 0, 0, d),
            });
        } catch {
            /* 有的浏览器只支持部分字段 */
        }
    }

    // 系统媒体控制（锁屏 / 耳机 / 键盘上的媒体键）
    function updateMediaSession(track, stream) {
        if (!('mediaSession' in navigator) || typeof MediaMetadata === 'undefined') return;
        try {
            const title = track?.title || '1987音乐播放器';
            const cover = S.artwork || track?.cover || '';
            const coverType = /^data:([^;,]+)/i.exec(cover)?.[1] || 'image/jpeg';
            navigator.mediaSession.metadata = new MediaMetadata({
                title: stream?.trial ? `${title}（试听版）` : title,
                artist: track?.artist || '',
                album: track?.album || '',
                artwork: cover ? [{ src: cover, sizes: '512x512', type: coverType }] : [],
            });
        } catch (err) {
            console.warn('[1987music] MediaSession 设置失败', err);
        }
    }

    /** 自定义封面变化时同步到系统媒体控制（锁屏 / 耳机弹窗）。 */
    function setArtwork(url) {
        S.artwork = String(url || '');
        if (S.track) updateMediaSession(S.track, S.streams[S.streamIndex]);
    }

    if ('mediaSession' in navigator) {
        const set = (action, fn) => {
            try {
                navigator.mediaSession.setActionHandler(action, fn);
            } catch {
                /* 这个浏览器不支持这个键 */
            }
        };
        set('play', () => toggle());
        set('pause', () => toggle());
        set('previoustrack', () => prev());
        set('nexttrack', () => next());
        set('seekto', (details) => {
            if (Number.isFinite(details.seekTime)) seek(details.seekTime);
        });
        set('seekbackward', () => seek(audio.currentTime - 10));
        set('seekforward', () => seek(audio.currentTime + 10));
        set('stop', () => stop());
    }

    function destroy() {
        stop();
        audio.removeEventListener('ended', onEnded);
        audio.removeEventListener('play', onPlay);
        audio.removeEventListener('pause', onPause);
        audio.removeEventListener('timeupdate', onTime);
        audio.removeEventListener('error', onRuntimeError);
        audio.removeEventListener('waiting', onWaiting);
        audio.removeEventListener('playing', clearStall);
        audio.removeEventListener('playing', updatePositionState);
        audio.removeEventListener('pause', clearStall);
        clearStall();
        // 扩展被关掉 / 热重载时，把系统媒体键交还回去，别让它们还指着已经销毁的播放器
        if ('mediaSession' in navigator) {
            for (const action of ['play', 'pause', 'previoustrack', 'nexttrack', 'seekto', 'seekbackward', 'seekforward', 'stop']) {
                try {
                    navigator.mediaSession.setActionHandler(action, null);
                } catch {
                    /* 浏览器不支持这个键 */
                }
            }
            try {
                navigator.mediaSession.metadata = null;
                navigator.mediaSession.playbackState = 'none';
            } catch {
                /* ignore */
            }
        }
        bus.clear();
    }

    applyVolume();

    return {
        bus,
        audio,
        get status() {
            return S.status;
        },
        get track() {
            return S.track;
        },
        get streams() {
            return S.streams;
        },
        get streamIndex() {
            return S.streamIndex;
        },
        get currentStream() {
            return S.streams[S.streamIndex] || null;
        },
        get currentUrl() {
            return S.urls[S.urlIndex] || '';
        },
        get message() {
            return S.message;
        },
        get time() {
            return audio.currentTime || 0;
        },
        get duration() {
            return duration();
        },
        snapshot,
        play,
        stop,
        next,
        prev,
        toggle,
        seek,
        switchStream,
        applyVolume,
        setArtwork,
        fadeOutAndPause,
        cancelFadeOut,
        destroy,
    };
}
