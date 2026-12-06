/**
 * 链接导入：一条分享链接 -> 歌单 / 专辑 / 单曲的信息和曲目列表。
 *
 * 流程：识别链接 -> （短链就跟随跳转再识别）-> 调对应平台的接口 -> 统一成播放器曲目格式。
 * 跟随跳转时只允许访问音乐平台的域名（IMPORT_ALLOWED_HOSTS），插件不会被当成任意网址抓取器。
 */

import { parseMusicLink, IMPORT_ALLOWED_HOSTS } from './links.mjs';
import { fetchRaw, UA_MB, UA_PC } from './http.mjs';
import { stripHtml } from './util.mjs';
import * as kugou from './platforms/kugou.mjs';
import * as netease from './platforms/netease.mjs';
import * as qq from './platforms/qq.mjs';
import * as bili from './platforms/bilibili.mjs';

const fail = (message, reason = 'unsupported') => ({ ok: false, reason, message });

/** 跟随一次跳转（不读 body）。 */
async function followOnce(url) {
    const res = await fetchRaw(url, { headers: { 'User-Agent': UA_MB, Accept: 'text/html,*/*' }, redirect: 'manual', allowedHosts: IMPORT_ALLOWED_HOSTS, timeout: 12000 });
    try {
        await res.bodyStream()?.cancel();
    } catch {
        /* ignore */
    }
    if (res.isRedirect && res.location) return { location: new URL(res.location, url).toString() };
    return { location: '', status: res.status };
}

