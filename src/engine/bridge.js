/**
 * 1987音乐播放器 —— 服务端插件接口（/api/plugins/1987-music/*）。
 * 插件没装时 available 为 false，上层会改走 ./direct.js 的浏览器直连音源。
 */

import { API_BASE } from '../constants.js';
import { fetchWithTimeout } from '../util.js';

export function createBridge(host) {
    /** null = 还没探测；false = 没装 / 不可用；对象 = 可用（status 的返回值）。 */
    let status = null;
    let probing = null;

    function headers(extra = {}) {
        const h = { ...extra };
        try {
            // 酒馆的请求头（含 CSRF 令牌）。拿不到就只发基础头。
            Object.assign(h, host.getRequestHeaders?.() || {});
        } catch {
            /* ignore */
        }
        return h;
    }

    async function probe() {
        if (status) return status;
        if (probing) return probing;
        probing = (async () => {
            try {
                // 加个时间戳，避免代理 / Service Worker 把「插件没装」的 404 缓存住
                const r = await fetchWithTimeout(`${API_BASE}/status?t=${Date.now()}`, { headers: headers(), cache: 'no-store' }, 8000);
                if (!r.ok) {
                    status = false;
                    // 网络抖动 / 酒馆重启 / 插件刚装上：过一会儿再探测一次
                    if (r.status >= 500 || r.status === 0) setTimeout(() => invalidate(), 60000);
                    else if (r.status === 404) setTimeout(() => invalidate(), 30000);
                } else {
                    const j = await r.json().catch(() => null);
                    status = j?.ok ? j : false;
                }
            } catch {
                status = false;
                setTimeout(() => invalidate(), 60000);
            } finally {
                probing = null;
            }
            return status;
        })();
        return probing;
    }

    function invalidate() {
        status = null;
        probing = null;
    }

    async function post(path, body, timeout = 90000, signal) {
        const st = await probe();
        if (!st) {
            const err = new Error('NO_PLUGIN');
            err.code = 'NO_PLUGIN';
            throw err;
        }
        let r;
        try {
            r = await fetchWithTimeout(`${API_BASE}${path}`, { method: 'POST', headers: headers({ 'Content-Type': 'application/json' }), body: JSON.stringify(body ?? {}), cache: 'no-store', signal }, timeout);
        } catch (e) {
            if (e?.name === 'AbortError' || e?.code === 'ABORT_ERR') throw e;
            const err = new Error(e?.name === 'AbortError' ? '音乐引擎响应超时' : '连不上音乐引擎');
            err.code = 'NETWORK';
            throw err;
        }
        if (r.status === 401 || r.status === 403) {
            const err = new Error('酒馆拒绝了请求（登录或 CSRF 校验未通过），刷新页面后再试');
            err.code = 'FORBIDDEN';
            throw err;
        }
        let j = null;
        try {
            j = await r.json();
        } catch {
            /* fallthrough */
        }
        if (!j) {
            const err = new Error(`音乐引擎返回了异常响应（HTTP ${r.status}）`);
            err.code = 'BAD_RESPONSE';
            throw err;
        }
        if (!j.ok) {
            const err = new Error(j.message || j.error || '未知错误');
            err.code = j.code || '';
            err.data = j;
            throw err;
        }
        return j;
    }

    return {
        probe,
        invalidate,
        get available() {
            return Boolean(status);
        },
        get info() {
            return status || null;
        },
        importLink: (url, opts = {}) => post('/import', { url }, 120000, opts.signal),
        search: (keyword, opts = {}) => post('/search', { keyword, sources: opts.sources, limit: opts.limit, reference: opts.reference }, 60000, opts.signal),
        resolve: (track, opts = {}) => post('/resolve', { track, sources: opts.sources, deep: opts.deep, noCache: opts.noCache }, 120000, opts.signal),
        matches: (track, opts = {}) => post('/matches', { track, sources: opts.sources }, 60000, opts.signal),
        lyric: (track, opts = {}) => post('/lyric', { track }, 40000, opts.signal),
        clearCache: () => post('/cache/clear', {}, 15000),
    };
}
