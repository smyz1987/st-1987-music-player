/**
 * 在「真实的酒馆」里做验证，但不往酒馆的安装目录里写任何东西。
 *
 * 做法是搭一个一次性的影子实例（目录在酒馆仓库之外）：
 *   st-shadow/
 *     server.js / package.json   从酒馆复制
 *     config.yaml                自己写的最小配置（独立端口、独立数据目录）
 *     public/                    从酒馆复制（不含已安装的第三方扩展）
 *     src/ default/ node_modules/  指向酒馆目录的连接（只读使用）
 *     plugins/1987-music         指向本仓库 server/1987-music 的连接
 *     data/default-user/…        空的数据目录，酒馆第一次启动时自己填
 * 然后用 node --preserve-symlinks 启动它，再用无头 Edge 打开做检查。
 *
 * 用法：node dev/e2e-st.mjs [keep=0] [withUserExt=0] [local=0]
 *   keep=1        测完不关酒馆（方便手动再看）
 *   withUserExt=1 把你已安装的第三方扩展也复制进来，看会不会互相打架
 *   local=1       按「仅本用户」的方式装（data/<用户>/extensions/），而不是全局目录
 */

import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { launch, summarizeProblems } from './cdp.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..');
const arg = (k, d) => (process.argv.find((a) => a.startsWith(k + '='))?.slice(k.length + 1) ?? d);
const ST_ROOT = (process.env.ST_ROOT || 'D:/SillyTavern/app').replace(/\\/g, '/');
const SHADOW = path.resolve(arg('shadow', 'D:/yiyou/酒馆/.gomorrah-dev/st-shadow'));
const PORT = Number(arg('port', 18788));
const KEEP = arg('keep', '0') === '1';
const WITH_USER_EXT = arg('withUserExt', '0') === '1';
const LOCAL = arg('local', '0') === '1';
const EXT_NAME = 'st-1987-music-player';
const OUT = path.join(here, 'shots-st');

const log = (...a) => console.log('[shadow]', ...a);
const isLink = (p) => {
    try {
        return fs.lstatSync(p).isSymbolicLink();
    } catch {
        return false;
    }
};

/** 连接只删链接本身，绝不递归进去。 */
function removeLink(p) {
    if (!isLink(p)) return;
    fs.rmdirSync(p);
}

// ---------------------------------------------------------------------------
// 搭影子实例
// ---------------------------------------------------------------------------

