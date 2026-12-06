/**
 * 生成前端的「和服务端共用的纯逻辑」文件：
 *   src/lib/links.js   <- server/1987-music/lib/links.mjs（整份，零依赖）
 *   src/lib/match.js   <- server/1987-music/lib/util.mjs 里的「歌名/歌手比对」那一段
 *
 * 这样链接解析和匹配打分只有一份实现，前端（不装插件时的降级模式、换源面板排序）
 * 和服务端行为一致。改了服务端的对应文件后重新跑一次：node scripts/gen-client-lib.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const write = (p, s) => {
    fs.writeFileSync(path.join(root, p), s, 'utf8');
    console.log('wrote', p, `(${s.split('\n').length} lines)`);
};

const banner = (from) => `/*
 * 由 scripts/gen-client-lib.mjs 自动生成，不要手改。
 * 来源：${from}
 */

`;

// ---- links.js ----
let links = read('server/1987-music/lib/links.mjs');
if (/^import /m.test(links)) throw new Error('links.mjs 出现了 import，不再适合原样搬到浏览器');
links = links.replace(/^\/\*\*[\s\S]*?\*\/\s*/, '');
write('src/lib/links.js', banner('server/1987-music/lib/links.mjs') + links.trim() + '\n');

// ---- match.js ----
const util = read('server/1987-music/lib/util.mjs');
const lines = util.split('\n');
const start = lines.findIndex((l) => l.includes('// 文本归一化'));
const end = lines.findIndex((l) => l.includes('酷狗的 {size} 占位封面'));
if (start < 0 || end < 0 || end <= start) throw new Error('util.mjs 的结构变了，找不到「文本归一化」段落');

const isObject = lines.find((l) => l.startsWith('export const isObject'));
if (!isObject) throw new Error('util.mjs 里找不到 isObject');

const section = lines.slice(start, end).join('\n').trimEnd();
const body = `${isObject}

${section}
`;
write('src/lib/match.js', banner('server/1987-music/lib/util.mjs（纯函数部分）') + `import { T_CHARS, S_CHARS } from './t2s.js';\n\n` + body);
