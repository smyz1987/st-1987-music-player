/**
 * 1987 Music Engine —— 纯工具函数（零依赖，Node >= 20）。
 */

import crypto from 'node:crypto';
import { T_CHARS, S_CHARS } from './t2s.mjs';

export const md5 = (str) => crypto.createHash('md5').update(String(str), 'utf8').digest('hex');
export const sha256 = (str) => crypto.createHash('sha256').update(String(str), 'utf8').digest('hex');
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export const isObject = (v) => Object.prototype.toString.call(v) === '[object Object]';

/** 带缓存的并发限制器：同一时刻最多 limit 个任务在跑。 */
export function createLimiter(limit = 4) {
    let active = 0;
    const queue = [];
    const next = () => {
        if (active >= limit || queue.length === 0) return;
        active++;
        const { fn, resolve, reject } = queue.shift();
        Promise.resolve()
            .then(fn)
            .then(resolve, reject)
            .finally(() => {
                active--;
                next();
            });
    };
    return (fn) => new Promise((resolve, reject) => {
        queue.push({ fn, resolve, reject });
        next();
    });
}

/** Promise.allSettled 的简写，返回成功值数组（失败按 undefined 处理）。 */
export async function settleAll(items, fn, concurrency = 4) {
    const limit = createLimiter(concurrency);
    const results = await Promise.all(items.map((item, index) => limit(() => fn(item, index)).catch(() => undefined)));
    return results;
}

// ---------------------------------------------------------------------------
// 文本归一化（歌名 / 歌手比对用）
// ---------------------------------------------------------------------------

const T2S = new Map();
for (let i = 0; i < T_CHARS.length; i++) {
    if (T_CHARS[i] !== S_CHARS[i]) T2S.set(T_CHARS[i], S_CHARS[i]);
}

/** 繁体 -> 简体（只转换对照表里有的字）。 */
export function toSimplified(str) {
    if (!str) return '';
    let out = '';
    for (const ch of str) out += T2S.get(ch) ?? ch;
    return out;
}

const ENTITIES = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", hellip: '…', mdash: '—', ndash: '–', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', copy: '©', middot: '·' };
/** 解码常见的 HTML 实体（酷我 / QQ 的接口会返回 &nbsp; 这类）。 */
export function decodeHtmlEntities(str) {
    if (!str || typeof str !== 'string') return '';
    return str
        .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
        .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
        .replace(/&([a-z]+);/gi, (m, name) => (name.toLowerCase() in ENTITIES ? ENTITIES[name.toLowerCase()] : m))
        .replace(/\\u0026/g, '&')
        .replace(/\\u003c/g, '<')
        .replace(/\\u003e/g, '>');
}

/** 去掉 HTML 标签（原脚本里的 <排除词> 语法也靠它）。 */
export function stripHtml(str) {
    if (!str) return '';
    return decodeHtmlEntities(String(str).replace(/<[^>]*>/g, ' '));
}

// 标点、空白、各种装饰符号——比对歌名时全部抹掉
const PUNCT_RE = /[\s\u0000-\u002F\u003A-\u0040\u005B-\u0060\u007B-\u007E\u00A0-\u00BF\u2000-\u206F\u2E00-\u2E7F\u3000-\u303F\uFE10-\uFE1F\uFE30-\uFE4F\uFF01-\uFF0F\uFF1A-\uFF20\uFF3B-\uFF40\uFF5B-\uFF65]/gu;

/**
 * 归一化：繁转简 -> NFKC（全角转半角等） -> 小写 -> 去掉标点空白。
 * 「晴天！」和「晴天」、「起風了」和「起风了」都会变成同一个串。
 */
export function normalizeText(str) {
    if (!str) return '';
    let s = toSimplified(String(str)).normalize('NFKC').toLowerCase();
    // 韩文 NFKC会把兼容字拆成字母组合，这里无所谓，两边一致即可
    s = s.replace(/[\u200B-\u200F\uFEFF]/g, '');
    return s.replace(PUNCT_RE, '');
}

