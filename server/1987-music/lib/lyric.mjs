/**
 * 歌词：按「翻译 / 质量优先、请求最少」的顺序，依次试各个音源。
 *   1. 网易云（自带翻译，按歌的网易云 id）
 *   2. QQ 音乐（自带翻译，按 songmid）
 *   3. 酷狗（通用歌词库：任何歌都能按「歌名 + 歌手 + 时长」找到，纯 LRC）
 *   4. 公共 Meting 音源池（网易云 id）
 */

import * as kugou from './platforms/kugou.mjs';
import * as netease from './platforms/netease.mjs';
import * as qq from './platforms/qq.mjs';
import * as publicSources from './platforms/public.mjs';
import { settleAll } from './util.mjs';

const looksLikeLrc = (text) => Boolean(text) && /\[\d{1,3}:\d{1,2}/.test(text);

async function viaPublic(id) {
    for (const source of publicSources.PUBLIC_SOURCES) {
        try {
            const r = await publicSources.lyric(source, { server: 'netease', id });
            if (r?.lrc) return r;
        } catch {
            /* try next */
        }
    }
    return null;
}

/**
 * @param {object} track {title, artist, duration, ids}
 * @returns {Promise<{lrc:string, tlyric:string, source:string}|null>}
 */
export async function getLyric(track) {
    const ids = track?.ids || {};
    const has = (obj) => obj && Object.values(obj).some(Boolean);
    const jobs = [];

    if (has(ids.netease)) {
        jobs.push(async () => {
            try {
                return await netease.lyric(ids.netease.id);
            } catch {
                return null;
            }
        });
    }
    if (has(ids.qq)) {
        jobs.push(async () => {
            try {
                return await qq.lyric(ids.qq.mid);
            } catch {
                return null;
            }
        });
    }
    jobs.push(async () => {
        try {
            return await kugou.lyric({ title: track?.title, artist: track?.artist, duration: Number(track?.duration) || 0, hash: ids.kugou?.hash || '', audioId: ids.kugou?.audioId || 0 });
        } catch {
            return null;
        }
    });
    if (has(ids.netease)) {
        jobs.push(() => viaPublic(ids.netease.id));
    }

    // 并发去取，按上面的顺序取第一份成功的
    const results = await settleAll(jobs, (fn) => fn(), 4);
    return results.find((r) => r && looksLikeLrc(r.lrc)) || null;
}
