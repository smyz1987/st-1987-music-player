/**
 * 1987音乐播放器 —— 通用工具（纯浏览器，无依赖）。
 * 歌名比对 / 文本归一化 / 链接解析这些「和服务端共用的逻辑」在 ./lib/match.js、./lib/links.js。
 */

export { toSimplified, normalizeText, decodeHtmlEntities, splitBrackets, splitArtists, matchScore, pickBest } from './lib/match.js';

// ---------------------------------------------------------------------------
// 文本
// ---------------------------------------------------------------------------

export function escapeHtml(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

/**
 * 解析「歌名<排除词>」写法：尖括号里的词不参与匹配，搜索时用来排除版本（<伴奏>、<Live>）。
 * @returns {{title:string, excludes:string[]}}
 */
export function extractExcludes(str) {
    const excludes = new Set();
    const title = String(str || '').replace(/<([^>]+)>/g, (_, inner) => {
        const t = inner.trim();
        if (t) {
            excludes.add(t);
            for (const word of t.split(/\s+/).filter(Boolean)) excludes.add(word);
        }
        return '';
    }).trim();
    return { title, excludes: [...excludes] };
}

/** 解析「歌名+歌手」：第一个 + 之前是歌名，之后整体是歌手（允许歌手里再出现 +）。 */
export function parseTitleArtist(line) {
    const s = String(line || '').trim();
    const plus = s.indexOf('+');
    if (plus < 0) {
        const { title, excludes } = extractExcludes(s);
        return { title, artist: '', excludes };
    }
    const left = extractExcludes(s.slice(0, plus));
    const right = extractExcludes(s.slice(plus + 1));
    return { title: left.title, artist: right.title, excludes: [...left.excludes, ...right.excludes] };
}

/** 把歌词按「英文单词整体 / 其它逐字」拆成片段，用于悬浮歌词的逐字动效。 */
export function splitLyricChars(text) {
    return String(text || '').split(/([a-zA-Z0-9'’]+(?:[-‐‑][a-zA-Z0-9'’]+)*)/);
}

// ---------------------------------------------------------------------------
// 时间 / 数字
// ---------------------------------------------------------------------------

