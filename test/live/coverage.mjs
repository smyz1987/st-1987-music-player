/**
 * 覆盖率实测：拿一个真实歌单，逐首走「多源换源」，统计整体能播比例、各音源贡献。
 * 会访问真实接口，耗时几分钟。需要先跑 node dev/server.mjs。
 *
 * 用法：node test/live/coverage.mjs [n=60] [url=分享链接] [out=结果json路径]
 */

const arg = (k, d) => process.argv.find((a) => a.startsWith(k + '='))?.slice(k.length + 1) ?? d;
const BASE = arg('base', 'http://127.0.0.1:18787');
const API = `${BASE}/api/plugins/1987-music`;
const N = arg('n', '60');
const URL0 = arg('url', 'https://t1.kugou.com/vKWL80G8V3');
const OUT = arg('out', '');
const CONCURRENCY = Number(arg('conc', '3'));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function api(pathname, body, timeout = 120000) {
    const r = await fetch(API + pathname, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : undefined, { signal: AbortSignal.timeout(timeout) });
    return r.json();
}

console.log('importing', URL0);
const t0 = Date.now();
const imp = await api('/import', { url: URL0 });
if (!imp.ok) {
    console.log('import failed:', imp.message);
    process.exit(1);
}
console.log(`imported "${imp.name}" tracks=${imp.tracks.length} in ${Date.now() - t0}ms`);

const all = imp.tracks;
const idx = [];
if (N === 'all') for (let i = 0; i < all.length; i++) idx.push(i);
else {
    const n = Math.min(Number(N), all.length);
    for (let i = 0; i < n; i++) idx.push(Math.floor((i * all.length) / n));
}
const sample = [...new Set(idx)].map((i) => all[i]);

const results = [];
let done = 0;
const started = Date.now();
async function worker() {
    while (sample.length) {
        const track = sample.shift();
        const t = Date.now();
        let r;
        try {
            r = await api('/resolve', { track });
        } catch (e) {
            r = { ok: false, error: e.message, streams: [] };
        }
        const top = r.streams?.find((s) => s.verified && !s.trial) || r.streams?.[0] || null;
        results.push({
            title: track.title,
            artist: track.artist,
            duration: track.duration,
            ok: Boolean(r.ok),
            trialOnly: Boolean(r.trialOnly),
            top: top ? `${top.source}/${top.via}` : '',
            trial: top ? Boolean(top.trial) : null,
            n: r.streams?.length || 0,
            ms: Date.now() - t,
            notes: (r.notes || []).join(' | ').slice(0, 160),
        });
        done++;
        process.stdout.write(`\r${done}/${idx.length}  ok=${results.filter((x) => x.ok).length}`);
    }
}
await Promise.all(Array.from({ length: CONCURRENCY }, worker));
console.log(`\ndone in ${Math.round((Date.now() - started) / 1000)}s`);

const okN = results.filter((x) => x.ok).length;
const trialN = results.filter((x) => !x.ok && x.trialOnly).length;
const bySource = {};
for (const x of results.filter((x) => x.ok)) bySource[x.top] = (bySource[x.top] || 0) + 1;

console.log('\n===== 覆盖率 =====');
console.log(`样本 ${results.length} 首 | 能播完整版 ${okN}（${((okN / results.length) * 100).toFixed(1)}%） | 只有试听 ${trialN} | 完全找不到 ${results.length - okN - trialN}`);
console.log('首条可播地址的音源分布:');
for (const [k, v] of Object.entries(bySource).sort((a, b) => b[1] - a[1])) console.log(`   ${k.padEnd(22)} ${String(v).padStart(3)}  (${((v / results.length) * 100).toFixed(1)}%)`);
const avg = Math.round(results.reduce((s, x) => s + x.ms, 0) / results.length);
console.log(`平均每首解析耗时 ${avg}ms`);
console.log('\n===== 播不了的 =====');
for (const x of results.filter((x) => !x.ok)) console.log(`   ${x.trialOnly ? '[仅试听]' : '[找不到]'} ${x.title} - ${x.artist}  (${x.ms}ms) ${x.notes}`);

if (OUT) {
    const fs = await import('node:fs');
    fs.writeFileSync(OUT, JSON.stringify({ url: URL0, at: new Date().toISOString(), summary: { total: results.length, ok: okN, trialOnly: trialN, bySource }, results }, null, 1));
    console.log('\nsaved', OUT);
}
process.exit(0);
