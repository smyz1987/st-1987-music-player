/**
 * 1987 Music Engine —— SillyTavern 服务端插件（零依赖，Node >= 20）。
 *
 * 给「1987音乐播放器」扩展提供：
 *   GET  /api/plugins/1987-music/status           引擎状态（扩展用它判断插件装没装）
 *   POST /api/plugins/1987-music/import           {url}      解析一条分享链接 -> 歌单 / 专辑 / 单曲
 *   POST /api/plugins/1987-music/search           {keyword}  跨平台搜索
 *   POST /api/plugins/1987-music/resolve          {track}    多源换源，拿到「实测能播」的音频地址
 *   POST /api/plugins/1987-music/matches          {track}    只搜索不取流（换源面板用）
 *   POST /api/plugins/1987-music/lyric            {track}    歌词（含翻译）
 *   POST /api/plugins/1987-music/cache/clear      清空解析缓存
 *   GET  /api/plugins/1987-music/stream?t=...     音频中转（Range / HEAD 都支持）
 *
 * 安装：把整个 `1987-music` 文件夹放进酒馆根目录的 `plugins/` 里，重启酒馆。
 *（config.yaml 里需要 enableServerPlugins: true。）
 */

import { resolveTrack, searchAll, listMatches, ALL_SOURCES, clearCache, cacheSize } from './lib/resolver.mjs';
import { importLink } from './lib/importer.mjs';
import { getLyric } from './lib/lyric.mjs';
import { signStream, handleStream, profileOf } from './lib/stream.mjs';
import { createLimiter } from './lib/util.mjs';
import * as gd from './lib/platforms/gdstudio.mjs';

export const info = {
    id: '1987-music',
    name: '1987 Music Engine',
    description: '1987音乐播放器的服务端引擎：多平台链接导入（网易云 / 酷狗 / 酷狗概念版 / QQ 音乐 / B 站）、多音源换源、歌词、音频中转',
};

export const VERSION = '1.5.2';
export const STREAM_PATH = '/api/plugins/1987-music/stream';

/** 给设置面板「音源管理」用的说明。 */
export const SOURCE_INFO = [
    { id: 'kugou', name: '酷狗', desc: '直连。免费歌完整版，一部分 VIP 标记的歌也能拿到完整版' },
    { id: 'kuwo', name: '酷我', desc: '直连。曲库大，很多别处的 VIP 歌在酷我是免费的' },
    { id: 'netease', name: '网易云', desc: '直连。免费歌 320k 完整版，带翻译歌词' },
    { id: 'public', name: '公共音源池', desc: '4 家免费 Meting 接口，当网易云的备用线路；不装插件时扩展靠它工作' },
    { id: 'bilibili', name: '哔哩哔哩', desc: '视频的音频。翻唱 / 鬼畜 / 纯音乐 / 小众曲的兜底曲库' },
    { id: 'gdstudio', name: 'GD音乐台', desc: '原版播放器用的聚合接口，有限额（5 分钟 50 次），joox / B 站曲库兜底' },
    { id: 'audius', name: 'Audius', desc: '免费独立音乐库，完整版；中文歌多为用户上传的翻唱 / 现场（需插件）' },
    { id: 'itunes', name: 'iTunes 试听', desc: 'Apple 公开曲库，主流歌基本都有，但只有 30 秒试听片段，只当最后兜底' },
];

// 同时最多 4 个解析任务，免得一次把上游平台打急了
const resolveGate = createLimiter(4);

function send(res, status, payload) {
    if (res.headersSent) return;
    res.status(status).json(payload);
}

/** 统一的错误出口：逻辑错误返回 200 + {ok:false}，意外异常记日志后也给出可读信息。 */
const wrap = (fn) => async (req, res) => {
    try {
        await fn(req, res);
    } catch (err) {
        console.error('[1987-music]', err);
        send(res, 200, { ok: false, error: err?.message ? `引擎出错了：${err.message}` : '引擎出错了', code: err?.code || 'ERROR' });
    }
};

const badRequest = (res, message) => send(res, 400, { ok: false, error: message, code: 'BAD_REQUEST' });

/** 给每条已验证的地址附上中转链接（直连在浏览器里失败时，前端自动换它）。 */
function decorate(result) {
    for (const s of result.streams || []) {
        s.proxy = s.verified ? `${STREAM_PATH}?t=${signStream(s.url, profileOf(s))}` : '';
        delete s.proxyHeaders;
        // CORS 头对 <audio> 播放没影响，留着只是给前端参考
    }
    return result;
}

function pickSources(body) {
    const list = Array.isArray(body?.sources) ? body.sources.filter((s) => ALL_SOURCES.includes(s)) : [];
    return list.length > 0 ? list : [...ALL_SOURCES];
}

export async function init(router) {
    router.get('/status', wrap(async (req, res) => {
        send(res, 200, { ok: true, version: VERSION, sources: SOURCE_INFO, gdQuota: gd.gdQuotaLeft(), cache: cacheSize() });
    }));

    router.get('/stream', wrap(handleStream));

    router.post('/import', wrap(async (req, res) => {
        const url = String(req.body?.url ?? '').trim();
        if (!url) return badRequest(res, '缺少 url 参数');
        send(res, 200, await importLink(url));
    }));

    router.post('/search', wrap(async (req, res) => {
        const keyword = String(req.body?.keyword ?? '').trim();
        if (!keyword) return badRequest(res, '缺少 keyword 参数');
        const limit = Math.min(Math.max(Number(req.body?.limit) || 10, 1), 30);
        send(res, 200, { ok: true, ...(await searchAll(keyword, { sources: pickSources(req.body), limit, reference: req.body?.reference || null })) });
    }));

    router.post('/resolve', wrap(async (req, res) => {
        const track = req.body?.track;
        if (!track || typeof track !== 'object' || (!track.title && !track.url)) return badRequest(res, '缺少 track 参数');
        const opts = { sources: pickSources(req.body), deep: req.body?.deep !== false, noCache: req.body?.noCache === true };
        const result = await resolveGate(() => resolveTrack(track, opts));
        send(res, 200, decorate(result));
    }));

    router.post('/matches', wrap(async (req, res) => {
        const track = req.body?.track;
        if (!track?.title) return badRequest(res, '缺少 track 参数');
        send(res, 200, { ok: true, ...(await listMatches(track, { sources: pickSources(req.body) })) });
    }));

    router.post('/lyric', wrap(async (req, res) => {
        const track = req.body?.track;
        if (!track?.title) return badRequest(res, '缺少 track 参数');
        const lyric = await getLyric(track);
        send(res, 200, lyric ? { ok: true, ...lyric } : { ok: false, error: '没有找到歌词' });
    }));

    router.post('/cache/clear', wrap(async (req, res) => {
        clearCache();
        send(res, 200, { ok: true });
    }));
}

export function exit() {
    clearCache();
}