function setup() {
    fs.mkdirSync(SHADOW, { recursive: true });
    const links = [
        ['src', path.join(ST_ROOT, 'src')],
        ['default', path.join(ST_ROOT, 'default')],
        ['node_modules', path.join(ST_ROOT, 'node_modules')],
        [path.join('plugins', '1987-music'), path.join(ROOT, 'server', '1987-music')],
    ];
    for (const [name, target] of links) {
        const link = path.join(SHADOW, name);
        if (isLink(link)) continue;
        if (fs.existsSync(link)) throw new Error(`${link} 已存在但不是连接，为安全起见不覆盖`);
        fs.mkdirSync(path.dirname(link), { recursive: true });
        fs.symlinkSync(target, link, 'junction');
        log('连接', name, '->', target);
    }
    // 根目录下的普通文件（server.js / package.json / webpack.config.js 等）原样复制；
    // config.yaml 用下面自己写的最小配置，不碰酒馆的那份
    for (const entry of fs.readdirSync(ST_ROOT, { withFileTypes: true })) {
        if (!entry.isFile() || entry.name === 'config.yaml' || entry.name.startsWith('config.yaml.')) continue;
        fs.copyFileSync(path.join(ST_ROOT, entry.name), path.join(SHADOW, entry.name));
    }
    const publicSrc = path.join(ST_ROOT, 'public');
    const publicDst = path.join(SHADOW, 'public');
    if (!fs.existsSync(publicDst)) {
        log('复制 public/（一次性，约 300MB）…');
        fs.cpSync(publicSrc, publicDst, {
            recursive: true,
            dereference: true,
            filter: (src) => !/[\\/]scripts[\\/]extensions[\\/]third-party([\\/]|$)/.test(src),
        });
        log('public/ 复制完成');
    }
    // 第三方扩展目录：只放本扩展（可选再带上用户已安装的）。
    // 这个目录是上面复制 public 时特意留空、由本脚本自己建的普通文件夹，删了重建不会碰到任何连接。
    const thirdParty = path.join(publicDst, 'scripts', 'extensions', 'third-party');
    if (isLink(thirdParty) || !fs.realpathSync(publicDst).startsWith(fs.realpathSync(SHADOW))) throw new Error('third-party 目录不是影子实例自己的文件夹，停手');
    fs.rmSync(thirdParty, { recursive: true, force: true });
    fs.mkdirSync(thirdParty, { recursive: true });
    const copyExt = (from, to) =>
        fs.cpSync(from, to, {
            recursive: true,
            filter: (src) => !/[\\/]\.git([\\/]|$)/.test(src) && !/[\\/]node_modules([\\/]|$)/.test(src),
        });
    // 酒馆两种装法用的是同一个地址 /scripts/extensions/third-party/<名字>：全局目录，或者每个用户自己的 extensions 目录
    const extDir = LOCAL ? path.join(SHADOW, 'data', 'default-user', 'extensions', EXT_NAME) : path.join(thirdParty, EXT_NAME);
    fs.rmSync(extDir, { recursive: true, force: true });
    fs.mkdirSync(extDir, { recursive: true });
    copyExt(path.join(ROOT, 'manifest.json'), path.join(extDir, 'manifest.json'));
    for (const f of ['index.js', 'style.css', 'src']) copyExt(path.join(ROOT, f), path.join(extDir, f));
    log('扩展已放入', extDir, LOCAL ? '(仅本用户)' : '(全局)');
    if (WITH_USER_EXT) {
        const userExt = path.join(publicSrc, 'scripts', 'extensions', 'third-party');
        for (const name of fs.readdirSync(userExt)) {
            if (name === EXT_NAME) continue;
            const from = path.join(userExt, name);
            if (name === EXT_NAME || !fs.existsSync(path.join(from, 'manifest.json'))) continue;
            copyExt(from, path.join(thirdParty, name));
        }
        log('已带上用户安装的第三方扩展：', fs.readdirSync(thirdParty).filter((n) => n !== EXT_NAME).join(', '));
    }
    fs.writeFileSync(
        path.join(SHADOW, 'config.yaml'),
        [
            `dataRoot: ${JSON.stringify(path.join(SHADOW, 'data'))}`,
            'listen: false',
            `port: ${PORT}`,
            'browserLaunch:',
            '    enabled: false',
            'enableServerPlugins: true',
            'enableServerPluginsAutoUpdate: false',
            'performance:',
            '    lazyLoadCharacters: true',
            '',
        ].join('\n'),
        'utf8',
    );
}

// ---------------------------------------------------------------------------
// 启动 / 关闭
// ---------------------------------------------------------------------------

async function startServer() {
    const out = fs.openSync(path.join(SHADOW, 'server.log'), 'w');
    const child = spawn(process.execPath, ['--preserve-symlinks', '--preserve-symlinks-main', 'server.js', '--browserLaunchEnabled', 'false'], {
        cwd: SHADOW,
        stdio: ['ignore', out, out],
        windowsHide: true,
    });
    for (let i = 0; i < 240; i++) {
        if (child.exitCode !== null) throw new Error(`酒馆启动失败（退出码 ${child.exitCode}），看 ${path.join(SHADOW, 'server.log')}`);
        try {
            const r = await fetch(`http://127.0.0.1:${PORT}/version`, { signal: AbortSignal.timeout(1500) });
            if (r.ok) return child;
        } catch {
            /* retry */
        }
        await new Promise((r) => setTimeout(r, 500));
    }
    child.kill();
    throw new Error('酒馆 2 分钟内没启动好');
}

