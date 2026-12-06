import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * 把服务端引擎安装到酒馆的 plugins/ 目录（跨平台）。
 *
 * 用法：
 *   node scripts/install-plugin.mjs D:/SillyTavern
 *   $env:ST_ROOT='D:/SillyTavern'; node scripts/install-plugin.mjs
 *
 * 参数是酒馆根目录（里面有 config.yaml、server.js 和 plugins/）。
 */

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const stRoot = path.resolve(process.argv[2] || process.env.ST_ROOT || '');

if (!process.argv[2] && !process.env.ST_ROOT) {
    console.error('用法：node scripts/install-plugin.mjs <酒馆根目录>');
    console.error('例如：node scripts/install-plugin.mjs D:/SillyTavern');
    process.exit(1);
}

if (!fs.existsSync(path.join(stRoot, 'config.yaml'))) {
    console.error(`没找到 ${path.join(stRoot, 'config.yaml')}，确认一下酒馆根目录对不对。`);
    process.exit(1);
}

const from = path.join(root, 'server', '1987-music');
const to = path.join(stRoot, 'plugins', '1987-music');

fs.mkdirSync(path.dirname(to), { recursive: true });
fs.cpSync(from, to, { recursive: true });
console.log(`已安装服务端引擎：${to}`);

const config = fs.readFileSync(path.join(stRoot, 'config.yaml'), 'utf8');
if (/^\s*enableServerPlugins:\s*true\s*$/m.test(config)) {
    console.log('config.yaml 里 enableServerPlugins 已开启。重启酒馆后生效。');
} else {
    console.log('还需要在 config.yaml 里把 enableServerPlugins 改成 true，然后重启酒馆。');
}
