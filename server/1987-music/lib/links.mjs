/**
 * 1987 Music Engine —— 音源白名单与链接识别。
 *
 * 这份文件回答两个问题：
 *   1. 一个 URL 是不是「音乐平台链接」，是哪一家、哪种资源（歌单 / 专辑 / 单曲）；
 *   2. 插件被允许访问哪些域名（导入链接、跟随短链、音频中转都只认这些域名），
 *      避免插件变成任意 URL 抓取器。
 *
 * 纯函数，Node 与浏览器都能用。
 */

export const PLATFORM_HOSTS = {
    netease: ['music.163.com', 'y.music.163.com', 'st.music.163.com', '163cn.tv', 'music.126.net', '126.net'],
    kugou: ['kugou.com', 'kgimg.com', 'kugou.net'],
    qq: ['y.qq.com', 'qq.com'],
    kuwo: ['kuwo.cn'],
    bilibili: ['bilibili.com', 'b23.tv', 'bilivideo.com', 'bilivideo.cn', 'hdslb.com', 'akamaized.net'],
};

/** 导入链接 / 短链解析允许访问的域名。 */
export const IMPORT_ALLOWED_HOSTS = [
    'music.163.com', 'y.music.163.com', 'st.music.163.com', '163cn.tv', '163.com',
    'kugou.com', 'kgimg.com',
    'y.qq.com', 'i.y.qq.com', 'c.y.qq.com', 'c6.y.qq.com', 'u.y.qq.com',
    'kuwo.cn',
    'bilibili.com', 'b23.tv', 'm.bilibili.com',
];

/** 音频中转允许访问的域名（各平台 CDN + 公共音源）。 */
export const STREAM_ALLOWED_HOSTS = [
    'kugou.com', 'kgimg.com', 'kuwo.cn', '126.net', 'music.163.com',
    'qqmusic.qq.com', 'tc.qq.com', 'qq.com',
    'bilibili.com', 'bilivideo.com', 'bilivideo.cn', 'hdslb.com', 'akamaized.net', 'mcdn.bilivideo.cn',
    'joox.com', 'tencentmusic.com', 'gdstudio.xyz',
    'qijieya.cn', 'injahow.cn', 'liiiu.cn', 'i-meto.com',
    'migu.cn', 'miguvideo.cn',
];

const HEX32_RE = /^[0-9A-F]{32}$/;

