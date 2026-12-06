/**
 * 本地开发 / 测试服务器（仅开发用，不随扩展发布）。
 *
 * 作用：
 *   1. 用酒馆自带的 express 把服务端插件原样挂到 /api/plugins/1987-music（和酒馆里的挂法一致）；
 *   2. 把仓库根目录当静态目录，方便 dev/harness.html 在浏览器里加载扩展前端做界面测试；
 *   3. 模拟酒馆的路径：/scripts/extensions/third-party/<扩展>/* 指向仓库，
 *      /scripts/{extensions,script,events,popup}.js 指向 dev/stubs 里的替身，
 *      这样 index.js 里那些相对路径的 import 能按真实形状被检查一遍；
 *   4. /stlib、/stcss、/ststyle.css 只读地借用酒馆前端自带的库和样式，让测试页更接近真实环境。
 *
 * 用法：node dev/server.mjs   （环境变量 PORT=18787 ST_ROOT=D:/SillyTavern/app）
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..');
const PORT = Number(process.env.PORT) || 18787;
const ST_ROOT = process.env.ST_ROOT || 'D:/SillyTavern/app';
const EXT_NAME = process.env.EXT_NAME || 'st-1987-music-player';

async function loadExpress() {
    const candidates = [path.join(ST_ROOT, 'node_modules', 'express', 'index.js'), path.join(ROOT, 'node_modules', 'express', 'index.js'), 'express'];
    for (const c of candidates) {
        try {
            const mod = c === 'express' ? await import(c) : await import(pathToFileURL(c).href);
            if (mod?.default?.Router) return mod.default;
            if (mod?.Router) return mod;
        } catch {
            /* try next */
        }
    }
    return null;
}

const MIME = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.svg': 'image/svg+xml',
    '.woff': 'font/woff',
    '.woff2': 'font/woff2',
    '.ttf': 'font/ttf',
    '.ico': 'image/x-icon',
    '.map': 'application/json',
};

const express = await loadExpress();
if (!express) {
    console.error(`没找到 express（ST_ROOT=${ST_ROOT}）。把 ST_ROOT 指到酒馆的 app 目录再试。`);
    process.exit(1);
}

const plugin = await import(pathToFileURL(path.join(ROOT, 'server', '1987-music', 'index.mjs')).href);
const app = express();
app.use((req, res, next) => {
    // 让调试页也能直接调
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,HEAD,OPTIONS');
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    return next();
});
app.use(express.json({ limit: '5mb' }));

// NO_PLUGIN=1 时不挂插件，用来测「没装服务端插件」时扩展的直连降级
if (process.env.NO_PLUGIN !== '1') {
    const router = express.Router();
    await plugin.init(router);
    app.use('/api/plugins/1987-music', router);
}

// 只读借用酒馆前端的静态资源（库、样式），不往酒馆目录里写任何东西
const stPublic = path.join(ST_ROOT, 'public');
if (fs.existsSync(stPublic)) {
    app.use('/stlib', express.static(path.join(stPublic, 'lib'), { maxAge: '1h' }));
    app.use('/stcss', express.static(path.join(stPublic, 'css'), { maxAge: '1h' }));
    // style.css 里是按 css/xxx.css 相对路径引用的，所以根下也要有一份
    app.use('/css', express.static(path.join(stPublic, 'css'), { maxAge: '1h' }));
    app.use('/stimg', express.static(path.join(stPublic, 'img'), { maxAge: '1h' }));
    app.use('/stfonts', express.static(path.join(stPublic, 'fonts'), { maxAge: '1h' }));
    app.get('/ststyle.css', (req, res) => res.sendFile(path.join(stPublic, 'style.css')));
}

// 酒馆全局模块的替身，路径和酒馆真实布局一致：
//   public/script.js（在根下）、public/scripts/{extensions,events,popup,st-context}.js
app.get(/^\/(?:scripts\/(extensions|events|popup|st-context)|script)\.js$/, (req, res, next) => {
    const file = path.join(here, 'stubs', `${req.params[0] || 'script'}.js`);
    if (!fs.existsSync(file)) return next();
    res.setHeader('Content-Type', MIME['.js']);
    res.setHeader('Cache-Control', 'no-store');
    fs.createReadStream(file).pipe(res);
});

// 按酒馆的真实路径暴露扩展文件
const EXT_URL = `/scripts/extensions/third-party/${EXT_NAME}`;
app.use(EXT_URL, express.static(ROOT, { setHeaders: (res, file) => {
    res.setHeader('Content-Type', MIME[path.extname(file)] || 'application/octet-stream');
    res.setHeader('Cache-Control', 'no-store');
} }));

// 仓库根目录（dev/harness.html 等）
app.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    const rel = decodeURIComponent(req.path.replace(/^\/+/, '')) || 'dev/harness.html';
    const file = path.resolve(ROOT, rel);
    if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return next();
    res.setHeader('Content-Type', MIME[path.extname(file)] || 'application/octet-stream');
    res.setHeader('Cache-Control', 'no-store');
    fs.createReadStream(file).pipe(res);
});

app.listen(PORT, '127.0.0.1', () => {
    console.log(`1987 dev server: http://127.0.0.1:${PORT}/dev/harness.html`);
    console.log(`engine status  : http://127.0.0.1:${PORT}/api/plugins/1987-music/status`);
});