/** 酷狗 / QQ 有些分享页的链接里不带参数，参数藏在页面脚本里。碰到这种就从 HTML 里捞。 */
async function sniffFromPage(url, platform) {
    try {
        const res = await fetchRaw(url, { headers: { 'User-Agent': UA_PC, Accept: 'text/html' }, allowedHosts: IMPORT_ALLOWED_HOSTS, timeout: 12000 });
        if (!res.ok) return null;
        const html = await res.text();
        const uniq = (re) => [...new Set([...html.matchAll(re)].map((m) => m[1]))];
        if (platform === 'kugou') {
            const hashes = uniq(/\bhash[\s"':=]+([0-9A-Fa-f]{32})\b/gi);
            const albumIds = uniq(/"album_?id"\s*:\s*"?(\d{5,})/gi);
            if (hashes.length === 1) return { ok: true, platform: 'kugou', kind: 'song', id: hashes[0].toUpperCase(), extra: { albumId: albumIds[0] || '' }, url };
        }
        if (platform === 'qq') {
            const mids = uniq(/"songmid"\s*:\s*"([0-9A-Za-z]{14})"/gi);
            const disstids = uniq(/"disstid"\s*:\s*"?(\d{6,})/gi);
            if (disstids.length >= 1) return { ok: true, platform: 'qq', kind: 'playlist', id: disstids[0], url };
            if (mids.length === 1) return { ok: true, platform: 'qq', kind: 'song', id: mids[0], url };
        }
    } catch {
        /* ignore */
    }
    return null;
}

/** 识别 + 解析短链，直到得到一个具体资源。 */
export async function identify(input) {
    let url = String(input ?? '').trim();
    // 没写协议头的（微信 / QQ 里复制出来常常是 t1.kugou.com/xxx）补上
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(url) && /^[\w.-]+\.[a-z]{2,}(?:[/?#]|$)/i.test(url)) url = `https://${url}`;
    let parsed = parseMusicLink(url);
    if (!parsed.ok) return parsed;
    for (let hop = 0; hop < 4 && parsed.kind === 'short'; hop++) {
        const { location } = await followOnce(url);
        if (!location) return fail('短链没有跳转到任何地址，可能已失效', 'invalid');
        if (!/^https?:/i.test(location)) return fail('这个短链指向的是 App 专属页面（' + location.slice(0, 40) + '），请在 App 里改用「复制链接」');
        url = location;
        parsed = parseMusicLink(url);
        if (!parsed.ok) {
            const sniffed = await sniffFromPage(url, parsed.reason === 'unsupported' ? (String(url).includes('kugou') ? 'kugou' : String(url).includes('qq.com') ? 'qq' : '') : '');
            if (sniffed?.ok) {
                parsed = sniffed;
            } else {
                return parsed;
            }
        }
    }
    if (parsed.kind === 'short') return fail('短链解析失败，请稍后重试，或换完整链接');
    return parsed;
}

function normalizeTrack(t, platform, src) {
    return {
        title: stripHtml(t.title || '') || '未知歌曲',
        artist: stripHtml(t.artist || ''),
        album: stripHtml(t.album || ''),
        duration: Number(t.duration) || 0,
        cover: String(t.cover || '').replace(/^http:\/\//, 'https://').replace('{size}', '400'),
        platform,
        ids: t.ids || {},
        src: src || '',
    };
}

/**
 * 导入一条链接。
 * @returns {Promise<{ok:true, platform:string, kind:string, name:string, owner:string, cover:string, count:number, tracks:object[], url:string}
 *           | {ok:false, reason:string, message:string}>}
 */
export async function importLink(input) {
    const parsed = await identify(input);
    if (!parsed.ok) return parsed;
    const { platform, kind, id, extra, url } = parsed;
    const fixCover = (c) => String(c || '').replace(/^http:\/\//, 'https://').replace('{size}', '400');
    const pack = (data) => ({ ok: true, platform, kind, name: data.name, owner: data.owner || '', cover: fixCover(data.cover), count: data.count ?? data.tracks.length, tracks: data.tracks.map((t) => normalizeTrack(t, platform, url)), url });

    try {
        switch (`${platform}/${kind}`) {
            case 'netease/playlist':
                return pack(await netease.importPlaylist(id));
            case 'netease/album':
                return pack(await netease.importAlbum(id));
            case 'netease/artist':
                return pack(await netease.importArtist(id));
            case 'netease/song': {
                const list = await netease.songDetail([id]);
                if (!list.length) return fail('网易云歌曲不存在', 'notfound');
                const t = list[0];
                return pack({ name: t.title, owner: t.artist, cover: t.cover, tracks: [{ ...t, platform: 'netease' }] });
            }
            case 'kugou/playlist':
                return pack(await kugou.importPlaylist({ specialid: id || undefined, globalCollectionId: extra?.globalId || '' }));
            case 'kugou/album':
                return pack(await kugou.importAlbum(id));
            case 'kugou/song': {
                const t = await kugou.importSong(id, Number(extra?.albumId) || 0);
                if (!t) return fail('酷狗歌曲不存在', 'notfound');
                return pack({ name: t.title, owner: t.artist, cover: t.cover, tracks: [t] });
            }
            case 'qq/playlist':
                return pack(await qq.importPlaylist(id));
            case 'qq/album':
                return pack(await qq.importAlbum(id));
            case 'qq/song':
                return pack(await qq.importSong(id));
            case 'kuwo/song':
            case 'kuwo/playlist':
            case 'kuwo/album':
                // 酷我的歌曲信息接口全部要 CSRF 令牌 / 反爬放行，匿名拿不到歌名，先不开放导入；
                // 酷我仍然作为「换源」音源参与播放。
                return fail('酷我的链接有反爬限制，暂时导不了。可以告诉我歌名和歌手，我会去酷我等平台找来播', 'unsupported');
            case 'bilibili/video':
                return pack(await bili.importVideo(id));
            case 'direct/direct': {
                const name = decodeURIComponent((new URL(url).pathname.split('/').pop() || 'audio').replace(/\.[a-z0-9]{2,5}$/i, '')) || '音频直链';
                return pack({ name, owner: '', cover: '', tracks: [{ title: name, artist: '', album: '', duration: 0, cover: '', url }] });
            }
            default:
                return fail('这种链接类型还没支持', 'unsupported');
        }
    } catch (err) {
        return fail(err?.message ? `导入失败：${err.message}` : '导入失败，请检查链接或稍后再试', 'error');
    }
}
