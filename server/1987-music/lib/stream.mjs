/**
 * 音频中转：/api/plugins/1987-music/stream?t=<签名令牌>
 *
 * 为什么需要中转：
 *   - B 站等 CDN 校验 Referer，浏览器直接请求会 403；
 *   - 有些平台会突然加防盗链 / 收紧跨域，直连失败时前端会自动切到中转地址。
 * 安全：
 *   - 令牌 = base64url(payload) + HMAC-SHA256，密钥每次启动随机生成，带过期时间；
 *   - 目标地址还必须落在 STREAM_ALLOWED_HOSTS（各音乐平台 CDN）里 —— 双保险，
 *     保证这个接口不可能被拿来代理任意网址。
 */

import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import { fetchRaw, hostAllowed, UA_PC } from './http.mjs';
import { STREAM_ALLOWED_HOSTS } from './links.mjs';

/** 取流时需要附带的不同请求头配置。 */
const PROFILES = {
    default: {},
    bili: { Referer: 'https://www.bilibili.com/', 'User-Agent': UA_PC },
};
const secret = crypto.randomBytes(32);
const TOKEN_TTL_MS = 6 * 60 * 60 * 1000;

export function profileOf(stream) {
    return stream?.proxyHeaders && Object.keys(stream.proxyHeaders).length > 0 ? 'bili' : 'default';
}

/** 给一条已验证的音频地址签发中转令牌。 */
export function signStream(url, profile = 'default', ttlMs = TOKEN_TTL_MS) {
    const body = Buffer.from(JSON.stringify({ u: url, p: profile in PROFILES ? profile : 'default', e: Date.now() + ttlMs })).toString('base64url');
    const mac = crypto.createHmac('sha256', secret).update(body).digest('base64url');
    return `${body}.${mac}`;
}

/** 校验令牌，返回 payload；无效 / 过期 / 目标不在白名单都返回 null。 */
export function verifyStream(token) {
    if (typeof token !== 'string' || token.length > 8192) return null;
    const i = token.lastIndexOf('.');
    if (i <= 0) return null;
    const body = token.slice(0, i);
    let got;
    try {
        got = Buffer.from(token.slice(i + 1), 'base64url');
    } catch {
        return null;
    }
    const expect = crypto.createHmac('sha256', secret).update(body).digest();
    if (got.length !== expect.length || !crypto.timingSafeEqual(got, expect)) return null;
    let data;
    try {
        data = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    } catch {
        return null;
    }
    if (!data?.u || !data?.e || Date.now() > Number(data.e)) return null;
    if (!hostAllowed(data.u, STREAM_ALLOWED_HOSTS)) return null;
    return data;
}

const PASS_HEADERS = ['content-type', 'content-length', 'content-range', 'accept-ranges', 'last-modified'];

/** Express 路由处理函数：把上游音频流式转发给浏览器，支持 Range（拖动进度条）。 */
export async function handleStream(req, res) {
    const data = verifyStream(req.query?.t);
    if (!data) {
        res.status(403).json({ ok: false, error: '中转令牌无效或已过期，请重新解析' });
        return;
    }
    const headers = { ...(PROFILES[data.p] || PROFILES.default) };
    if (req.headers.range) headers.Range = req.headers.range;

    const ctrl = new AbortController();
    req.on('close', () => {
        if (!res.writableEnded) ctrl.abort();
    });

    let upstream;
    try {
        upstream = await fetchRaw(data.u, { headers, allowedHosts: STREAM_ALLOWED_HOSTS, timeout: 20000, signal: ctrl.signal });
    } catch (err) {
        if (ctrl.signal.aborted || res.writableEnded) return;
        res.status(502).json({ ok: false, error: `上游音频地址请求失败：${err.message}` });
        return;
    }

    if (!upstream.ok && upstream.status !== 206) {
        try {
            await upstream.bodyStream()?.cancel();
        } catch {
            /* ignore */
        }
        res.status(upstream.status === 404 || upstream.status === 410 ? 404 : 502).json({ ok: false, error: `上游返回 HTTP ${upstream.status}` });
        return;
    }

    res.status(upstream.status);
    for (const h of PASS_HEADERS) {
        const v = upstream.headers.get(h);
        if (v) res.set(h, v);
    }
    if (!upstream.headers.get('content-type')) res.set('Content-Type', 'audio/mpeg');
    res.set('Accept-Ranges', 'bytes');
    res.set('Cache-Control', 'no-store');

    if (req.method === 'HEAD') {
        try {
            await upstream.bodyStream()?.cancel();
        } catch {
            /* ignore */
        }
        res.end();
        return;
    }

    const body = upstream.bodyStream();
    if (!body) {
        res.end();
        return;
    }
    const node = Readable.fromWeb(body);
    node.on('error', () => {
        if (!res.writableEnded) res.destroy();
    });
    node.pipe(res);
}
