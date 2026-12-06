/**
 * 联调测试（会访问真实接口，需要先把开发服务器跑起来：node dev/server.mjs）
 * 用法：node test/live/engine.live.mjs [base=http://127.0.0.1:18787]
 */

const BASE = process.argv.find((a) => a.startsWith('base='))?.slice(5) || 'http://127.0.0.1:18787';
const API = `${BASE}/api/plugins/1987-music`;

let pass = 0;
let fail = 0;
const cut = (s, n = 110) => { const a = Array.from(s == null ? String(s) : String(s)); return a.length > n ? a.slice(0, n).join('') + '…' : a.join(''); };
const check = (name, cond, detail = '') => {
    if (cond) pass++;
    else fail++;
    console.log(`${cond ? '  ✓' : '  ✗'} ${name}${detail ? '  ' + detail : ''}`);
};

async function api(pathname, body) {
    const r = await fetch(API + pathname, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : undefined, { signal: AbortSignal.timeout(90000) });
    return r.json();
}

console.log('== status ==');
{
    const s = await api('/status');
    check('status ok', s.ok === true, `v${s.version} sources=${(s.sources || []).map((x) => x.id).join(',')} gdQuota=${s.gdQuota}`);
}

console.log('\n== import ==');
const imports = [
    ['酷狗概念版短链(用户)', 'https://t1.kugou.com/vKWL80G8V3', 500],
    ['网易云热歌榜', 'https://music.163.com/#/playlist?id=3778678', 100],
    ['网易云单曲', 'https://music.163.com/song?id=186016', 1],
    ['酷狗普通歌单', 'https://www.kugou.com/yy/special/single/8499397.html', 10],
    ['酷狗专辑', 'https://www.kugou.com/yy/album/17500506.html', 1],
    ['酷狗单曲(hash)', 'https://www.kugou.com/song/#hash=B3A52A7A958BF0AED0EBFBA2E9A818B7', 1],
    ['QQ 歌单', 'https://y.qq.com/n/ryqq/playlist/7666376432', 1],
    ['QQ 专辑', 'https://y.qq.com/n/ryqq/albumDetail/000MkMni19ClKG', 5],
    ['QQ 单曲', 'https://y.qq.com/n/ryqq/songDetail/0039MnYb0qxYhV', 1],
    ['B 站视频', 'https://www.bilibili.com/video/BV1GJ411x7h7', 1],
    ['不支持的链接', 'https://example.com/whatever', -1],
];
const imported = {};
for (const [name, url, min] of imports) {
    const t0 = Date.now();
    const r = await api('/import', { url });
    const ms = Date.now() - t0;
    if (min < 0) {
        check(name, r.ok === false, `-> ${r.message}`);
        continue;
    }
    const n = r.tracks?.length ?? 0;
    check(`${name}`, r.ok === true && n >= min, `name="${r.name}" owner="${r.owner}" count=${r.count} tracks=${n} ${ms}ms${r.ok ? '' : ' ERR ' + r.message}`);
    if (r.ok) {
        imported[name] = r;
        console.log(`      track0: ${cut(JSON.stringify(r.tracks[0]), 230)}`);
    }
}

console.log('\n== search ==');
{
    const s = await api('/search', { keyword: '晴天 周杰伦', limit: 5 });
    check('search ok', s.ok === true && Object.keys(s.groups).length >= 2, Object.entries(s.groups).map(([k, v]) => `${k}:${v.length}`).join(' '));
    for (const k of s.order) console.log(`      [${k}] ${s.groups[k].slice(0, 2).map((c) => `${c.title} - ${c.artist} (${c.duration}s) ${JSON.stringify(c.ids)}`).join('  |  ')}`);
}

console.log('\n== resolve ==');
const kgList = imported['酷狗概念版短链(用户)']?.tracks || [];
const picks = [kgList[0], kgList[1], kgList[5], kgList[8]].filter(Boolean);
const resolves = [
    ['网易云免费歌 七里香', { title: '七里香', artist: '周杰伦', duration: 232, ids: { netease: { id: '185774' } } }],
    ['酷狗 VIP 晴天(hash)', { title: '晴天', artist: '周杰伦', duration: 269, ids: { kugou: { hash: 'B3A52A7A958BF0AED0EBFBA2E9A818B7', albumId: 966846, audioId: 32100650 } } }],
    ['纯歌名(无id) 起风了', { title: '起风了', artist: '买辣椒也用券', duration: 325 }],
    ['B 站 BV', { title: 'Never Gonna Give You Up', artist: 'Rick Astley', duration: 213, ids: { bilibili: { bvid: 'BV1GJ411x7h7', cid: 137649199 } } }],
    ['不存在的歌', { title: 'zzqqxx不存在的歌', artist: '没有人', duration: 0 }],
    ...picks.map((t, i) => [`歌单第${[0, 1, 5, 8][i]}首 ${t.title}`, t]),
];
const resolved = {};
for (const [name, track] of resolves) {
    const t0 = Date.now();
    const r = await api('/resolve', { track });
    resolved[name] = r;
    const top = r.streams?.[0];
    check(name, name.startsWith('不存在') ? r.ok === false : r.ok === true, `${Date.now() - t0}ms ok=${r.ok} trialOnly=${r.trialOnly} streams=${r.streams?.length} top=${top ? `${top.source}/${top.via} trial=${top.trial} br=${top.bitrate} verified=${top.verified} total=${top.total} proxy=${top.proxy ? 'yes' : 'no'}` : '-'} notes=${cut((r.notes || []).join(' ; '), 120)}`);
}

console.log('\n== matches (换源面板) ==');
{
    const m = await api('/matches', { track: { title: '晴天', artist: '周杰伦', duration: 269 } });
    check('matches ok', m.ok === true, Object.entries(m.matches).map(([k, v]) => `${k}:${v.length}(best ${v[0]?.score})`).join(' '));
}

console.log('\n== lyric ==');
const trackOf = Object.fromEntries(resolves);
for (const [name, key] of [['七里香', '网易云免费歌 七里香'], ['晴天', '酷狗 VIP 晴天(hash)']]) {
    const l = await api('/lyric', { track: trackOf[key] });
    check(`lyric ${name}`, l.ok === true && /\[\d{1,3}:\d{1,2}/.test(l.lrc || ''), `source=${l.source} len=${(l.lrc || '').length} trans=${(l.tlyric || '').length} ${cut((l.lrc || '').split('\n').slice(4, 6).join(' / '), 90)}`);
}

console.log('\n== stream proxy ==');
{
    const proxy = (resolved['网易云免费歌 七里香']?.streams || []).find((s) => s.proxy)?.proxy;
    if (!proxy) check('有中转地址', false);
    else {
        const r = await fetch(BASE + proxy, { headers: { Range: 'bytes=0-1023' }, signal: AbortSignal.timeout(30000) });
        const buf = Buffer.from(await r.arrayBuffer());
        check('中转 Range 请求', r.status === 206 && buf.length === 1024, `status=${r.status} type=${r.headers.get('content-type')} range=${r.headers.get('content-range')} bytes=${buf.length}`);
    }
    const r2 = await fetch(`${API}/stream?t=abc.def`);
    check('无效令牌被拒', r2.status === 403, `status=${r2.status}`);
    const r3 = await api('/import', {});
    check('缺参数返回 400', r3.ok === false, JSON.stringify(r3).slice(0, 80));
}

console.log(`\n== ${pass} passed, ${fail} failed ==`);
process.exit(fail ? 1 : 0);
