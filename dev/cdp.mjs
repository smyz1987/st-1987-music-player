/**
 * 一个零依赖的 Chrome DevTools Protocol 小客户端（仅开发测试用）。
 * 用无头 Edge 打开页面、执行脚本、点按、截图；Node 22+ 自带 WebSocket，不需要装包。
 */

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const EDGE_CANDIDATES = [
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
];

export function findBrowser() {
    for (const p of EDGE_CANDIDATES) if (fs.existsSync(p)) return p;
    throw new Error('没找到 Edge / Chrome');
}

class Session {
    constructor(ws, sessionId, send) {
        this.id = sessionId;
        this._send = send;
        this.listeners = new Map();
    }
    send(method, params = {}) {
        return this._send(method, params, this.id);
    }
    on(event, fn) {
        if (!this.listeners.has(event)) this.listeners.set(event, new Set());
        this.listeners.get(event).add(fn);
    }
    emit(event, params) {
        for (const fn of this.listeners.get(event) || []) fn(params);
    }
    async evaluate(expression, { awaitPromise = true, timeout = 60000 } = {}) {
        const r = await this.send('Runtime.evaluate', { expression, awaitPromise, returnByValue: true, timeout, userGesture: true });
        if (r.exceptionDetails) {
            const err = new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text || 'evaluate failed');
            err.details = r.exceptionDetails;
            throw err;
        }
        return r.result?.value;
    }
    /** 等到表达式为真。 */
    async waitFor(expression, { timeout = 20000, interval = 150, label = expression } = {}) {
        const started = Date.now();
        let lastErr = null;
        while (Date.now() - started < timeout) {
            try {
                if (await this.evaluate(`Boolean(${expression})`, { awaitPromise: false })) return true;
                lastErr = null;
            } catch (err) {
                lastErr = err;
            }
            await new Promise((r) => setTimeout(r, interval));
        }
        throw new Error(`等待超时：${label}${lastErr ? `（${lastErr.message.slice(0, 160)}）` : ''}`);
    }
    async screenshot(file) {
        const r = await this.send('Page.captureScreenshot', { format: 'png' });
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
        return file;
    }
    /** 在页面坐标 (x, y) 做一次真实的鼠标点击（会走 pointerdown / pointerup / click）。 */
    async mouseClick(x, y, { button = 'left', clickCount = 1 } = {}) {
        const base = { x, y, button, clickCount, buttons: button === 'left' ? 1 : 0, pointerType: 'mouse' };
        await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', buttons: 0, pointerType: 'mouse' });
        await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...base });
        await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...base, buttons: 0 });
    }
    /** 点击一个元素的中心。 */
    async clickSelector(selector) {
        const box = await this.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height }; })()`, { awaitPromise: false });
        if (!box) throw new Error(`找不到元素：${selector}`);
        await this.mouseClick(box.x, box.y);
        return box;
    }
    async hoverSelector(selector) {
        const box = await this.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`, { awaitPromise: false });
        if (!box) throw new Error(`找不到元素：${selector}`);
        await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box.x, y: box.y, button: 'none', buttons: 0, pointerType: 'mouse' });
    }
    async type(text) {
        await this.send('Input.insertText', { text });
    }
    async key(key, { code = key, keyCode = 0 } = {}) {
        await this.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode });
        await this.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode });
    }
    async setViewport(width, height, { mobile = false, scale = 1 } = {}) {
        await this.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile });
        if (mobile) await this.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
        else await this.send('Emulation.setTouchEmulationEnabled', { enabled: false });
    }
    close() {
        this.listeners.clear();
    }
}

/**
 * 启动无头浏览器并打开一个页面。
 * @returns {Promise<{browser: import('node:child_process').ChildProcess, session: Session, page: PageLog, close(): Promise<void>}>}
 */