const BRACKET_RE = /[（(\[【「『〔<〈“"][^）)\]】」』〕>〉”"]{0,40}[）)\]】」』〕>〉”"]/g;

/** 把括号内容单独抽出来：(Live)、（Remix）、(feat. X) 这类提示版本的信息不参与歌名主体比对。 */
export function splitBrackets(str) {
    const brackets = [];
    const core = String(str || '').replace(BRACKET_RE, (m) => {
        brackets.push(m.slice(1, -1));
        return ' ';
    });
    return { core: core.trim(), brackets };
}

/** 歌手字符串 -> 数组。支持 a / b、a、b、a,b、a & b、a;b、a feat. b、a x b。 */
export function splitArtists(str) {
    if (!str) return [];
    if (Array.isArray(str)) return str.map((x) => (isObject(x) ? x.name || '' : String(x))).filter(Boolean);
    let s = toSimplified(String(str)).trim();
    s = splitBrackets(s).core;
    const parts = s
        .replace(/\s*(?:feat\.?|ft\.?|featuring|with|vs\.?|versus|×|x)\s*/gi, ' / ')
        .split(/\s*[/、,，;；&＆]\s*|\s+and\s+/i)
        .map((p) => p.trim())
        .filter(Boolean);
    return parts;
}

/** 二元组 Dice 相似度（0~1），中文短标题也能比。 */
export function bigramSimilarity(a, b) {
    if (!a || !b) return 0;
    if (a === b) return 1;
    if (a.length < 2 || b.length < 2) return 0;
    const grams = (s) => {
        const m = new Map();
        for (let i = 0; i < s.length - 1; i++) {
            const g = s.slice(i, i + 2);
            m.set(g, (m.get(g) || 0) + 1);
        }
        return m;
    };
    const ga = grams(a);
    const gb = grams(b);
    let inter = 0;
    let la = 0;
    let lb = 0;
    for (const v of ga.values()) la += v;
    for (const v of gb.values()) lb += v;
    for (const [g, v] of ga) {
        const w = gb.get(g);
        if (w) inter += Math.min(v, w);
    }
    return (2 * inter) / (la + lb);
}

// 版本标签：两边的标签不一致（一个是 Live 一个不是）就大幅扣分
const TAG_PATTERNS = [
    ['live', /(live|現場|现场|演唱会|演唱會|巡演|巡迴|巡回|tour\b|concert|音乐节|音樂節|unplugged|不插电|不插電|弹唱会|现场版)/i],
    ['instrumental', /(伴奏|instrumental|karaoke|ktv|純音樂|纯音乐|纯音乐版|\binst\b|off\s*vocal|ok版|去人声|empty\s*track)/i],
    ['remix', /(\bremix\b|\bmix\b|rework|\bedit\b|club\s*version|extended|\bdj\s*版|\bdj\s*version|\bdj\b|trance|\bhouse\b|\bdub\b|sped\s*up|nightcore|slowed|reverb|bootleg|\bmashup)/i],
    ['cover', /(\bcover\b|翻自|翻唱|原唱[:：]|致敬|imitat)/i],
    ['acoustic', /(acoustic|piano\s*ver|钢琴版|鋼琴版|钢琴曲|吉他版|吉他弹唱|吉他弹唱版|guitar\s*ver|solo\s*ver|solo版|arrangement|改编|改編)/i],
    ['excerpt', /(\bdemo\b|snippet|片段|试听|試聽|铃声|鈴聲|ringtone|excerpt|\bintro\b|\boutro\b|前奏|间奏|間奏|剪辑|剪輯|tv\s*size|radio\s*edit|\bteaser\b|预告|預告|短版|short\s*ver|加长版|間奏)/i],
    ['language', /(国语版|國語版|中文版|粤语版|粵語版|英文版|日文版|日語版|韩文版|韓文版|韩语版|韓語版|日语版|德语版|法语版|西语版|翻配|二次元版|英文填词)/i],
    ['gender', /(男版|女版|男声版|女聲版|女声版|男生版|女生版|童声版|童聲版|大叔版|萝莉版)/i],
    ['speed', /(\d\.\d\s*x|\d+x版|加速版|降速版|变速版|slow\s*ver|fast\s*ver|变调|變調|升调|升調|降调|降調|\b8d\b|\b7d\b)/i],
    ['ost', /(\bost\b|原声|原聲|soundtrack|主题曲|主題曲|片头曲|片頭曲|片尾曲|片尾曲|插曲|bgm|电影版|电影原声|\bed\b|\bop\b|\bed\b)/i],
    ['anniversary', /(纪念版|紀念版|remaster|重新录制|重錄版|再录版|\b20\d\d\s*ver|新年版|新春版| winter\s*ver|夏日版)/i],
];
const TAG_KEYS = TAG_PATTERNS.map(([k]) => k);

/** 找出一段文字里出现的版本标签。 */
export function extractTags(text) {
    const s = toSimplified(String(text || ''));
    const tags = new Set();
    for (const [key, re] of TAG_PATTERNS) {
        if (re.test(s)) tags.add(key);
    }
    return tags;
}

/**
 * 给候选结果打分：目标歌曲 vs 候选歌曲，分数越高越像。
 * 100 分以上基本可以确定是同一首歌，60~100 是“可能是”，60 以下不要。
 *
 * @param {{title:string, artist?:string, duration?:number, album?:string}} target
 * @param {{title:string, artist?:string, duration?:number, album?:string}} candidate
 */
export function matchScore(target, candidate) {
    if (!candidate || !candidate.title) return -999;
    const t = splitBrackets(target.title || '');
    const c = splitBrackets(candidate.title || '');
    const nt = normalizeText(t.core);
    const nc = normalizeText(c.core);
    if (!nt || !nc) return -999;

    let score = 0;
    if (nt === nc) score += 60;
    else if (nt.length >= 2 && nc.length >= 2 && (nt.includes(nc) || nc.includes(nt))) {
        // 「起风了」 vs 「起风了 (Live)」这种被剥掉括号后还包含的，多半是同歌不同版本
        const shorter = Math.min(nt.length, nc.length);
        const longer = Math.max(nt.length, nc.length);
        score += shorter / longer >= 0.6 ? 35 : 12;
    } else {
        const sim = bigramSimilarity(nt, nc);
        if (sim >= 0.6) score += Math.round(45 * sim);
        else score -= 60;
    }

    // 歌手
    const ta = splitArtists(target.artist).map(normalizeText).filter(Boolean);
    const ca = splitArtists(candidate.artist).map(normalizeText).filter(Boolean);
    if (ta.length > 0 && ca.length > 0) {
        const tJoin = ta.join('');
        const cJoin = ca.join('');
        if (tJoin === cJoin) score += 45;
        else {
            const hits = ta.filter((a) => cJoin.includes(a) || ca.some((b) => b.includes(a))).length;
            const hits2 = ca.filter((b) => tJoin.includes(b)).length;
            if (hits >= ta.length) score += 30; // 候选歌手包含全部目标歌手（多了个 feat. 也算）
            else if (hits > 0 || hits2 > 0) score += 8;
            else score -= 45;
        }
    } else if (ta.length > 0 && ca.length === 0) {
        score -= 5;
    }

    // 时长
    if (target.duration > 0 && candidate.duration > 0) {
        const diff = Math.abs(target.duration - candidate.duration);
        if (diff <= 3) score += 40;
        else if (diff <= 8) score += 25;
        else if (diff <= 15) score += 5;
        else if (diff <= 30) score -= 15;
        else score -= 45;
    }

    // 专辑
    if (target.album && candidate.album) {
        const na = normalizeText(target.album);
        const nb = normalizeText(candidate.album);
        if (na && nb && na === nb) score += 12;
    }

    // 版本标签
    const tt = extractTags(target.title);
    const ct = extractTags(candidate.title);
    for (const tag of tt) if (!ct.has(tag)) score -= tag === 'ost' || tag === 'anniversary' ? 4 : 18;
    for (const tag of ct) if (!tt.has(tag)) score -= tag === 'ost' || tag === 'anniversary' ? 6 : 30;

    // 用户写的排除词（歌名<伴奏> 这种写法）：候选里出现就直接判不合格
    const ex = Array.isArray(target.exclude) ? target.exclude : [];
    if (ex.length > 0) {
        const hay = normalizeText(`${candidate.title || ''} ${candidate.artist || ''}`);
        for (const word of ex) {
            const nw = normalizeText(word);
            if (nw && hay.includes(nw)) return -999;
        }
    }

    return score;
}

/**
 * 从候选里挑最像的。返回 { best, all }，all 已按分数从高到低排。
 * @param {object} target
 * @param {object[]} candidates
 * @param {{ min?: number }} [opts]
 */
export function pickBest(target, candidates, { min = 60 } = {}) {
    const all = (candidates || [])
        .map((cand) => ({ cand, score: matchScore(target, cand) }))
        .sort((a, b) => b.score - a.score);
    const top = all[0];
    return { best: top && top.score >= min ? top.cand : null, bestScore: top ? top.score : -999, all };
}

/** 酷狗的 {size} 占位封面 -> 实际地址。 */
export function kugouCover(url, size = 400) {
    if (!url) return '';
    return String(url).replace('{size}', String(size));
}

/** 酷我搜索结果里的短封面路径 -> 实际地址。 */
export function kuwoCover(short, size = 500) {
    if (!short) return '';
    const p = String(short).replace(/^\//, '');
    return `https://img1.kwcdn.kuwo.cn/star/albumcover/${size}/${p}`;
}

/** QQ 专辑 mid -> 封面地址。没有封面时 QQ 会返回一张默认图，无伤大雅。 */
export function qqCover(albummid, size = 'T002R500x500M000') {
    if (!albummid) return '';
    return `https://y.gtimg.cn/music/photo_new/${size}${albummid}.jpg`;
}

/** 秒 -> mm:ss。 */
export function formatTime(sec) {
    if (!Number.isFinite(sec) || sec < 0) sec = 0;
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

/** 把 “歌手 - 歌名” 这种字符串拆开（酷狗接口常见）。 */
export function splitArtistTitle(name) {
    const s = String(name || '').trim();
    const idx = s.indexOf(' - ');
    if (idx > 0) return { artist: s.slice(0, idx).trim(), title: s.slice(idx + 3).trim() };
    return { artist: '', title: s };
}

/** 比较宽松的判断：字符串里是不是“看起来像”某个关键词（两边都归一化后比）。 */
export function looseEquals(a, b) {
    return normalizeText(a) === normalizeText(b);
}

/** 生成一个随机 id。 */
export function randomId(prefix = '') {
    return prefix + crypto.randomBytes(6).toString('hex');
}
