/**
 * 「没装服务端插件」时的直连降级流程测试（无头 Edge）。
 * 需要另开一个不挂插件的开发服务器：PORT=18789 NO_PLUGIN=1 node dev/server.mjs
 * 用法：node dev/e2e-direct.mjs [base=http://127.0.0.1:18789]
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch, summarizeProblems } from './cdp.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const arg = (k, d) => process.argv.find((a) => a.startsWith(k + '='))?.slice(k.length + 1) ?? d;
const BASE = arg('base', 'http://127.0.0.1:18789');
const OUT = path.resolve(arg('out', path.join(here, 'shots')));

const { session, pageLog, close } = await launch({ url: `${BASE}/dev/harness.html`, width: 1280, height: 800 });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ev = (expression) => session.evaluate(expression, { awaitPromise: false });
const results = [];
const check = (name, ok, detail = '') => {
    results.push({ name, ok });
    console.log(`${ok ? '  ✓' : '  ✗'} ${name}${detail ? '  ' + detail : ''}`);
};

try {
    await session.waitFor('window.__1987music?.started', { timeout: 20000, label: '扩展启动' });
    await session.waitFor('window.__1987music.engine.mode === "direct"', { timeout: 15000, label: '探测为直连模式' });
    await sleep(500);
    check('没有插件 -> 自动进入直连模式', true);

    // 启动自动播放：网易云 id 走公共音源
    await session.waitFor('["playing", "paused", "error"].includes(window.__1987music.player.status)', { timeout: 40000, label: '自动播放有结果' });
    await sleep(2500);
    const playing = await ev(`(() => { const p = window.__1987music.player; return { status: p.status, time: p.time, via: p.currentStream?.via, verified: p.currentStream?.verified, br: p.currentStream?.bitrate }; })()`);
    check('直连模式能播（公共音源取流）', playing.status === 'playing' && playing.time > 1, JSON.stringify(playing));

    // 展开 + 列表：应该有「没装插件」的提醒
    await ev(`document.querySelector('#mp1987-cover-wrapper').click()`);
    await sleep(700);
    await ev(`document.querySelector('#mp1987-list-btn').click()`);
    await sleep(600);
    const hint = await ev(`(() => { const h = document.querySelector('#mp1987-mode-hint'); return { hidden: h.hidden, text: h.textContent.slice(0, 40) }; })()`);
    check('列表里提示直连模式（可关闭）', hint.hidden === false && /直连模式/.test(hint.text) && /装插件/.test(hint.text), JSON.stringify(hint));
    const r = await session.send('Page.captureScreenshot', { format: 'png', clip: { x: 640, y: 300, width: 380, height: 410, scale: 2 } });
    fs.mkdirSync(OUT, { recursive: true });
    fs.writeFileSync(path.join(OUT, '20-direct-list.png'), Buffer.from(r.data, 'base64'));

    // 搜索：只有网易云（+ JOOX）
    await ev(`document.querySelector('.mp1987-tab[data-tab="search"]').click()`);
    await sleep(200);
    await ev(`(() => { const i = document.querySelector('#mp1987-search-input'); i.focus(); })()`);
    await session.type('七里香 周杰伦');
    await session.key('Enter', { keyCode: 13 });
    await session.waitFor('document.querySelectorAll("#mp1987-search-list .mp1987-result").length > 0', { timeout: 30000, label: '搜索结果' });
    const search = await ev(`(() => ({ groups: [...document.querySelectorAll('#mp1987-search-list .mp1987-group-head')].map((g) => g.firstChild.textContent.trim()), n: document.querySelectorAll('#mp1987-search-list .mp1987-result').length }))()`);
    check('直连搜索有网易云结果', search.groups.includes('网易云'), JSON.stringify(search));

    // 导入网易云单曲链接（直连模式支持）
    await ev(`document.querySelector('.mp1987-tab[data-tab="list"]').click()`);
    const before = await ev('window.__1987music.store.length');
    await ev(`(() => { const app = window.__1987music; app.store.remove(app.store.all.filter((t) => t.title === '晴天').map((t) => t.id)); })()`);
    await sleep(200);
    await ev(`(() => { const i = document.querySelector('#mp1987-add-input'); i.focus(); })()`);
    await session.type('https://music.163.com/song?id=186016');
    await session.key('Enter', { keyCode: 13 });
    await session.waitFor(`!document.querySelector('#mp1987-playlist-panel').classList.contains('busy')`, { timeout: 40000, label: '导入完成' });
    await sleep(400);
    const imp = await ev(`(() => { const t = window.__1987music.store.all.slice(-1)[0]; return { n: window.__1987music.store.length, title: t?.title, platform: t?.platform, toasts: [...document.querySelectorAll('#toast-container .toast-message')].map((x) => x.textContent) }; })()`);
    check('直连模式能导入网易云单曲链接', imp.title === '晴天' && imp.platform === 'netease', JSON.stringify(imp));

    // 酷狗链接：应该给出「需要装插件」的明确提示
    await ev(`(() => { const i = document.querySelector('#mp1987-add-input'); i.focus(); })()`);
    await session.type('https://t1.kugou.com/vKWL80G8V3');
    await session.key('Enter', { keyCode: 13 });
    await session.waitFor(`[...document.querySelectorAll('#toast-container .toast-message')].some((x) => /服务端插件/.test(x.textContent))`, { timeout: 15000, label: '提示装插件' });
    const toast = await ev(`[...document.querySelectorAll('#toast-container .toast-message')].map((x) => x.textContent).find((x) => /服务端插件/.test(x))`);
    check('酷狗链接给出「需要服务端插件」的提示', /需要服务端插件/.test(toast) && /安装说明/.test(toast), String(toast).slice(0, 60));

    // 歌词
    await ev(`document.querySelector('#mp1987-list-btn').click()`);
    await ev(`document.querySelector('#mp1987-lyrics-btn').click()`);
    await session.waitFor('document.querySelectorAll("#mp1987-lyrics-content .mp1987-lyrics-line").length > 0', { timeout: 20000, label: '歌词' });
    const lrc = await ev(`(() => ({ n: document.querySelectorAll('#mp1987-lyrics-content .mp1987-lyrics-line').length, src: window.__1987music.lyrics.state.source }))()`);
    check('直连模式有歌词', lrc.n > 5, JSON.stringify(lrc));

    // 设置面板的徽标
    await ev(`document.querySelector('#h-settings').click()`);
    await sleep(300);
    const badge = await ev(`document.querySelector('#mp1987-settings-root .mp1987-badge')?.textContent`);
    check('设置面板显示「没装服务端插件」+ 安装步骤', /没装服务端插件/.test(badge || '') && Boolean(await ev(`document.querySelector('.mp1987-install')`)), badge);
} catch (err) {
    console.log('TEST ERROR:', err.message);
    await session.screenshot(path.join(OUT, '99-direct-error.png')).catch(() => {});
}

// 直连模式下扩展会主动探测 /status 看插件在不在，404 是预期结果；浏览器会把它记成一条网络错误
const problems = summarizeProblems(pageLog, { ignore: [/favicon/i, /fonts\./i, /ERR_ABORTED/, /\/api\/plugins\/1987-music\/status/, /net::ERR_FAILED/] });
const passed = results.filter((r) => r.ok).length;
console.log(`\n${passed}/${results.length} 项通过；控制台问题 ${problems.length} 条`);
for (const p of [...new Set(problems)]) console.log('  -', p);
await close();
process.exit(problems.length || passed !== results.length ? 1 : 0);
