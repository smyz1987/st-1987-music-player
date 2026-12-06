/**
 * 1987 Music Engine —— HTTP 基础设施（零依赖，Node >= 20）。
 *
 * - 统一超时 / UA / 手动跟随跳转
 * - allowedHosts：导入链接、跟随短链时只允许访问白名单里的域名，防止插件变成任意 URL 抓取器
 * - parseJsonLenient：QQ / 酷我的接口偶尔会吐不合法 JSON（控制字符、单引号），尽量解析出来
 */

export const UA_PC = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
export const UA_MB = 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36';
export const UA_IOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';

export class HttpError extends Error {
    constructor(message, { status = 0, code = 'HTTP_ERROR' } = {}) {
        super(message);
        this.name = 'HttpError';
        this.status = status;
        this.code = code;
    }
}

export function hostOf(url) {
    try {
        return new URL(url).hostname.toLowerCase();
    } catch {
        return null;
    }
}

/** 域名是否在白名单内（后缀匹配：kugou.com 同时匹配 www.kugou.com）。支持字符串或正则。 */
export function hostAllowed(url, allowedHosts) {
    const host = hostOf(url);
    if (!host) return false;
    // 禁止 IP 直连 / 内网地址
    if (/^\d+\.\d+\.\d+\.\d+$/.test(host) || host === 'localhost' || host.includes(':')) return false;
    if (!Array.isArray(allowedHosts) || allowedHosts.length === 0) return true;
    return allowedHosts.some((rule) => {
        if (rule instanceof RegExp) return rule.test(host);
        const h = String(rule).toLowerCase();
        return host === h || host.endsWith('.' + h);
    });
}

/** 查询参数序列化（按字典序，值做 URL 编码）。 */
export function querystring(params, { sort = true, encode = true } = {}) {
    if (!params) return '';
    const keys = Object.keys(params);
    if (sort) keys.sort();
    return keys
        .filter((k) => params[k] !== undefined && params[k] !== null)
        .map((k) => `${k}=${encode ? encodeURIComponent(String(params[k])) : String(params[k])}`)
        .join('&');
}

/** 宽松 JSON：先严格解析，失败则清掉字符串里的裸控制字符再试。 */
export function parseJsonLenient(text) {
    if (text == null) return null;
    if (typeof text !== 'string') return text;
    const raw = text.trim().replace(/^[\uFEFF\s]+/, '');
    // JSONP 包裹：cb({...}) / musicJsonCallback([...])
    let body = raw;
    if (raw[0] !== '{' && raw[0] !== '[') {
        const open = raw.indexOf('(');
        const close = raw.lastIndexOf(')');
        if (open > 0 && close > open) body = raw.slice(open + 1, close).trim();
    }
    try {
        return JSON.parse(body);
    } catch {
        /* fallthrough */
    }
    try {
        return JSON.parse(body.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, ' '));
    } catch {
        /* fallthrough */
    }
    return null;
}

/**
 * 安全的“JS 对象字面量”解析器（酷我 search.kuwo.cn/r.s 返回的是单引号伪 JSON）。
 * 不用 eval / new Function —— 那等于执行远程代码。
 */
export function parseLoose(text) {
    const s = String(text ?? '');
    let i = 0;
    const BS = String.fromCharCode(92);
    const ws = () => {
        while (i < s.length && /\s/.test(s[i])) i++;
    };
    const str = (q) => {
        let out = '';
        i++;
        while (i < s.length && s[i] !== q) {
            if (s[i] === BS) {
                i++;
                if (s[i] === 'u' && i + 4 < s.length) {
                    out += String.fromCharCode(parseInt(s.slice(i + 1, i + 5), 16));
                    i += 5;
                    continue;
                }
                if (i < s.length) out += s[i];
            } else out += s[i];
            i++;
        }
        i++;
        return out;
    };
    const val = () => {
        ws();
        const ch = s[i];
        if (ch === '{') {
            i++;
            const o = {};
            for (;;) {
                ws();
                if (s[i] === '}') {
                    i++;
                    return o;
                }
                if (i >= s.length) return o;
                let key;
                if (s[i] === "'" || s[i] === '"') key = str(s[i]);
                else {
                    const st = i;
                    while (i < s.length && s[i] !== ':' && s[i] !== ',' && s[i] !== '}') i++;
                    key = s.slice(st, i).trim();
                }
                ws();
                if (s[i] === ':') i++;
                o[key] = val();
                ws();
                if (s[i] === ',') i++;
            }
        }
        if (ch === '[') {
            i++;
            const a = [];
            for (;;) {
                ws();
                if (s[i] === ']') {
                    i++;
                    return a;
                }
                if (i >= s.length) return a;
                a.push(val());
                ws();
                if (s[i] === ',') i++;
            }
        }
        if (ch === "'" || ch === '"') return str(ch);
        const st = i;
        while (i < s.length && s[i] !== ',' && s[i] !== '}' && s[i] !== ']') i++;
        const t = s.slice(st, i).trim();
        if (t === 'true') return true;
        if (t === 'false') return false;
        if (t === 'null' || t === '' || t === 'undefined') return null;
        return /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : t;
    };
    return val();
}

class RawResponse {
    constructor(res, url, hops, redirectMode) {
        this.res = res;
        this.url = url;
        this.hops = hops;
        this.redirectMode = redirectMode;
        this.status = res.status;
        this.headers = res.headers;
        this.location = res.headers.get('location');
        this._text = null;
    }

    get ok() {
        return this.status >= 200 && this.status < 300;
    }

    get isRedirect() {
        return this.status >= 300 && this.status < 400;
    }

