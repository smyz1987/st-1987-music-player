/**
 * 界面冒烟测试：无头 Edge 打开 dev/harness.html，确认扩展能加载、能出界面，并截图。
 * 用法：node dev/smoke-ui.mjs [out=截图目录] [w=1280] [h=800] [mobile=0]
 */

import path from 'node:path';
import { launch, summarizeProblems } from './cdp.mjs';

const arg = (k, d) => process.argv.find((a) => a.startsWith(k + '='))?.slice(k.length + 1) ?? d;
const OUT = path.resolve(arg('out', 'dev/shots'));
const BASE = arg('base', 'http://127.0.0.1:18787');
const W = Number(arg('w', 1280));
const H = Number(arg('h', 800));
const SUFFIX = arg('suffix', W < 600 ? '-mobile' : '');

const { session, pageLog, close } = await launch({ url: `${BASE}/dev/harness.html`, width: W, height: H });
const problems = [];
try {
    await session.waitFor('document.querySelector("#mp1987-player")', { timeout: 20000, label: '播放器出现' });
    await session.waitFor('window.__1987music && window.__1987music.started', { timeout: 10000, label: '扩展启动' });
    await session.waitFor('window.__1987music.engine.mode === "plugin" || window.__1987music.engine.mode === "direct"', { timeout: 15000, label: '引擎探测' });
    await new Promise((r) => setTimeout(r, 600));
    const info = await session.evaluate(`(() => { const app = window.__1987music; const el = document.querySelector('#mp1987-player'); const cs = getComputedStyle(el); const r = el.getBoundingClientRect(); return { mode: app.engine.mode, cls: el.className, rect: [r.x, r.y, r.width, r.height].map(Math.round), pos: cs.position, tracks: app.store.length, status: app.player.status, settings: Boolean(document.querySelector('#mp1987-settings-root')) }; })()`, { awaitPromise: false });
    console.log('info:', JSON.stringify(info));
    await session.screenshot(path.join(OUT, `00-collapsed${SUFFIX}.png`));

    // 展开
    await session.clickSelector('#mp1987-player .mp1987-cover-wrapper');
    await new Promise((r) => setTimeout(r, 700));
    const expanded = await session.evaluate(`(() => { const el = document.querySelector('#mp1987-player'); const r = el.getBoundingClientRect(); return { cls: el.className, rect: [r.x, r.y, r.width, r.height].map(Math.round) }; })()`, { awaitPromise: false });
    console.log('expanded:', JSON.stringify(expanded));
    await session.screenshot(path.join(OUT, `01-expanded${SUFFIX}.png`));

    // 打开列表面板
    await session.clickSelector('#mp1987-list-btn');
    await new Promise((r) => setTimeout(r, 600));
    const panel = await session.evaluate(`(() => { const p = document.querySelector('#mp1987-playlist-panel'); const r = p.getBoundingClientRect(); return { show: p.classList.contains('show'), rect: [r.x, r.y, r.width, r.height].map(Math.round), items: p.querySelectorAll('.mp1987-playlist-item').length, up: document.querySelector('#mp1987-player').classList.contains('panels-up') }; })()`, { awaitPromise: false });
    console.log('panel:', JSON.stringify(panel));
    await session.screenshot(path.join(OUT, `02-list${SUFFIX}.png`));
} catch (err) {
    problems.push(`TEST ERROR: ${err.message}`);
    await session.screenshot(path.join(OUT, `99-error${SUFFIX}.png`)).catch(() => {});
} finally {
    problems.push(...summarizeProblems(pageLog, { ignore: [/favicon/i, /fonts\.googleapis|gstatic/i, /ERR_ABORTED.*\.(woff|ttf|map)/i] }));
    console.log(`\n${problems.length ? '问题：' : '控制台干净。'}`);
    for (const p of [...new Set(problems)]) console.log('  -', p);
    await close();
    process.exit(problems.length ? 1 : 0);
}
