// Generate the Traditional -> Simplified table modules from the original script (with the missing 牲 fixed).
import fs from 'node:fs';

const src = fs.readFileSync('D:/yiyou/酒馆/.gomorrah-dev/script_2.content.txt', 'utf8');
const grab = (name) => {
    const m = src.match(new RegExp(`const ${name} = "([^"]+)";`));
    if (!m) throw new Error(name + ' not found');
    return m[1];
};
let T = grab('T_CHARS');
const S = grab('S_CHARS');
// The original traditional table is missing 牲 (as in 犧牲) right after 犧, which made the two tables differ in length
const iT = T.indexOf('犧');
if (T.length !== S.length) {
    if (iT < 0 || S[iT + 1] !== '牲') throw new Error('unexpected table mismatch');
    T = T.slice(0, iT + 1) + '牲' + T.slice(iT + 1);
}
if (T.length !== S.length) throw new Error(`length mismatch ${T.length} vs ${S.length}`);

const header = `// 繁体 -> 简体 对照表。
// 来源：原「蛾摩拉-音乐播放器」脚本的 T_CHARS / S_CHARS。
// 修复：原脚本繁表漏了一个「牲」（犧牲），导致两张表长度不等（995 / 996），
// 而代码按下标一一对应 —— 错位之后的字全部转错。这里已补回，两张表严格等长。
// 用途：歌名 / 歌手比对、歌单查重时把两边都归一到简体再比。
/* 由 scripts/gen-t2s.mjs 生成，手改无效。 */
`;
const out = header + `export const T_CHARS = ${JSON.stringify(T)};\nexport const S_CHARS = ${JSON.stringify(S)};\n`;
const targets = [
    'D:/yiyou/酒馆/st-1987-music-player/server/1987-music/lib/t2s.mjs',
    'D:/yiyou/酒馆/st-1987-music-player/src/lib/t2s.js',
];
for (const p of targets) {
    fs.mkdirSync(p.slice(0, p.lastIndexOf('/')), { recursive: true });
    fs.writeFileSync(p, out);
}
console.log('written', targets.length, 'files; length', T.length);