export function fmtTime(sec) {
    if (!Number.isFinite(sec) || sec < 0) sec = 0;
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

/** 码率统一成 kbps（有的接口给 320，有的给 320000）。 */
export function fmtBitrate(br) {
    const n = Number(br) || 0;
    return n > 5000 ? Math.round(n / 1000) : n;
}

let uidCounter = 0;
/** 生成稳定的短 id（同一毫秒内也不会重复）。 */
export function uid(prefix = 't') {
    uidCounter = (uidCounter + 1) % 100000;
    return `${prefix}${Date.now().toString(36)}${uidCounter.toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
}

// ---------------------------------------------------------------------------
// 函数式工具
// ---------------------------------------------------------------------------

export function debounce(fn, wait = 300) {
    let timer = null;
    const wrapped = (...args) => {
        clearTimeout(timer);
        timer = setTimeout(() => fn(...args), wait);
    };
    wrapped.cancel = () => clearTimeout(timer);
    wrapped.flush = (...args) => {
        clearTimeout(timer);
        fn(...args);
    };
    return wrapped;
}

export function throttle(fn, wait = 100) {
    let last = 0;
    let timer = null;
    return (...args) => {
        const now = Date.now();
        const remain = wait - (now - last);
        if (remain <= 0) {
            clearTimeout(timer);
            timer = null;
            last = now;
            fn(...args);
        } else if (!timer) {
            timer = setTimeout(() => {
                last = Date.now();
                timer = null;
                fn(...args);
            }, remain);
        }
    };
}

/** 极简事件总线。 */
export class Emitter {
    constructor() {
        this._listeners = new Map();
    }
    on(event, fn) {
        if (!this._listeners.has(event)) this._listeners.set(event, new Set());
        this._listeners.get(event).add(fn);
        return () => this.off(event, fn);
    }
    off(event, fn) {
        this._listeners.get(event)?.delete(fn);
    }
    emit(event, data) {
        const set = this._listeners.get(event);
        if (!set) return;
        for (const fn of [...set]) {
            try {
                fn(data);
            } catch (err) {
                console.error('[1987music] listener error:', event, err);
            }
        }
    }
    clear() {
        this._listeners.clear();
    }
}

/** 把 fetch 包上超时。 */
export function fetchWithTimeout(url, options = {}, timeout = 15000) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(new Error('timeout')), timeout);
    const outer = options.signal;
    let onAbort = null;
    let signal = ctrl.signal;
    if (outer) {
        if (typeof AbortSignal.any === 'function') {
            signal = AbortSignal.any([outer, ctrl.signal]);
        } else {
            // 老浏览器没有 AbortSignal.any：手动把外部取消接到自己的 controller 上
            if (outer.aborted) ctrl.abort(outer.reason);
            else {
                onAbort = () => ctrl.abort(outer.reason);
                outer.addEventListener('abort', onAbort, { once: true });
            }
        }
    }
    return fetch(url, { ...options, signal }).finally(() => {
        clearTimeout(timer);
        if (onAbort) outer.removeEventListener('abort', onAbort);
    });
}

/** 从文本里抽出所有链接（支持没写 http 的 www.xxx / music.163.com 等）。 */
export function extractLinks(text) {
    const out = [];
    const re = /https?:\/\/[^\s"'<>（）()【】\[\]{}，。；、]+|(?:www\.|music\.163\.com|y\.music\.163\.com|163cn\.tv|t1\.kugou\.com|t3\.kugou\.com|y\.qq\.com|i\.y\.qq\.com|c6\.y\.qq\.com|www\.kugou\.com|m\.kugou\.com|activity\.kugou\.com|www\.kuwo\.cn|m\.kuwo\.cn|b23\.tv|www\.bilibili\.com|m\.bilibili\.com)\/[^\s"'<>（）()【】\[\]{}，。；、]+/gi;
    for (const m of String(text ?? '').matchAll(re)) out.push(m[0].replace(/[),.;，。；]+$/, ''));
    return [...new Set(out)];
}

/** 粗略判断一段文本是不是链接。 */
export const looksLikeLink = (s) => /^(https?:\/\/|www\.)/i.test(String(s || '').trim()) || /\.(com|cn|tv|net)\/\S+/i.test(String(s || ''));

/**
 * 解析 LRC。支持一行多个时间标签、offset、毫秒 2~3 位。
 * @returns {{time:number, text:string}[]}
 */
export function parseLrc(lrc) {
    const lines = [];
    if (!lrc) return lines;
    let offset = 0;
    const off = String(lrc).match(/\[offset:\s*([+-]?\d+)\s*\]/i);
    if (off) offset = parseInt(off[1], 10) / 1000;
    const tagRe = /\[(\d{1,3}):(\d{1,2})(?:[:.](\d{1,3}))?\]/g;
    for (const raw of String(lrc).split(/\r?\n/)) {
        const tags = [...raw.matchAll(tagRe)];
        if (tags.length === 0) continue;
        const text = raw.replace(tagRe, '').trim();
        if (!text) continue;
        for (const m of tags) {
            const ms = m[3] ? parseInt(m[3].padEnd(3, '0'), 10) : 0;
            const time = parseInt(m[1], 10) * 60 + parseInt(m[2], 10) + ms / 1000 - offset;
            if (time >= 0) lines.push({ time, text });
        }
    }
    lines.sort((a, b) => a.time - b.time);
    return lines;
}

/** 把原文歌词和翻译歌词按时间合并（容差 0.6 秒）。 */
export function mergeTranslation(lines, tLrc) {
    if (!tLrc) return lines;
    const trans = parseLrc(tLrc);
    if (trans.length === 0) return lines;
    return lines.map((line) => {
        let best = null;
        let bestDiff = 0.6;
        for (const t of trans) {
            const diff = Math.abs(t.time - line.time);
            if (diff < bestDiff) {
                bestDiff = diff;
                best = t;
            }
        }
        return best ? { ...line, trans: best.text } : line;
    });
}

/** 二分查找：当前时间对应的歌词行下标（没有则 -1）。 */
export function findLyricIndex(lines, time) {
    let lo = 0;
    let hi = lines.length - 1;
    let ans = -1;
    while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (lines[mid].time <= time) {
            ans = mid;
            lo = mid + 1;
        } else hi = mid - 1;
    }
    return ans;
}

/** 下载一个文本文件。 */
export function downloadText(filename, text, mime = 'application/json') {
    const blob = new Blob([text], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** 复制到剪贴板（带旧浏览器兜底）。 */
export async function copyText(text) {
    try {
        await navigator.clipboard.writeText(text);
        return true;
    } catch {
        try {
            const ta = document.createElement('textarea');
            ta.value = text;
            ta.style.cssText = 'position:fixed;opacity:0;left:-9999px;top:0';
            document.body.appendChild(ta);
            ta.select();
            const ok = document.execCommand('copy');
            ta.remove();
            return ok;
        } catch {
            return false;
        }
    }
}

export const isTouch = () => window.matchMedia?.('(pointer: coarse)').matches || 'ontouchstart' in window;

/** 刘海屏 / 手势条的安全区（px）；CSS 里没定义时都是 0。 */
export function safeInsets() {
    const cs = getComputedStyle(document.documentElement);
    const px = (name) => parseFloat(cs.getPropertyValue(name)) || 0;
    return {
        top: px('--mp1987-safe-top'),
        right: px('--mp1987-safe-right'),
        bottom: px('--mp1987-safe-bottom'),
        left: px('--mp1987-safe-left'),
    };
}

/** 弹出一个小菜单（替代右键菜单），点击外部关闭。 */
export function showMenu(anchor, items, { doc = document } = {}) {
    closeMenu();
    const menu = doc.createElement('div');
    menu.className = 'mp1987-menu';
    // 菜单挂在 body 下，拿不到播放器里的主题变量：把主题类名抄过来
    const themed = anchor?.closest?.('.mp1987-themed');
    if (themed) for (const c of themed.classList) if (c === 'mp1987-themed' || c.startsWith('theme-')) menu.classList.add(c);
    for (const item of items) {
        if (!item) continue;
        if (item === '-') {
            const hr = doc.createElement('div');
            hr.className = 'mp1987-menu-sep';
            menu.appendChild(hr);
            continue;
        }
        const btn = doc.createElement('button');
        btn.type = 'button';
        btn.className = 'mp1987-menu-item' + (item.danger ? ' danger' : '') + (item.checked ? ' checked' : '');
        btn.innerHTML = `${item.icon ? `<span class="mp1987-menu-ic">${item.icon}</span>` : ''}<span>${escapeHtml(item.label)}</span>${item.hint ? `<span class="mp1987-menu-hint">${escapeHtml(item.hint)}</span>` : ''}`;
        btn.addEventListener('click', (ev) => {
            ev.stopPropagation();
            closeMenu();
            item.onClick?.();
        });
        menu.appendChild(btn);
    }
    doc.body.appendChild(menu);
    const rect = anchor.getBoundingClientRect();
    const mw = menu.offsetWidth;
    const mh = menu.offsetHeight;
    let left = rect.right - mw;
    let top = rect.bottom + 4;
    if (left < 6) left = 6;
    if (left + mw > window.innerWidth - 6) left = window.innerWidth - mw - 6;
    if (top + mh > window.innerHeight - 6) top = Math.max(6, rect.top - mh - 4);
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
    setTimeout(() => doc.addEventListener('pointerdown', onDocDown, { capture: true }), 0);
    doc.addEventListener('keydown', onKey);
    function onDocDown(ev) {
        if (!menu.contains(ev.target)) closeMenu();
    }
    function onKey(ev) {
        if (ev.key === 'Escape') closeMenu();
    }
    currentMenuCleanup = () => {
        doc.removeEventListener('pointerdown', onDocDown, { capture: true });
        doc.removeEventListener('keydown', onKey);
        menu.remove();
    };
    return menu;
}

let currentMenuCleanup = null;
export function closeMenu() {
    if (currentMenuCleanup) {
        currentMenuCleanup();
        currentMenuCleanup = null;
    }
}