function qsValue(url, key) {
    try {
        return new URL(url).searchParams.get(key) || '';
    } catch {
        return '';
    }
}
/** 把 URL 里所有「#」后面的部分也当成查询串来读（网易云 /#/playlist?id=xxx、酷狗 /song/#hash=xxx 都是这种）。 */
function deepQuery(url) {
    const out = {};
    const eat = (q) => {
        for (const pair of String(q || '').split('&')) {
            if (!pair) continue;
            const [k, v = ''] = pair.split('=');
            try {
                out[decodeURIComponent(k)] = decodeURIComponent(v);
            } catch {
                out[k] = v;
            }
        }
    };
    try {
        const u = new URL(url);
        eat(u.search.slice(1));
        const hash = u.hash.replace(/^#\/?/, ''); // "#/playlist?id=1" -> "playlist?id=1"；"#hash=ABC" -> "hash=ABC"
        const hi = hash.indexOf('?');
        if (hi >= 0) eat(hash.slice(hi + 1));
        else if (/^[^/?#=&\s]+=/.test(hash)) eat(hash); // fragment 本身就是一串查询参数
    } catch {
        /* ignore */
    }
    return out;
}

function matchHost(host, list) {
    return list.some((h) => host === h || host.endsWith('.' + h));
}

/**
 * 识别一条链接。
 * @param {string} input
 * @returns {{ok:true, platform:string, kind:'playlist'|'album'|'song'|'video'|'direct', id:string, extra?:object, url:string}
 *          | {ok:false, reason:'empty'|'unsupported'|'invalid', message:string, url?:string}}
 */
export function parseMusicLink(input) {
    const raw = String(input ?? '').trim();
    if (!raw) return { ok: false, reason: 'empty', message: '链接是空的' };
    // 允许直接粘「纯数字 id」以外的任何形态；补全协议头
    let url = raw;
    if (/^(www\.|m\.|y\.|i\.|c\.|c6\.|u\.|t1\.|t3\.|music\.|activity\.)/i.test(url)) url = 'https://' + url;
    let u;
    try {
        u = new URL(url);
    } catch {
        return { ok: false, reason: 'invalid', message: '这不是一个能识别的链接' };
    }
    if (!/^https?:$/.test(u.protocol)) return { ok: false, reason: 'invalid', message: '只支持 http / https 链接' };

    const host = u.hostname.toLowerCase();
    const path = u.pathname;
    const q = deepQuery(url);

    // ---------- 直接音频直链 ----------
    if (/\.(mp3|m4a|flac|ogg|opus|wav|aac)(\?|#|$)/i.test(path + u.search) && !matchHost(host, ['163.com', 'kugou.com', 'qq.com', 'kuwo.cn', 'bilibili.com'])) {
        return { ok: true, platform: 'direct', kind: 'direct', id: '', url };
    }

    // ---------- 网易云 ----------
    if (matchHost(host, PLATFORM_HOSTS.netease)) {
        if (host === '163cn.tv') return { ok: true, platform: 'netease', kind: 'short', id: '', url };
        for (const key of ['playlist', 'play_list', 'playlist_id']) {
            if (q[key]) return { ok: true, platform: 'netease', kind: 'playlist', id: q[key], url };
        }
        if (q.id) {
            // 老式 /#/song?id=xxx：靠 hash 里的路径区分
            const hashPath = (u.hash.split('?')[0] || '').replace(/^#\/?/, '');
            if (/^playlist\b/.test(hashPath) || /playlist/.test(path)) return { ok: true, platform: 'netease', kind: 'playlist', id: q.id, url };
            if (/^album\b/.test(hashPath) || /album/.test(path)) return { ok: true, platform: 'netease', kind: 'album', id: q.id, url };
            if (/^artist\b/.test(hashPath) || /artist/.test(path)) return { ok: true, platform: 'netease', kind: 'artist', id: q.id, url };
            if (/^song\b/.test(hashPath) || /song/.test(path) || /^\/m\/song\//.test(path) || /\/song\/detail/.test(path)) return { ok: true, platform: 'netease', kind: 'song', id: q.id, url };
            if (/^discover\/toplist/.test(hashPath) || /toplist/.test(path) || /discover/.test(path)) return { ok: true, platform: 'netease', kind: 'playlist', id: q.id, url };
            if (/^my\/m\/music\/playlist/.test(hashPath)) return { ok: true, platform: 'netease', kind: 'playlist', id: q.id, url };
            if (/^program\b|djradio|radio/.test(hashPath + path)) return { ok: false, reason: 'unsupported', message: '暂不支持网易云电台 / 播客链接', url };
        }
        // 新式路径：/playlist/123  /song/123  /album/123  /m/playlist/123
        let m = path.match(/^\/(?:m\/)?(?:#\/)?(playlist|album|song|artist)\/(\d+)/i);
        if (m) return { ok: true, platform: 'netease', kind: m[1].toLowerCase(), id: m[2], url };
        return { ok: false, reason: 'unsupported', message: '这是网易云的链接，但没认出是歌单 / 专辑 / 单曲中的哪一种，请复制分享地址再试', url };
    }

    // ---------- 酷狗（含酷狗概念版） ----------
    if (matchHost(host, PLATFORM_HOSTS.kugou)) {
        if (/^t\d\.kugou\.com$/.test(host) || /(^|\.)fx\.kugou\.com$/.test(host)) return { ok: true, platform: 'kugou', kind: 'short', id: '', url };
        // 分享页：activity.kugou.com/share/.../index.html?specialid=&global_specialid=&cType=
        if (q.global_specialid || (q.specialid && q.specialid !== '-2147483648') || q.cType !== undefined) {
            const ctype = q.cType === undefined ? null : Number(q.cType);
            if (q.global_specialid) {
                if (/^album_/.test(q.global_specialid)) return { ok: true, platform: 'kugou', kind: 'album', id: q.specialid || q.global_specialid, url, extra: { globalId: q.global_specialid } };
                return { ok: true, platform: 'kugou', kind: 'playlist', id: q.specialid || '', url, extra: { globalId: q.global_specialid } };
            }
            if (ctype === 2 || /^album/.test(q.global_specialid || '')) return { ok: true, platform: 'kugou', kind: 'album', id: q.specialid, url };
            if (q.specialid) return { ok: true, platform: 'kugou', kind: 'playlist', id: q.specialid, url };
        }
        if (q.hash && HEX32_RE.test(q.hash.toUpperCase())) {
            const h = q.hash.toUpperCase();
            if (q.album_id || /album/.test(path)) return { ok: true, platform: 'kugou', kind: 'song', id: h, url, extra: { albumId: q.album_id || '' } };
            return { ok: true, platform: 'kugou', kind: 'song', id: h, url };
        }
        let m = path.match(/^\/yy\/special\/single\/(\d+)\.html/i) || path.match(/^\/yy\/special\/(?:detail|info)\/(\d+)/i);
        if (m) return { ok: true, platform: 'kugou', kind: 'playlist', id: m[1], url };
        m = path.match(/^\/yy\/album\/(\d+)\.html/i) || path.match(/^\/album(?:\/info)?\/(\d+)/i);
        if (m) return { ok: true, platform: 'kugou', kind: 'album', id: m[1], url };
        if (/\/yy\/rank\//i.test(path) || /rankid/.test(u.search)) return { ok: false, reason: 'unsupported', message: '暂不支持酷狗排行榜链接，请用歌单链接', url };
        if (/plist|special|playlist/i.test(path) && q.id) return { ok: true, platform: 'kugou', kind: 'playlist', id: q.id, url };
        if (/\/song/i.test(path) || /share/i.test(path)) return { ok: false, reason: 'unsupported', message: '这是酷狗的链接，但没带歌曲 hash，请用「分享 -> 复制链接」重新复制', url };
        return { ok: false, reason: 'unsupported', message: '这是酷狗的链接，但没认出资源类型（目前支持歌单 / 专辑 / 单曲 / 概念版分享）', url };
    }

    // ---------- QQ 音乐 ----------
    if (matchHost(host, PLATFORM_HOSTS.qq) || /(^|\.)qq\.com$/.test(host)) {
        if (/^c6\.y\.qq\.com$/.test(host) && /\/base\/fcgi-bin\/u/.test(path)) return { ok: true, platform: 'qq', kind: 'short', id: '', url };
        if (q.disstid) return { ok: true, platform: 'qq', kind: 'playlist', id: q.disstid, url };
        if (/taoge|playlist|playsquare|gequdan|songlist/i.test(path) || /taoge|playlist/i.test(u.hash)) {
            if (q.id) return { ok: true, platform: 'qq', kind: 'playlist', id: q.id, url };
        }
        if (/album/i.test(path) || /album/i.test(u.hash)) {
            const id = q.albummid || q.albumid || q.id;
            if (id) return { ok: true, platform: 'qq', kind: 'album', id, url };
        }
        if (/song/i.test(path) || /song/i.test(u.hash) || /songDetail/i.test(u.hash)) {
            const mid = q.songmid || q.song_id || q.mid || q.id;
            if (mid) return { ok: true, platform: 'qq', kind: 'song', id: mid, url, extra: { songid: q.songid || '' } };
        }
        let m = path.match(/^\/n\/(?:ryqq|yqq|m\/ryqq)\/playlist\/(\d+)/i) || path.match(/^\/n\/yqq\/playsquare\/(\d+)/i);
        if (m) return { ok: true, platform: 'qq', kind: 'playlist', id: m[1], url };
        m = path.match(/^\/n\/(?:ryqq|yqq)\/albumDetail\/([0-9A-Za-z]+)/i) || path.match(/^\/n\/yqq\/album\/([0-9A-Za-z]+)\.html/i) || path.match(/^\/n\/m\/ryqq\/album\/([0-9A-Za-z]+)/i);
        if (m) return { ok: true, platform: 'qq', kind: 'album', id: m[1], url };
        m = path.match(/^\/n\/(?:ryqq|yqq)\/songDetail(?:\/([0-9A-Za-z]+))?/i) || path.match(/^\/n\/yqq\/song\/([0-9A-Za-z]+)\.html/i) || path.match(/^\/n\/m\/ryqq\/song\/([0-9A-Za-z]+)/i);
        if (m) return { ok: true, platform: 'qq', kind: 'song', id: m[1] || q.songmid || q.id || '', url };
        if (/toplist/i.test(path + u.hash)) return { ok: false, reason: 'unsupported', message: '暂不支持 QQ 音乐排行榜链接，请用歌单链接', url };
        if (/singer|artist|profile/i.test(path + u.hash)) return { ok: false, reason: 'unsupported', message: '暂不支持 QQ 音乐歌手页链接', url };
        return { ok: false, reason: 'unsupported', message: '这是 QQ 音乐的链接，但没认出资源类型（目前支持歌单 / 专辑 / 单曲）', url };
    }

    // ---------- 酷我 ----------
    if (matchHost(host, PLATFORM_HOSTS.kuwo)) {
        let m = path.match(/\/playlist_detail\/(\d+)/i) || path.match(/\/playlist\?/i);
        if (m && (m[1] || q.id)) return { ok: true, platform: 'kuwo', kind: 'playlist', id: m[1] || q.id, url };
        m = path.match(/\/album_detail\/(\d+)/i) || (/\/album/i.test(path) && q.id);
        if (m) return { ok: true, platform: 'kuwo', kind: 'album', id: m[1] || q.id, url };
        m = path.match(/\/play_detail\/(\d+)/i) || (/\/songs?info/i.test(path) && q.id);
        if (m) return { ok: true, platform: 'kuwo', kind: 'song', id: m[1] || q.id, url };
        return { ok: false, reason: 'unsupported', message: '这是酷我的链接，但没认出资源类型（目前支持单曲链接）', url };
    }

    // ---------- 哔哩哔哩 ----------
    if (matchHost(host, PLATFORM_HOSTS.bilibili) && !/akamaized\.net$/.test(host)) {
        if (host === 'b23.tv' || /^b23\.tv$/.test(host)) return { ok: true, platform: 'bilibili', kind: 'short', id: '', url };
        const m = path.match(/\/video\/(BV[0-9A-Za-z]{10})/i) || (q.bvid ? [q.bvid, q.bvid] : null);
        if (m) return { ok: true, platform: 'bilibili', kind: 'video', id: m[1], url, extra: { page: Number(q.p || 1) } };
        if (/space\.bilibili\.com/.test(host) && /favlist|fav/.test(path + u.hash)) return { ok: false, reason: 'unsupported', message: '暂不支持 B 站收藏夹，请粘贴单个视频链接', url };
        return { ok: false, reason: 'unsupported', message: '这是 B 站的链接，但没认出视频 BV 号', url };
    }

    return { ok: false, reason: 'unsupported', message: '暂不支持这个网站的链接（支持：网易云 / 酷狗 / 酷狗概念版 / QQ 音乐 / 酷我单曲 / B 站视频 / 音频直链）', url };
}

/**
 * 从一段文本里把所有链接抽出来（导入框里可以一次粘一堆）。
 * @returns {string[]}
 */
export function extractLinks(text) {
    const out = [];
    const re = /https?:\/\/[^\s"'<>（）()【】\[\]{}，。；、]+|(?:www\.|music\.163\.com|y\.music\.163\.com|163cn\.tv|t1\.kugou\.com|t3\.kugou\.com|y\.qq\.com|i\.y\.qq\.com|c6\.y\.qq\.com|www\.kugou\.com|m\.kugou\.com|activity\.kugou\.com|www\.kuwo\.cn|m\.kuwo\.cn|b23\.tv|www\.bilibili\.com|m\.bilibili\.com)\/[^\s"'<>（）()【】\[\]{}，。；、]+/gi;
    for (const m of String(text ?? '').matchAll(re)) out.push(m[0].replace(/[),.;，。；]+$/, ''));
    return [...new Set(out)];
}
