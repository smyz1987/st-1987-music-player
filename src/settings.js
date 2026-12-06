/**
 * 1987音乐播放器 —— 设置存储。
 * 所有数据存在酒馆的 extension_settings['1987_music_player'] 里（跟随 settings.json 备份）。
 */

import { SETTINGS_KEY, SOURCE_INFO, THEMES } from './constants.js';

const THEME_IDS = THEMES.map((t) => t.id);

export const DEFAULT_LYRIC = Object.freeze({ enabled: false, position: 'right', theme: 'light', showTranslation: true, offset: 0, fontSize: 14, lineGap: 1.3 });
export const DEFAULT_PLAYBACK = Object.freeze({
    autoplayOnStart: true,
    resumePosition: false,
    skipTrial: false,
    autoSkipFailed: true,
    alwaysProxy: false,
});
export const DEFAULT_CHAT = Object.freeze({ enabled: true, autoplay: true, scanUser: false, pattern: '', smartPick: false, smartPickGap: 3 });

export function defaultSettings() {
    return {
        version: 1,
        tracks: [],
        currentId: '',
        mode: 'repeat_all',
        volume: 0.8,
        muted: false,
        theme: 'dihua',
        expanded: false,
        showPlayer: true,
        /** 直连模式的提示条被手动关掉后不再打扰。 */
        modeHintDismissed: false,
        /** 播放器位置 {left?, top?, right?}（px）；null = 用默认位置。 */
        pos: null,
        /** 断点：{id, time}。开了「接着上次位置播放」时用。 */
        resume: null,
        /** 最近播放：[{id, title, artist, at}]，最新的在前。 */
        history: [],
        /** 搜索历史（最近 10 个关键词）。 */
        searchHistory: [],
        lyric: { ...DEFAULT_LYRIC },
        playback: { ...DEFAULT_PLAYBACK },
        sources: SOURCE_INFO.map((s) => s.id),
        customSources: [],
        chat: { ...DEFAULT_CHAT },
    };
}

/** 用默认值补全缺失字段；类型不对的也回落到默认值。数组整体采用保存的值。 */
function mergeDefaults(base, saved) {
    if (Array.isArray(base)) return Array.isArray(saved) ? saved : base.slice();
    if (base !== null && typeof base === 'object') {
        const out = {};
        for (const key of Object.keys(base)) out[key] = mergeDefaults(base[key], saved?.[key]);
        return out;
    }
    if (saved === undefined || saved === null || typeof saved !== typeof base) return base;
    return saved;
}

function sanitize(state) {
    if (!Array.isArray(state.tracks)) state.tracks = [];
    if (!THEME_IDS.includes(state.theme)) state.theme = 'dihua';
    if (!Array.isArray(state.sources) || state.sources.length === 0) state.sources = SOURCE_INFO.map((s) => s.id);
    if (!Array.isArray(state.customSources)) state.customSources = [];
    state.history = (Array.isArray(state.history) ? state.history : []).filter((h) => h && h.id).slice(0, 50);
    state.searchHistory = (Array.isArray(state.searchHistory) ? state.searchHistory : []).filter((s) => typeof s === 'string' && s.trim()).slice(0, 10);
    const offset = Number(state.lyric?.offset);
    state.lyric.offset = Number.isFinite(offset) ? Math.max(-10, Math.min(10, offset)) : 0;
    const fontSize = Number(state.lyric?.fontSize);
    state.lyric.fontSize = Number.isFinite(fontSize) ? Math.max(12, Math.min(20, Math.round(fontSize))) : 14;
    const lineGap = Number(state.lyric?.lineGap);
    state.lyric.lineGap = Number.isFinite(lineGap) ? Math.max(1, Math.min(2, Math.round(lineGap * 10) / 10)) : 1.3;
    const smartGap = Number(state.chat?.smartPickGap);
    state.chat.smartPickGap = Number.isFinite(smartGap) ? Math.max(0, Math.min(60, Math.round(smartGap))) : 3;
    state.modeHintDismissed = Boolean(state.modeHintDismissed);
    return state;
}

/**
 * @param {object} host
 * @param {object} host.settings        extension_settings
 * @param {() => void} host.saveSettings 保存（防抖过的 saveSettingsDebounced）
 */
export function createSettings(host) {
    if (!host.settings || typeof host.settings !== 'object') throw new Error('host.settings 缺失');
    let state = sanitize(mergeDefaults(defaultSettings(), host.settings[SETTINGS_KEY]));
    host.settings[SETTINGS_KEY] = state;

    return {
        /** 直接读写，改完调 save()。 */
        get state() {
            return state;
        },
        save() {
            try {
                host.saveSettings();
            } catch (err) {
                console.error('[1987music] 保存设置失败', err);
            }
        },
        /** 整份替换（导入数据时用）。 */
        replace(next) {
            state = sanitize(mergeDefaults(defaultSettings(), next));
            host.settings[SETTINGS_KEY] = state;
            this.save();
        },
        reset() {
            this.replace(defaultSettings());
        },
    };
}
