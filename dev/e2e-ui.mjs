/**
 * 界面全流程测试（无头 Edge + dev/harness.html）。
 * 走一遍：加载 -> 展开 -> 列表 -> 播放 -> 歌词 -> 搜索 -> 换源 -> 主题 -> 右键菜单 -> 设置面板 -> 手机尺寸，
 * 每一步截图到 dev/shots/，并把控制台错误汇总出来。
 *
 * 用法：node dev/e2e-ui.mjs [out=dev/shots] [base=http://127.0.0.1:18787] [mobile=0]
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch, summarizeProblems } from './cdp.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const arg = (k, d) => process.argv.find((a) => a.startsWith(k + '='))?.slice(k.length + 1) ?? d;
const OUT = path.resolve(arg('out', path.join(here, 'shots')));
const BASE = arg('base', 'http://127.0.0.1:18787');
const MOBILE = arg('mobile', '0') === '1';
const W = MOBILE ? 390 : 1280;
const H = MOBILE ? 844 : 800;
const SFX = MOBILE ? '-m' : '';
const IGNORE = [/favicon/i, /fonts\.googleapis|gstatic|fonts\./i, /ERR_ABORTED/, /net::ERR_NAME_NOT_RESOLVED.*(googleapis|gstatic)/i];

fs.mkdirSync(OUT, { recursive: true });

const { session, pageLog, close } = await launch({ url: `${BASE}/dev/harness.html`, width: W, height: H });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ev = (expression) => session.evaluate(expression, { awaitPromise: false });
const results = [];
const check = (name, ok, detail = '') => {
    results.push({ name, ok });
    console.log(`${ok ? '  ✓' : '  ✗'} ${name}${detail ? '  ' + detail : ''}`);
};

/** 给某个元素拍放大截图。 */
async function shotEl(file, selector, { pad = 14, scale = 2, also = [] } = {}) {
    const rects = await ev(`(() => { const sels = ${JSON.stringify([selector, ...also])}; const rs = sels.map((s) => document.querySelector(s)?.getBoundingClientRect()).filter(Boolean); if (!rs.length) return null; const x1 = Math.min(...rs.map((r) => r.left)) - ${pad}; const y1 = Math.min(...rs.map((r) => r.top)) - ${pad}; const x2 = Math.max(...rs.map((r) => r.right)) + ${pad}; const y2 = Math.max(...rs.map((r) => r.bottom)) + ${pad}; return { x: Math.max(0, x1), y: Math.max(0, y1), width: Math.min(${W}, x2) - Math.max(0, x1), height: Math.min(${H}, y2) - Math.max(0, y1) }; })()`);
    if (!rects) return;
    const r = await session.send('Page.captureScreenshot', { format: 'png', clip: { ...rects, scale } });
    fs.writeFileSync(path.join(OUT, file), Buffer.from(r.data, 'base64'));
}
/** 等元素位置稳定（连续两帧矩形一致）再点；点了没达到期望就再点一次。 */
async function clickStable(selector, expectExpr, { timeout = 4000 } = {}) {
    for (let attempt = 0; attempt < 2; attempt++) {
        let last = null;
        for (let i = 0; i < 12; i++) {
            const box = await ev(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null; const r = el.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)]; })()`);
            if (box && last && box.join() === last.join() && box[2] > 0 && box[3] > 0) break;
            last = box;
            await sleep(80);
        }
        if (!last) throw new Error(`找不到元素：${selector}`);
        await session.mouseClick(last[0] + last[2] / 2, last[1] + last[3] / 2);
        if (!expectExpr) return;
        if (await session.waitFor(expectExpr, { timeout }).catch(() => false)) return;
    }
    throw new Error(`点击 ${selector} 后没有达到期望：${expectExpr}`);
}
async function shotPage(file) {
    const r = await session.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(OUT, file), Buffer.from(r.data, 'base64'));
}

try {
    // ---------- 加载 ----------
    await session.waitFor('document.querySelector("#mp1987-player")', { timeout: 20000, label: '播放器出现' });
    await session.waitFor('window.__1987music?.started', { label: '扩展启动' });
    await session.waitFor('["plugin","direct"].includes(window.__1987music.engine.mode)', { label: '引擎探测' });
    await sleep(700);
    const boot = await ev(`(() => { const app = window.__1987music; const el = document.querySelector('#mp1987-player'); const cs = getComputedStyle(el); const r = el.getBoundingClientRect(); return { mode: app.engine.mode, fixed: cs.position === 'fixed', size: [r.width, r.height].map(Math.round), inView: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.top <= innerHeight, tracks: app.store.length, settings: Boolean(document.querySelector('#mp1987-settings-root .mp1987-setting')) }; })()`);
    check('播放器已挂载（fixed 定位、60×60、在屏幕内）', boot.fixed && boot.size[0] === 60 && boot.inView, JSON.stringify(boot));
    check('设置面板已挂到扩展设置区', boot.settings);
    await shotEl(`01-collapsed${SFX}.png`, '#mp1987-player');

    // ---------- 启动自动播放 ----------
    await session.waitFor('["playing","paused","error"].includes(window.__1987music.player.status)', { timeout: 30000, label: '自动播放有结果' });
    await sleep(2500);
    const playing = await ev(`(() => { const p = window.__1987music.player; return { status: p.status, time: p.time, dur: p.duration, via: p.currentStream ? p.currentStream.source + '/' + p.currentStream.via : '', verified: p.currentStream?.verified, bitrate: p.currentStream?.bitrate }; })()`);
    check('启动后自动播放，进度在走', playing.status === 'playing' && playing.time > 1, JSON.stringify(playing));

    // ---------- 展开 ----------
    await clickStable('#mp1987-cover-wrapper', 'document.querySelector("#mp1987-player").classList.contains("expanded")');
    await sleep(700);
    const exp = await ev(`(() => { const el = document.querySelector('#mp1987-player'); const r = el.getBoundingClientRect(); const btns = [...el.querySelectorAll('.mp1987-controls .mp1987-btn')].map((b) => { const q = b.getBoundingClientRect(); return [q.left, q.right, q.top, q.bottom].map(Math.round); }); const pr = el.querySelector('#mp1987-progress').getBoundingClientRect(); const overlap = Math.max(0, ...btns.map(([l, rr, t, b]) => Math.round(b - pr.top))); return { expanded: el.classList.contains('expanded'), w: Math.round(r.width), inView: r.left >= 0 && r.right <= innerWidth, nBtn: btns.length, overlap, time: el.querySelector('#mp1987-time').textContent, title: el.querySelector('#mp1987-title').textContent, artist: el.querySelector('#mp1987-artist').textContent, bg: getComputedStyle(el.querySelector('.mp1987-cover')).backgroundImage.slice(0, 40) }; })()`);
    check('点击封面展开成 340px 胶囊且不出屏', exp.expanded && exp.w === 340 && exp.inView, JSON.stringify(exp));
    check('控制栏 7 个按钮 + 时间 + 进度条', exp.nBtn === 7 && /\d\d:\d\d \/ \d\d:\d\d/.test(exp.time) && exp.title.length > 0, `${exp.title} - ${exp.artist} ${exp.time}`);
    check('进度条不遮挡控制按钮', exp.overlap <= 1, `overlap=${exp.overlap}px`);
    await shotEl(`02-expanded${SFX}.png`, '#mp1987-player', { pad: 20, scale: 3 });

    // ---------- 列表面板 ----------
    await clickStable('#mp1987-list-btn', 'document.querySelector("#mp1987-playlist-panel").classList.contains("show")');
    await sleep(600);
    const panel = await ev(`(() => { const p = document.querySelector('#mp1987-playlist-panel'); const r = p.getBoundingClientRect(); const el = document.querySelector('#mp1987-player'); return { show: p.classList.contains('show'), inView: r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth, items: p.querySelectorAll('.mp1987-playlist-item').length, up: el.classList.contains('panels-up'), h: Math.round(r.height), tab: p.querySelector('.mp1987-tab.active')?.dataset.tab }; })()`);
    check('列表面板打开、完整落在屏幕内、方向自动', panel.show && panel.inView && panel.tab === 'list', JSON.stringify(panel));
    await shotEl(`03-list${SFX}.png`, '#mp1987-playlist-panel', { also: ['#mp1987-player'] });

    // 过滤
    await session.clickSelector('#mp1987-filter');
    await session.type('周杰伦');
    await sleep(250);
    const filtered = await ev(`(() => ({ items: document.querySelectorAll('#mp1987-playlist-list .mp1987-playlist-item').length, count: document.querySelector('#mp1987-count').textContent }))()`);
    check('列表过滤', filtered.items === 2, JSON.stringify(filtered));
    await ev(`(() => { const f = document.querySelector('#mp1987-filter'); f.value = ''; f.dispatchEvent(new Event('input', { bubbles: true })); })()`);

    // 点第 2 首播放（VIP 歌：酷狗只有试听 -> 自动换酷我完整版）
    await session.evaluate(`document.querySelectorAll('#mp1987-playlist-list .mp1987-playlist-item')[1].click()`);
    await session.waitFor('window.__1987music.player.status === "playing" && window.__1987music.player.track.title === "晴天"', { timeout: 40000, label: '切到《晴天》并播放' });
    await sleep(2500);
    const qing = await ev(`(() => { const p = window.__1987music.player; return { time: p.time, via: p.currentStream?.source + '/' + p.currentStream.via, trial: p.currentStream?.trial, br: p.currentStream?.bitrate, total: p.currentStream?.total, n: p.streams.length, all: p.streams.map((s) => s.source + ':' + (s.trial ? 'trial' : 'full') + ':' + (s.verified ? 'v' : '?')).join(',') }; })()`);
    check('《晴天》自动换到完整版', qing.time > 1 && qing.trial === false, JSON.stringify(qing));

    // 删除一首
    await ev(`(() => { const rows = document.querySelectorAll('#mp1987-playlist-list .mp1987-playlist-item'); rows[rows.length - 1].querySelector('.mp1987-pl-del').click(); })()`);
    await sleep(200);
    const afterDel = await ev(`(() => ({ n: window.__1987music.store.length, items: document.querySelectorAll('#mp1987-playlist-list .mp1987-playlist-item').length }))()`);
    check('删除一首', afterDel.n === boot.tracks - 1 && afterDel.items === boot.tracks - 1, JSON.stringify(afterDel));

    // 「歌名+歌手」添加
    await session.clickSelector('#mp1987-add-input');
    await session.type('稻香+周杰伦\n夜曲 - 周杰伦');
    await session.clickSelector('#mp1987-add-btn');
    await sleep(500);
    const added = await ev(`(() => ({ n: window.__1987music.store.length, last: window.__1987music.store.all.slice(-2).map((t) => t.title + '|' + t.artist) }))()`);
    check('「歌名+歌手」「歌名 - 歌手」各加一首', added.n === boot.tracks + 1, JSON.stringify(added));

    // ---------- 歌词 ----------
    await session.clickSelector('#mp1987-lyrics-btn');
    await sleep(600);
    await session.waitFor('document.querySelectorAll("#mp1987-lyrics-content .mp1987-lyrics-line").length > 0', { timeout: 20000, label: '歌词出来' });
    await sleep(1500);
    const lrc = await ev(`(() => { const lines = document.querySelectorAll('#mp1987-lyrics-content .mp1987-lyrics-line'); const active = document.querySelector('#mp1987-lyrics-content .mp1987-lyrics-line.active'); const pl = document.querySelector('#mp1987-lyrics-panel').getBoundingClientRect(); const pp = document.querySelector('#mp1987-playlist-panel').getBoundingClientRect(); return { n: lines.length, hasActive: Boolean(active), activeText: active?.textContent.slice(0, 30), belowPlayer: pl.bottom <= pp.top + 1, inView: pp.bottom <= innerHeight, src: window.__1987music.lyrics.state.source }; })()`);
    check('歌词面板有词并跟着滚动', lrc.n > 5 && lrc.hasActive && lrc.inView, JSON.stringify(lrc));
    await shotEl(`04-lyrics${SFX}.png`, '#mp1987-playlist-panel', { also: ['#mp1987-lyrics-panel', '#mp1987-player'] });

    // 收起后显示悬浮歌词
    await clickStable('#mp1987-list-btn', '!document.querySelector("#mp1987-playlist-panel").classList.contains("show")');
    await clickStable('#mp1987-cover-wrapper', '!document.querySelector("#mp1987-player").classList.contains("expanded")');
    await session.waitFor('Number(getComputedStyle(document.querySelector("#mp1987-float-lyrics")).opacity) >= 0.95', { timeout: 4000, label: '悬浮歌词淡入' }).catch(() => {});
    const float = await ev(`(() => { const f = document.querySelector('#mp1987-float-lyrics'); const cs = getComputedStyle(f); const r = f.getBoundingClientRect(); return { opacity: cs.opacity, text: f.textContent.slice(0, 30), chars: f.querySelectorAll('.mp1987-pv-char').length, inView: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight }; })()`);
    check('收起后悬浮歌词出现', Number(float.opacity) > 0.5 && float.chars > 0 && float.inView, JSON.stringify(float));
    await shotEl(`05-floating-lyrics${SFX}.png`, '#mp1987-player', { also: ['#mp1987-float-lyrics'], pad: 24, scale: 3 });
    await clickStable('#mp1987-cover-wrapper', 'document.querySelector("#mp1987-player").classList.contains("expanded")');
    await sleep(700);
    await clickStable('#mp1987-list-btn', 'document.querySelector("#mp1987-playlist-panel").classList.contains("show")');
    await sleep(500);

    // ---------- 搜索 ----------
    await session.clickSelector('.mp1987-tab[data-tab="search"]');
    await sleep(200);
    await session.clickSelector('#mp1987-search-input');
    await session.type('起风了 买辣椒也用券');
    await session.key('Enter', { keyCode: 13 });
    await session.waitFor('document.querySelectorAll("#mp1987-search-list .mp1987-result").length > 0', { timeout: 30000, label: '搜索结果' });
    const search = await ev(`(() => { const groups = [...document.querySelectorAll('#mp1987-search-list .mp1987-group-head')].map((g) => g.firstChild.textContent.trim()); return { n: document.querySelectorAll('#mp1987-search-list .mp1987-result').length, groups, chips: document.querySelectorAll('#mp1987-search-chips .mp1987-chip').length }; })()`);
    check('跨平台搜索有结果', search.n > 0 && search.groups.length >= 2, JSON.stringify(search));
    await shotEl(`06-search${SFX}.png`, '#mp1987-playlist-panel', { also: ['#mp1987-player'] });
    // 用平台筛选
    await ev(`document.querySelector('#mp1987-search-chips .mp1987-chip[data-p]:not([data-p=""])')?.click()`);
    await sleep(200);
    const chip = await ev(`(() => ({ groups: [...document.querySelectorAll('#mp1987-search-list .mp1987-group-head')].map((g) => g.firstChild.textContent.trim()) }))()`);
    check('平台筛选生效', chip.groups.length === 1, JSON.stringify(chip));
    // 点 + 加入列表
    const beforeAdd = await ev('window.__1987music.store.length');
    await ev(`document.querySelector('#mp1987-search-list .mp1987-result-add:not(.added)').click()`);
    await sleep(250);
    const afterAdd = await ev('window.__1987music.store.length');
    check('搜索结果加入列表', afterAdd === beforeAdd + 1, `${beforeAdd} -> ${afterAdd}`);

    // ---------- 换源 ----------
    await ev(`window.__1987music.panels.swapFor(window.__1987music.store.all.find((t) => t.title === '晴天'))`);
    await session.waitFor('document.querySelectorAll("#mp1987-swap-list .mp1987-cand").length > 0', { timeout: 30000, label: '换源候选' });
    const swap = await ev(`(() => ({ cands: document.querySelectorAll('#mp1987-swap-list .mp1987-cand').length, streams: document.querySelectorAll('#mp1987-swap-list .mp1987-stream').length, current: document.querySelectorAll('#mp1987-swap-list .mp1987-tag').length, head: document.querySelector('.mp1987-swap-title')?.textContent }))()`);
    check('换源面板列出各平台候选', swap.cands > 0, JSON.stringify(swap));
    await shotEl(`07-swap${SFX}.png`, '#mp1987-playlist-panel', { also: ['#mp1987-player'] });

    // ---------- 主题滚轮 ----------
    await session.clickSelector('#mp1987-theme-btn');
    await sleep(600);
    const wheel = await ev(`(() => { const t = document.querySelector('#mp1987-theme-panel'); const r = t.getBoundingClientRect(); return { show: t.classList.contains('show'), n: t.querySelectorAll('.mp1987-theme-item').length, inView: r.left >= 0 && r.right <= innerWidth && r.top >= 0, active: t.querySelector('.mp1987-theme-item.active')?.textContent }; })()`);
    check('主题滚轮打开', wheel.show && wheel.n === 9 && wheel.inView, JSON.stringify(wheel));
    await shotEl(`08-theme${SFX}.png`, '#mp1987-theme-panel', { also: ['#mp1987-player'], scale: 3 });
    await ev(`[...document.querySelectorAll('.mp1987-theme-item')].find((i) => i.dataset.theme === 'centuryend').click()`);
    await sleep(500);
    const theme = await ev(`(() => ({ cls: document.querySelector('#mp1987-player').className, saved: window.__1987music.settings.state.theme }))()`);
    check('切换主题', theme.cls.includes('theme-centuryend') && theme.saved === 'centuryend', JSON.stringify(theme));

    // ---------- 右键菜单 ----------
    await ev(`(() => { const el = document.querySelector('#mp1987-info'); el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 700, clientY: 640 })); })()`);
    await sleep(300);
    const menu = await ev(`(() => { const m = document.querySelector('.mp1987-menu'); if (!m) return null; const r = m.getBoundingClientRect(); return { items: [...m.querySelectorAll('.mp1987-menu-item')].map((b) => b.textContent.trim()), inView: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight, themed: m.className }; })()`);
    check('右键快捷菜单', Boolean(menu) && menu.items.length >= 4 && menu.inView, JSON.stringify(menu));
    await shotPage(`09-menu${SFX}.png`);
    await session.key('Escape', { keyCode: 27 });

    // ---------- 导入链接（网易云单曲，快） ----------
    await ev(`document.querySelector('.mp1987-tab[data-tab="list"]').click()`);
    // 先把《晴天》删掉，再导入网易云的《晴天》单曲链接，验证能加回来
    await ev(`(() => { const app = window.__1987music; app.store.remove(app.store.all.filter((t) => t.title === '晴天').map((t) => t.id)); })()`);
    await sleep(200);
    const nAfterRemove = await ev('window.__1987music.store.length');
    await clickStable('#mp1987-add-input', 'document.activeElement && document.activeElement.id === "mp1987-add-input"');
    await session.type('https://music.163.com/song?id=186016');
    await session.key('Enter', { keyCode: 13 });
    await session.waitFor('!document.querySelector("#mp1987-playlist-panel").classList.contains("busy") && window.__1987music.store.length === ' + (nAfterRemove + 1), { timeout: 30000, label: '链接导入' }).catch(async (err) => { throw new Error(err.message + ' toasts=' + JSON.stringify(await ev(`[...document.querySelectorAll('#toast-container .toast-message')].map((t) => t.textContent)`))); });
    await sleep(300);
    const imp = await ev(`(() => { const t = window.__1987music.store.all.slice(-1)[0]; return { title: t.title, platform: t.platform, ids: JSON.stringify(t.ids) }; })()`);
    check('粘贴网易云单曲链接自动导入', imp.platform === 'netease', JSON.stringify(imp));

    // ---------- 设置面板 ----------
    await session.clickSelector('#h-settings');
    await sleep(400);
    const setting = await ev(`(() => { const root = document.querySelector('#mp1987-settings-root'); const r = root.getBoundingClientRect(); return { cards: root.querySelectorAll('.mp1987-set-card').length, badge: root.querySelector('.mp1987-badge')?.textContent, sources: root.querySelectorAll('.mp1987-src').length, inView: r.width > 300 && r.right <= innerWidth + 1 }; })()`);
    check('设置面板渲染（8 张卡片、8 个音源、已连接插件）', setting.cards === 8 && setting.sources === 8 && /已连接/.test(setting.badge), JSON.stringify(setting));
    await shotEl(`10-settings${SFX}.png`, '#extensions_settings2', { pad: 6, scale: 1.5 });
    // 关一个音源
    await ev(`document.querySelector('#mp1987-settings-root input[data-src-toggle="gdstudio"]').click()`);
    await sleep(300);
    const srcToggled = await ev(`(() => ({ sources: window.__1987music.settings.state.sources }))()`);
    check('设置里关掉一个音源', !srcToggled.sources.includes('gdstudio'), JSON.stringify(srcToggled));
    await ev(`document.querySelector('#mp1987-settings-root input[data-src-toggle="gdstudio"]').click()`);
    await session.clickSelector('#h-settings');

    // ---------- 聊天联动：点歌 ----------
    await session.clickSelector('#h-chat');
    await sleep(900);
    await session.clickSelector('#h-song');
    await sleep(3200);
    const songReq = await ev(`(() => { const t = window.__1987music.store.all.find((x) => x.title === '稻香' && x.artist === '周杰伦'); return { n: window.__1987music.store.length, found: Boolean(t) }; })()`);
    check('AI 回复里的 [点一首歌: 稻香 - 周杰伦] 自动加入列表', songReq.found, JSON.stringify(songReq));

    // 绑定开场白
    await ev(`(() => { const app = window.__1987music; app.chat.bindOpening(app.store.all.find((t) => t.title === '晴天').id); })()`);
    await session.clickSelector('#h-swipe');
    await sleep(1500);
    const swipe = await ev(`(() => { const app = window.__1987music; return { swipe: app.chat.currentSwipe(), status: app.player.status, title: app.player.track?.title }; })()`);
    check('切换开场白（未绑定的那个）不打断播放', swipe.status === 'playing', JSON.stringify(swipe));
    await session.clickSelector('#h-swipe');
    await sleep(1200);
    const swipe2 = await ev(`(() => { const app = window.__1987music; return { swipe: app.chat.currentSwipe(), title: app.player.track?.title, status: app.player.status }; })()`);
    check('滑回绑定的开场白 -> 播放绑定的《晴天》', swipe2.swipe === 0 && swipe2.title === '晴天', JSON.stringify(swipe2));

    // ---------- 播放控制 ----------
    await session.waitFor('window.__1987music.player.status === "playing" && window.__1987music.player.time > 1', { timeout: 30000, label: '绑定的新歌开始播放' });
    await ev(`window.__1987music.player.seek(60)`);
    await sleep(600);
    const seeked = await ev('window.__1987music.player.time');
    check('拖动进度（seek 到 60 秒）', seeked > 55 && seeked < 75, `time=${seeked.toFixed(1)}`);
    await session.clickSelector('#mp1987-play');
    await sleep(400);
    const paused = await ev('window.__1987music.player.status');
    check('点播放键暂停', paused === 'paused', paused);
    await session.clickSelector('#mp1987-next');
    await session.waitFor('window.__1987music.player.status === "playing"', { timeout: 30000, label: '下一首' });
    const nextT = await ev('(() => { const p = window.__1987music.player; return { title: p.track.title, playing: p.status }; })()');
    check('下一首', nextT.playing === 'playing', JSON.stringify(nextT));
    // 音量
    await ev(`(() => { const v = document.querySelector('#mp1987-volume-inline'); v.value = '35'; v.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await sleep(150);
    const vol = await ev(`(() => ({ v: window.__1987music.player.audio.volume, saved: window.__1987music.settings.state.volume }))()`);
    check('音量条生效', Math.abs(vol.v - 0.35) < 0.01 && Math.abs(vol.saved - 0.35) < 0.01, JSON.stringify(vol));

    // ---------- 拖动播放器 ----------
    const before = await ev(`(() => { const r = document.querySelector('#mp1987-player').getBoundingClientRect(); return { x: r.left, y: r.top, right: r.right }; })()`);
    // 往左上拖（手机屏幕窄，拖的距离按剩余空间缩小）；按住的是胶囊中段，避开封面
    const grabX = before.x + Math.min(100, (before.right - before.x) / 2);
    const grabY = before.y + 20;
    const dx = -Math.max(30, Math.min(360, grabX - 12));
    const dy = -Math.max(30, Math.min(150, grabY - 12));
    await session.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: grabX, y: grabY, button: 'none', buttons: 0, pointerType: 'mouse' });
    await session.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: grabX, y: grabY, button: 'left', buttons: 1, clickCount: 1, pointerType: 'mouse' });
    for (let i = 1; i <= 6; i++) {
        await session.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: grabX + (dx * i) / 6, y: grabY + (dy * i) / 6, button: 'left', buttons: 1, pointerType: 'mouse' });
        await sleep(30);
    }
    await session.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: grabX + dx, y: grabY + dy, button: 'left', buttons: 0, clickCount: 1, pointerType: 'mouse' });
    await sleep(500);
    const after = await ev(`(() => { const el = document.querySelector('#mp1987-player'); const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, expanded: el.classList.contains('expanded'), pos: window.__1987music.settings.state.pos }; })()`);
    const sameSide = after.pos?.side === 'right';
    const movedX = sameSide ? after.x - (before.x + 60 - 340) : after.x - before.x;
    const inView = after.x >= -1 && after.x + 340 <= W + 1;
    // 窄屏上横向会被夹在屏幕里，所以只要求：纵向拖到位、横向要么拖到位要么贴边不出屏
    check('按住信息栏拖动播放器，位置被记住', (Math.abs(movedX - dx) < 12 || inView) && Math.abs(after.y - (before.y + dy)) < 12 && after.expanded && after.pos, JSON.stringify({ before, after, dx, dy }));

    // ---------- 最终整页截图 ----------
    await session.clickSelector('#mp1987-list-btn');
    await sleep(500);
    await shotPage(`11-final${SFX}.png`);
} catch (err) {
    console.log('TEST ERROR:', err.message);
    await shotPage(`99-error${SFX}.png`).catch(() => {});
}

const problems = summarizeProblems(pageLog, { ignore: IGNORE });
const passed = results.filter((r) => r.ok).length;
console.log(`\n${passed}/${results.length} 项通过；控制台问题 ${problems.length} 条`);
for (const p of [...new Set(problems)]) console.log('  -', p);
await close();
process.exit(problems.length || passed !== results.length ? 1 : 0);
