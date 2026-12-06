/**
 * 酷我音源（免登录、免签名的老接口）。
 * 搜索：search.kuwo.cn/r.s   取流：antiserver.kuwo.cn/anti.s（convert_url3）
 * 这两个是酷我自家还在跑的公开接口，免费歌给完整版。
 */

import { fetchRaw, getJson, querystring, UA_PC, parseLoose } from '../http.mjs';
import { decodeHtmlEntities, kuwoCover } from '../util.mjs';

/** 搜索。返回统一候选结构。 */
export async function search(keyword, { limit = 10 } = {}) {
    const qs = querystring({ all: keyword, ft: 'music', itemset: 'web_2013', client: 'kt', pn: 0, rn: limit, rformat: 'json', encoding: 'utf8' }, { sort: false });
    const res = await fetchRaw(`https://search.kuwo.cn/r.s?${qs}`, { headers: { 'User-Agent': UA_PC, Referer: 'https://www.kuwo.cn/' }, timeout: 12000 });
    const data = parseLoose(await res.text());
    const list = Array.isArray(data?.abslist) ? data.abslist : [];
    return list.map((it) => ({
        source: 'kuwo',
        title: decodeHtmlEntities(String(it.SONGNAME || it.NAME || '').replace(/\&/g, '&')),
        artist: decodeHtmlEntities(String(it.ARTIST || '').replace(/\&/g, '&')),
        album: decodeHtmlEntities(String(it.ALBUM || '').replace(/\&/g, '&')),
        duration: Number(it.DURATION) || 0,
        cover: kuwoCover(it.web_albumpic_short),
        ids: { rid: String(it.DC_TARGETID || String(it.MUSICRID || '').replace(/^MUSIC_/i, '')) },
        fee: Number(it.PAY ?? it.fpay ?? 0),
    }));
}

/**
 * 取播放地址。
 * @param {{ids:{rid:string}, duration?:number}} cand
 */
export async function getStream(cand) {
    const br = '128kmp3'; // 实测 br 参数不生效，酷我只给 128k
    const rid = cand?.ids?.rid;
    if (!rid) return null;
    const qs = querystring({ type: 'convert_url3', rid: `MUSIC_${rid}`, format: br === 'flac' ? 'flac' : 'mp3', br, response: 'url' });
    const data = await getJson(`https://antiserver.kuwo.cn/anti.s?${qs}`, { headers: { 'User-Agent': UA_PC, Referer: 'https://www.kuwo.cn/' }, timeout: 10000 });
    if (data?.code !== 200 || !data.url) return null;
    return {
        source: 'kuwo',
        via: 'anti.s',
        url: data.url,
        backups: [],
        bitrate: 128000,
        size: 0,
        duration: Number(cand.duration) || 0,
        trial: false,
        directOk: true, // 酷我 CDN 不校验 Referer
    };
}