export async function launch({ port = 9333, url = 'about:blank', width = 1280, height = 800, headless = true, browserPath } = {}) {
    const exe = browserPath || findBrowser();
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'mp1987-edge-'));
    const args = [
        headless ? '--headless=new' : '',
        `--remote-debugging-port=${port}`,
        `--user-data-dir=${profile}`,
        `--window-size=${width},${height}`,
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-extensions',
        '--mute-audio', // 测试时不要真的出声
        '--autoplay-policy=no-user-gesture-required', // 无头模式下没人点页面，放开自动播放限制
        '--disable-background-timer-throttling',
        '--disable-renderer-backgrounding',
        '--disable-features=CalculateNativeWinOcclusion',
        'about:blank',
    ].filter(Boolean);
    const browser = spawn(exe, args, { stdio: 'ignore' });

    // 等调试端口起来
    let info = null;
    for (let i = 0; i < 100; i++) {
        try {
            const r = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(1000) });
            if (r.ok) {
                info = await r.json();
                break;
            }
        } catch {
            /* retry */
        }
        await new Promise((r) => setTimeout(r, 150));
    }
    if (!info) {
        browser.kill();
        throw new Error('浏览器的调试端口没起来');
    }

    const ws = new WebSocket(info.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
        ws.addEventListener('open', resolve, { once: true });
        ws.addEventListener('error', () => reject(new Error('CDP 连接失败')), { once: true });
    });

    let nextId = 1;
    const pending = new Map();
    const sessions = new Map();
    const pageLog = { console: [], exceptions: [], failedRequests: [], badResponses: [] };

    ws.addEventListener('message', (ev) => {
        const msg = JSON.parse(ev.data);
        if (msg.id) {
            const p = pending.get(msg.id);
            if (!p) return;
            pending.delete(msg.id);
            if (msg.error) p.reject(new Error(`${msg.error.message} (${p.method})`));
            else p.resolve(msg.result);
            return;
        }
        const session = sessions.get(msg.sessionId);
        if (msg.method === 'Runtime.consoleAPICalled') {
            const text = (msg.params.args || []).map((a) => (a.value !== undefined ? String(a.value) : a.description || a.type)).join(' ');
            pageLog.console.push({ level: msg.params.type, text });
        } else if (msg.method === 'Runtime.exceptionThrown') {
            const d = msg.params.exceptionDetails;
            pageLog.exceptions.push(d.exception?.description || d.text);
        } else if (msg.method === 'Network.loadingFailed' && !msg.params.canceled) {
            pageLog.failedRequests.push({ id: msg.params.requestId, error: msg.params.errorText, type: msg.params.type });
        } else if (msg.method === 'Network.responseReceived' && msg.params.response.status >= 400) {
            pageLog.badResponses.push({ status: msg.params.response.status, url: msg.params.response.url });
        }
        session?.emit(msg.method, msg.params);
    });

    const send = (method, params = {}, sessionId) =>
        new Promise((resolve, reject) => {
            const id = nextId++;
            pending.set(id, { resolve, reject, method });
            ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
        });

    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const session = new Session(ws, sessionId, send);
    sessions.set(sessionId, session);

    await session.send('Page.enable');
    await session.send('Runtime.enable');
    await session.send('Network.enable');
    await session.send('Log.enable');
    await session.setViewport(width, height);
    if (url !== 'about:blank') await session.send('Page.navigate', { url });

    // 无头模式下没人看页面，浏览器不一定持续出帧，CSS 过渡 / requestAnimationFrame 会停在半路。
    // 这里不停地要一帧，让页面像开着一样正常动画。
    let pumping = true;
    const pump = () => {
        if (!pumping) return;
        session
            .send('Runtime.evaluate', { expression: 'new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))', awaitPromise: true, returnByValue: true })
            .catch(() => {})
            .finally(() => {
                if (pumping) setTimeout(pump, 60);
            });
    };
    pump();

    const close = async () => {
        pumping = false;
        session.close();
        try {
            await send('Browser.close');
        } catch {
            /* ignore */
        }
        ws.close();
        await new Promise((r) => setTimeout(r, 300));
        if (!browser.killed) browser.kill();
        // 清理临时用户目录（浏览器可能还占着文件，失败就算了）
        try {
            fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
        } catch {
            /* ignore */
        }
    };

    return { browser, session, pageLog, close };
}

/** 把页面日志里真正有问题的部分挑出来。 */
export function summarizeProblems(pageLog, { ignore = [] } = {}) {
    const ignored = (s) => ignore.some((re) => re.test(s));
    const problems = [];
    for (const e of pageLog.exceptions) if (!ignored(e)) problems.push(`exception: ${e.split('\n').slice(0, 3).join(' | ').slice(0, 300)}`);
    for (const c of pageLog.console) if (c.level === 'error' && !ignored(c.text)) problems.push(`console.error: ${c.text.slice(0, 300)}`);
    for (const f of pageLog.badResponses) if (!ignored(f.url)) problems.push(`http ${f.status}: ${f.url.slice(0, 140)}`);
    for (const f of pageLog.failedRequests) if (!ignored(f.error) && f.type !== 'Image') problems.push(`request failed: ${f.error} (${f.type})`);
    return problems;
}