    /** 读完整 body。带头部之后的读取超时，防止上游发完头部就卡死。 */
    async buffer(timeout = 20000) {
        if (this._text !== null) return Buffer.from(this._text, 'utf8');
        const body = this.res.body;
        if (!body) return Buffer.alloc(0);
        let timer;
        const timeoutPromise = new Promise((_, reject) => {
            timer = setTimeout(() => {
                try {
                    body.cancel();
                } catch {
                    /* ignore */
                }
                reject(new HttpError('response body read timeout', { code: 'TIMEOUT' }));
            }, timeout);
        });
        try {
            const ab = await Promise.race([this.res.arrayBuffer(), timeoutPromise]);
            return Buffer.from(ab);
        } finally {
            clearTimeout(timer);
        }
    }

    async text() {
        if (this._text === null) {
            const buf = await this.buffer();
            this._text = new TextDecoder('utf-8').decode(buf);
        }
        return this._text;
    }

    async json() {
        const text = await this.text();
        const data = parseJsonLenient(text);
        if (data === null) throw new HttpError(`invalid JSON from ${hostOf(this.url)}: ${text.slice(0, 120)}`, { status: this.status, code: 'BAD_JSON' });
        return data;
    }

    /** Web ReadableStream（用于音频中转）。 */
    bodyStream() {
        return this.res.body;
    }
}

/**
 * 发请求。默认手动跟随跳转（每一跳都过域名白名单），需要看 Location 时传 redirect: 'manual'。
 */
export async function fetchRaw(url, opts = {}) {
    const {
        method = 'GET',
        headers = {},
        body = undefined,
        timeout = 12000,
        redirect = 'follow',
        maxRedirects = 6,
        allowedHosts = null,
        signal: externalSignal = null,
    } = opts;

    let current = url;
    let hops = 0;
    for (;;) {
        if (allowedHosts && !hostAllowed(current, allowedHosts)) {
            throw new HttpError(`host not allowed: ${hostOf(current)}`, { code: 'HOST_NOT_ALLOWED' });
        }
        // 超时只管到「拿到响应头」为止：音频中转要长时间读 body，不能被头部超时掐断
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), timeout);
        const signals = [ctrl.signal];
        if (externalSignal) signals.push(externalSignal);
        let res;
        try {
            res = await fetch(current, {
                method,
                headers: {
                    'User-Agent': UA_PC,
                    Accept: '*/*',
                    'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
                    ...headers,
                },
                body,
                redirect: 'manual',
                signal: AbortSignal.any(signals),
            });
        } catch (err) {
            if (externalSignal?.aborted) throw new HttpError('aborted', { code: 'ABORTED' });
            const code = err?.cause?.code || err?.code || err?.name || 'NETWORK';
            throw new HttpError(String(err?.cause?.message || err?.message || err), { code: code === 'TimeoutError' || code === 'UND_ERR_CONNECT_TIMEOUT' ? 'TIMEOUT' : code });
        } finally {
            clearTimeout(timer);
        }
        if (redirect === 'manual') return new RawResponse(res, current, hops, 'manual');
        if (res.status >= 300 && res.status < 400) {
            const loc = res.headers.get('location');
            if (!loc || hops >= maxRedirects) return new RawResponse(res, current, hops, 'follow');
            const next = new URL(loc, current).toString();
            try {
                await res.body?.cancel();
            } catch {
                /* ignore */
            }
            current = next;
            hops++;
            continue;
        }
        return new RawResponse(res, current, hops, 'follow');
    }
}

export async function getJson(url, opts = {}) {
    const res = await fetchRaw(url, opts);
    if (!res.ok) throw new HttpError(`HTTP ${res.status} from ${hostOf(res.url)}`, { status: res.status, code: 'HTTP_' + res.status });
    return res.json();
}

export async function getText(url, opts = {}) {
    const res = await fetchRaw(url, opts);
    if (!res.ok) throw new HttpError(`HTTP ${res.status} from ${hostOf(res.url)}`, { status: res.status, code: 'HTTP_' + res.status });
    return res.text();
}

/**
 * 探测一个音频直链是否真的能播：发一个 Range 请求，拿到状态码 / 类型 / 总长度。
 * 浏览器 <audio> 能播的状态码是 200 / 206；4xx/5xx 直接判死。
 */
export async function probeAudio(url, { headers = {}, timeout = 10000 } = {}) {
    try {
        const res = await fetchRaw(url, { headers: { Range: 'bytes=0-1', ...headers }, timeout, redirect: 'follow' });
        const cr = res.headers.get('content-range');
        const total = cr ? Number(cr.split('/')[1]) : Number(res.headers.get('content-length'));
        const type = res.headers.get('content-type') || '';
        const cors = res.headers.get('access-control-allow-origin');
        try {
            await res.bodyStream()?.cancel();
        } catch {
            /* ignore */
        }
        const isAudio = /audio|octet-stream|mpeg|mp3|mp4|flac|ogg|aac|x-flac/i.test(type) || /\.(mp3|m4a|flac|ogg|aac|wav|opus)(\?|$)/i.test(res.url);
        if (res.status !== 200 && res.status !== 206) {
            return { ok: false, status: res.status, type, total: total || 0, cors, reason: 'HTTP ' + res.status };
        }
        if (!isAudio) return { ok: false, status: res.status, type, total: total || 0, cors, reason: 'not audio: ' + type };
        return { ok: true, status: res.status, type, total: total || 0, cors, finalUrl: res.url };
    } catch (err) {
        return { ok: false, status: 0, type: '', total: 0, cors: null, reason: String(err?.message || err) };
    }
}
