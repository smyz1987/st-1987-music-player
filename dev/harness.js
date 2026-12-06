/**
 * 界面测试页的脚手架：伪造酒馆的全局对象，然后按真实路径加载扩展入口 index.js。
 * 页面底部的按钮可以模拟「打开聊天 / AI 点歌 / 切换开场白 / 手机尺寸」等场景。
 */

import { eventSource, event_types } from '/scripts/events.js';

const logEl = document.getElementById('harness-log');
const stateEl = document.getElementById('harness-state');
const STORE_KEY = 'harness_settings_v1';

// ---- 伪造的酒馆设置存储（存在 localStorage 里，刷新不丢）----
let saved = {};
try {
    saved = JSON.parse(localStorage.getItem(STORE_KEY) || '{}');
} catch {
    saved = {};
}
if (!saved['1987_music_player']) {
    // 第一次打开：预置几首歌，方便直接看效果
    saved['1987_music_player'] = {
        tracks: [
            { id: 't1', title: '七里香', artist: '周杰伦', album: '七里香', duration: 232, platform: 'netease', ids: { netease: { id: '185774' } }, pinned: true, addedAt: Date.now() },
            { id: 't2', title: '晴天', artist: '周杰伦', duration: 269, platform: 'kugou', ids: { kugou: { hash: 'B3A52A7A958BF0AED0EBFBA2E9A818B7', albumId: 966846, audioId: 32100650 } }, addedAt: Date.now() + 1 },
            { id: 't3', title: '起风了', artist: '买辣椒也用券', duration: 325, platform: 'manual', ids: {}, addedAt: Date.now() + 2 },
            { id: 't4', title: '平凡之路<Live>', artist: '朴树', duration: 0, platform: 'manual', ids: {}, exclude: ['Live'], addedAt: Date.now() + 3 },
        ],
    };
}
const save = () => localStorage.setItem(STORE_KEY, JSON.stringify(globalThis.__ST.settings));

const context = {
    chat: [],
    chatMetadata: {},
    saveMetadataDebounced() {},
    eventSource,
    eventTypes: event_types,
};

globalThis.__ST = { settings: saved, save, context };
globalThis.toastr.options = { positionClass: 'toast-bottom-right', timeOut: 4000, preventDuplicates: true };

const log = (msg) => {
    const line = `[${new Date().toLocaleTimeString()}] ${msg}`;
    logEl.textContent = (logEl.textContent + '\n' + line).split('\n').slice(-14).join('\n');
    console.log('[harness]', msg);
};
for (const level of ['error', 'warn']) {
    const orig = console[level].bind(console);
    console[level] = (...args) => {
        log(`${level}: ${args.map((a) => (a instanceof Error ? a.message : typeof a === 'string' ? a : JSON.stringify(a))).join(' ').slice(0, 200)}`);
        orig(...args);
    };
}
window.addEventListener('error', (e) => log(`window.error: ${e.message}`));
window.addEventListener('unhandledrejection', (e) => log(`unhandledrejection: ${e.reason?.message || e.reason}`));

// ---- 场景按钮 ----
const chat = () => context.chat;
const fakeChat = [
    { name: 'Seraphina', is_user: false, mes: '欢迎回来。今晚想听点什么？', swipe_id: 0, swipes: ['欢迎回来。今晚想听点什么？', '（轻轻拨动琴弦）为你准备了一首歌。'] },
    { name: 'User', is_user: true, mes: '放点安静的。' },
    { name: 'Seraphina', is_user: false, mes: '好，那就这首吧。', swipe_id: 0, swipes: ['好，那就这首吧。'] },
];

document.getElementById('h-chat').addEventListener('click', () => {
    context.chat = fakeChat.map((m) => ({ ...m }));
    context.chatMetadata = {};
    eventSource.emit(event_types.CHAT_CHANGED, 'harness-chat');
    log('打开了聊天（3 条消息）');
});
document.getElementById('h-song').addEventListener('click', () => {
    if (!chat().length) document.getElementById('h-chat').click();
    const mes = '那就送你一首吧。\n[点一首歌: 稻香 - 周杰伦]\n希望你喜欢。';
    chat().push({ name: 'Seraphina', is_user: false, mes, swipe_id: 0, swipes: [mes] });
    eventSource.emit(event_types.CHARACTER_MESSAGE_RENDERED, chat().length - 1, { type: 'normal' });
    log('AI 回复了一条带点歌标签的消息');
});
document.getElementById('h-swipe').addEventListener('click', () => {
    if (!chat().length) document.getElementById('h-chat').click();
    const first = chat()[0];
    first.swipe_id = first.swipe_id === 0 ? 1 : 0;
    eventSource.emit(event_types.MESSAGE_SWIPED, 0, first.swipe_id === 1 ? 0 : 1);
    log(`开场白切到了第 ${first.swipe_id + 1} 个`);
});
document.getElementById('h-settings').addEventListener('click', () => document.getElementById('harness-stage').classList.toggle('harness-show-settings'));
document.getElementById('extensionsMenuButton').addEventListener('click', () => {
    document.getElementById('harness-stage').classList.add('harness-show-settings');
    log('打开了扩展设置面板');
});
let light = false;
document.getElementById('h-theme').addEventListener('click', () => {
    light = !light;
    const r = document.documentElement.style;
    if (light) {
        r.setProperty('--SmartThemeBodyColor', '#2b2b2b');
        r.setProperty('--SmartThemeBlurTintColor', 'rgba(240, 238, 232, 0.9)');
        r.setProperty('--SmartThemeChatTintColor', 'rgba(240, 238, 232, 0.9)');
        r.setProperty('--SmartThemeQuoteColor', '#b0557a');
        r.setProperty('--SmartThemeEmColor', '#8a5fbf');
        document.body.style.background = 'linear-gradient(160deg, #efe9df, #e3ddd2)';
    } else {
        r.setProperty('--SmartThemeBodyColor', '#e6e6e6');
        r.setProperty('--SmartThemeBlurTintColor', 'rgba(23, 23, 23, 0.61)');
        r.setProperty('--SmartThemeChatTintColor', 'rgba(23, 23, 23, 0.71)');
        r.setProperty('--SmartThemeQuoteColor', '#85b1ff');
        r.setProperty('--SmartThemeEmColor', '#c9a0ff');
        document.body.style.background = 'linear-gradient(160deg, #1b1b2a, #22223a)';
    }
    log(`酒馆主题色切换为${light ? '浅色' : '深色'}`);
});
document.getElementById('h-mobile').addEventListener('click', () => {
    document.documentElement.style.width = '';
    document.body.style.width = document.body.style.width === '390px' ? '' : '390px';
    log(`页面宽度：${document.body.style.width || '自适应'}`);
});
document.getElementById('h-reset').addEventListener('click', () => {
    localStorage.removeItem(STORE_KEY);
    location.reload();
});

// ---- 状态轮询显示 ----
setInterval(() => {
    const app = globalThis.__1987music;
    if (!app) return;
    const p = app.player;
    stateEl.textContent = `引擎：${app.engine.mode} | 状态：${p.status} | ${p.track ? `${p.track.title} - ${p.track.artist}` : '未播放'} | ${Math.round(p.time)}s / ${Math.round(p.duration)}s | 列表 ${app.store.length} 首`;
}, 400);

// ---- 按酒馆的真实路径加载扩展 ----
try {
    await import(`/scripts/extensions/third-party/${new URLSearchParams(location.search).get('ext') || 'st-1987-music-player'}/index.js`);
    log('扩展入口已加载');
} catch (err) {
    log(`扩展入口加载失败：${err?.message || err}`);
    console.error(err);
}