const stopServer = (child) => {
    if (!child || child.exitCode !== null) return;
    if (process.platform === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    else child.kill();
};

// ---------------------------------------------------------------------------
// 检查
// ---------------------------------------------------------------------------

const results = [];
const check = (name, ok, detail = '') => {
    results.push({ name, ok });
    console.log(`${ok ? '  ✓' : '  ✗'} ${name}${detail ? '  ' + detail : ''}`);
};

async function runBrowser() {
    const { session, pageLog, close } = await launch({ url: `http://127.0.0.1:${PORT}/`, width: 1380, height: 860 });
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const ev = (expression) => session.evaluate(expression, { awaitPromise: false });
    fs.mkdirSync(OUT, { recursive: true });
    try {
        await session.waitFor('document.querySelector("#send_textarea")', { timeout: 60000, label: '酒馆页面加载' });
        // 第一次启动会有「欢迎 / 起个用户名」的对话框，点掉它（它可能要过几秒才冒出来）
        for (let i = 0; i < 40 && !(await ev('Boolean(window.__1987music)')); i++) {
            const popup = await ev(`(() => { const dlg = document.querySelector('dialog[open], #dialogue_popup.display'); if (!dlg) return null; const ok = dlg.querySelector('.popup-button-ok, #dialogue_popup_ok'); return { title: (dlg.querySelector('.popup-title, h3, strong')?.textContent || '').trim().slice(0, 40), hasOk: Boolean(ok) }; })()`);
            if (popup) {
                console.log('  (关闭弹窗)', JSON.stringify(popup));
                await ev(`(() => { const dlg = document.querySelector('dialog[open], #dialogue_popup.display'); const ok = dlg?.querySelector('.popup-button-ok, #dialogue_popup_ok'); if (ok) ok.click(); else dlg?.querySelector('button, .menu_button')?.click(); })()`);
            }
            await sleep(1000);
        }
        await session.waitFor('window.__1987music', { timeout: 60000, label: '扩展被酒馆加载' });
        await session.waitFor('window.__1987music.started', { timeout: 15000, label: '扩展启动' });
        await sleep(1500);
        const boot = await ev(`(() => { const app = window.__1987music; const el = document.querySelector('#mp1987-player'); const inDrawer = document.querySelector('#extensions_settings2 #mp1987-settings-root'); const cs = getComputedStyle(el); return { mode: app.engine.mode, fixed: cs.position === 'fixed', z: cs.zIndex, w: getComputedStyle(document.querySelector('#mp1987-title')).fontSize, settingsInDrawer: Boolean(inDrawer), drawerHeader: inDrawer?.querySelector('.inline-drawer-header')?.textContent.trim(), playerParent: el.parentElement.tagName, clientVersion: window.SillyTavern?.getContext?.().clientVersion || '' }; })()`);
        check('酒馆按真实流程加载了扩展（index.js 的相对路径没问题）', boot.fixed && boot.playerParent === 'BODY', JSON.stringify(boot));
        check('设置面板挂在酒馆的扩展抽屉里', boot.settingsInDrawer && /1987音乐播放器/.test(boot.drawerHeader || ''), boot.drawerHeader + (LOCAL ? ' [仅本用户装法]' : ' [全局装法]'));
        await session.waitFor('["plugin", "direct"].includes(window.__1987music.engine.mode)', { timeout: 20000, label: '引擎探测' });
        const mode = await ev('window.__1987music.engine.mode');
        check('服务端插件被识别（plugin 模式）', mode === 'plugin', mode);

        // 带 CSRF 令牌的 POST：搜索
        const search = await session.evaluate(`window.__1987music.engine.search('七里香 周杰伦', { limit: 5 })`, { awaitPromise: true, timeout: 60000 });
        check('带 CSRF 的搜索请求通过', search.ok === true && Object.keys(search.groups || {}).length >= 2, `${Object.entries(search?.groups || {}).map(([k, v]) => k + ':' + v.length).join(' ')}`);

        // 加歌并播放
        const played = await session.evaluate(`(async () => { const app = window.__1987music; const track = { title: '七里香', artist: '周杰伦', platform: 'netease', ids: { netease: { id: '185774' } } }; const { added } = app.store.add([track]); const target = added[0] || app.store.findDuplicate(track); await app.player.play(target.id); for (let i = 0; i < 80 && app.player.status !== 'playing'; i++) await new Promise((r) => setTimeout(r, 250)); await new Promise((r) => setTimeout(r, 2500)); return { status: app.player.status, time: app.player.time, via: app.player.currentStream?.source + '/' + app.player.currentStream?.via, title: app.player.track?.title }; })()`, { awaitPromise: true, timeout: 90000 });
        check('在真实酒馆页面里能播放', played.status === 'playing' && played.time > 1, JSON.stringify(played));
        await session.screenshot(path.join(OUT, 'st-01-collapsed.png'));

        // 展开 + 列表
        await ev(`document.querySelector('#mp1987-cover-wrapper').click()`);
        await sleep(800);
        await ev(`document.querySelector('#mp1987-list-btn').click()`);
        await sleep(800);
        await session.screenshot(path.join(OUT, 'st-02-list.png'));

        // 导入用户的酷狗概念版链接（走真实插件的 /import）
        const imp = await session.evaluate(`(async () => { const app = window.__1987music; const r = await app.engine.importLink('https://t1.kugou.com/vKWL80G8V3'); if (!r.ok) return { ok: false, message: r.message }; const res = app.store.add(r.tracks); return { ok: true, name: r.name, count: r.tracks.length, added: res.added.length }; })()`, { awaitPromise: true, timeout: 120000 });
        check('酷狗概念版短链在真实酒馆里导入成功', imp.ok && imp.count > 500, JSON.stringify(imp));
        await sleep(300);
        check('酷狗概念版链接的解析结果和之前一致（歌单名 + 588 首）', imp.name === '抛物线的圈圈喜欢的音乐' && imp.count === 588, JSON.stringify({ name: imp.name, count: imp.count }));
        await sleep(500);
        const listN = await ev(`document.querySelectorAll('#mp1987-playlist-list .mp1987-playlist-item').length`);
        check('589 首的列表渲染出来', listN > 500, `rows=${listN}`);
        await session.screenshot(path.join(OUT, 'st-03-big-list.png'));

        // 打开酒馆的扩展面板看设置
        await ev(`window.__1987music.openSettings()`);
        await sleep(1800);
        const panel = await ev(`(() => { const root = document.querySelector('#mp1987-settings-root'); const r = root?.getBoundingClientRect(); const content = root?.querySelector('.inline-drawer-content'); return { found: Boolean(root), visible: Boolean(r && r.width > 200 && r.height > 100), open: content ? getComputedStyle(content).display !== 'none' : false, badge: root?.querySelector('.mp1987-badge')?.textContent, drawerOpen: Boolean(document.querySelector('#rm_extensions_block.openDrawer')) }; })()`);
        check('扩展设置面板能打开并定位', panel.found && panel.visible && panel.open && /已连接/.test(panel.badge || ''), JSON.stringify(panel));
        await session.screenshot(path.join(OUT, 'st-04-settings.png'));

        // 和酒馆主题的适配：自适应主题
        await ev(`document.querySelector('#rm_button_extensions')?.click()`);
        await sleep(300);
        await ev(`(() => { const app = window.__1987music; app.settings.state.theme = 'adaptive'; app.view.restore(); app.player.play(app.store.all[1].id); })()`);
        await session.waitFor('window.__1987music.player.status === "playing"', { timeout: 40000, label: '换一首播放' });
        await sleep(1500);
        await session.screenshot(path.join(OUT, 'st-05-adaptive.png'));
    } catch (err) {
        console.log('TEST ERROR:', err.message);
        await session.screenshot(path.join(OUT, 'st-99-error.png')).catch(() => {});
    }
    // 影子实例里没有外网/更新源，也不带用户自己的 user/files 数据；带用户扩展跑时这些 500/404 是第三方扩展自己的噪音
    const problems = summarizeProblems(pageLog, { ignore: [/favicon/i, /fonts\.googleapis|gstatic|fonts\./i, /ERR_ABORTED/, /ERR_NAME_NOT_RESOLVED/, /ERR_NETWORK_CHANGED/, /net::ERR_CONNECTION/i, /cdn\./i, /dummyimage|placeholder|picsum/i, /\/api\/extensions\/update/, /Extension update failed/, /\/user\/files\//] });
    await close();
    return problems;
}

// ---------------------------------------------------------------------------
// 主流程
// ---------------------------------------------------------------------------

setup();
let server = null;
try {
    log('启动酒馆（影子实例）…');
    server = await startServer();
    log(`酒馆已启动：http://127.0.0.1:${PORT}/`);
    const problems = await runBrowser();
    const passed = results.filter((r) => r.ok).length;
    console.log(`\n${passed}/${results.length} 项通过；控制台问题 ${problems.length} 条`);
    for (const p of [...new Set(problems)].slice(0, 40)) console.log('  -', p.slice(0, 260));
    process.exitCode = problems.length || passed !== results.length ? 1 : 0;
} catch (err) {
    console.error(err.message);
    try {
        console.error(fs.readFileSync(path.join(SHADOW, 'server.log'), 'utf8').split('\n').slice(-40).join('\n'));
    } catch {
        /* ignore */
    }
    process.exitCode = 1;
} finally {
    if (server && KEEP) log('keep=1：酒馆保持运行');
    else stopServer(server);
}
