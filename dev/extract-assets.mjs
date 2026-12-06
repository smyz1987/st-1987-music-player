/**
 * 开发工具：从原版脚本（悬浮音乐播放器）里搬运样式表和 SVG 图标。
 * 把所有类名 / 变量名的前缀统一换成 mp1987-，避免和原脚本同时启用时撞 id。
 *
 * 用法：node dev/extract-assets.mjs <原脚本.content.txt>
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const src = process.argv[2];
if (!src || !fs.existsSync(src)) {
    console.error('用法: node dev/extract-assets.mjs <原脚本文件>');
    process.exit(1);
}
const text = fs.readFileSync(src, 'utf8');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// ---- CSS ----
const cssStart = text.indexOf('const CSS = `');
const cssEnd = text.indexOf('`;', cssStart);
if (cssStart < 0 || cssEnd < 0) throw new Error('找不到 CSS 模板');
let css = text.slice(cssStart + 'const CSS = `'.length, cssEnd);
css = css
    .replace(/\/\* =+ 样式定义 =+ \*\//g, '')
    .split('\n').map((l) => l.replace(/^ {8}/, '')).join('\n')
    .replace(/--th-mp-/g, '--mp1987-')
    .replace(/th-custom-music-player/g, 'mp1987-player')
    .replace(/th-music-player/g, 'mp1987-player')
    .replace(/th-floating-player-style/g, 'mp1987-style')
    .replace(/th-mp-/g, 'mp1987-')
    .replace(/th-pv-char/g, 'mp1987-pv-char')
    // 主题变量挂在 .mp1987-themed 上，这样挂在 body 下的右键菜单也能套用同一套配色
    .replace(/^.mp1987-player {/m, '.mp1987-themed {')
    .replace(/.mp1987-player(.theme-)/g, '.mp1987-themed$1')
    .trim();
const enhancePath = path.join(root, 'dev/enhance.css');
const enhance = fs.existsSync(enhancePath) ? fs.readFileSync(enhancePath, 'utf8') : '';

fs.writeFileSync(path.join(root, 'style.css'), `/*
 * 1987音乐播放器 —— 样式。
 * 播放器主体（.mp1987-player）和 9 套主题移植自「悬浮音乐播放器」（作者：嘬嘬），仅改了前缀。
 * 面板增强（进度条 / 搜索 / 换源 / 菜单 / 设置）在文件后半部分，源文件是 dev/enhance.css。
 */

${css}
${enhance}`, 'utf8');

// ---- 图标 ----
const iconStart = text.indexOf('const ICONS = {');
const iconEnd = text.indexOf('\n    };', iconStart);
if (iconStart < 0 || iconEnd < 0) throw new Error('找不到 ICONS');
const iconsBody = text
    .slice(iconStart + 'const ICONS = {'.length, iconEnd)
    .split('\n').map((l) => l.replace(/^ {8}/, '    ')).join('\n')
    .replace(/--th-mp-/g, '--mp1987-')
    .trim();
fs.writeFileSync(
    path.join(root, 'src/ui/icons.js'),
    `/**
 * 1987音乐播放器 —— SVG 图标。
 * 基础图标移植自「悬浮音乐播放器」（作者：嘬嘬），其余是为新功能补的。
 * 图标都继承 currentColor。
 */

export const ICONS = {
${iconsBody}
};

/** 额外图标（新功能用）。 */
export const ICONS2 = {
    search: '<svg viewBox="0 0 24 24"><path d="M15.5 14h-.79l-.28-.27C15.41 12.59 16 11.11 16 9.5 16 5.91 13.09 3 9.5 3S3 5.91 3 9.5 5.91 16 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z"/></svg>',
    swap: '<svg viewBox="0 0 24 24"><path d="M6.99 11L3 15l3.99 4v-3H14v-2H6.99v-3zM21 9l-3.99-4v3H10v2h7.01v3L21 9z"/></svg>',
    more: '<svg viewBox="0 0 24 24"><path d="M12 8c1.1 0 2-.9 2-2s-.9-2-2-2-2 .9-2 2 .9 2 2 2zm0 2c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm0 6c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2z"/></svg>',
    volume: '<svg viewBox="0 0 24 24"><path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z"/></svg>',
    mute: '<svg viewBox="0 0 24 24"><path d="M16.5 12c0-1.77-1.02-3.29-2.5-4.03v2.21l2.45 2.45c.03-.2.05-.41.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51C20.63 14.91 21 13.5 21 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3L3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06c1.38-.31 2.63-.95 3.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4L9.91 6.09 12 8.18V4z"/></svg>',
    up: '<svg viewBox="0 0 24 24"><path d="M4 12l1.41 1.41L11 7.83V20h2V7.83l5.58 5.59L20 12l-8-8-8 8z"/></svg>',
    down: '<svg viewBox="0 0 24 24"><path d="M20 12l-1.41-1.41L13 16.17V4h-2v12.17l-5.58-5.59L4 12l8 8 8-8z"/></svg>',
    close: '<svg viewBox="0 0 24 24"><path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"/></svg>',
    retry: '<svg viewBox="0 0 24 24"><path d="M12 5V1L7 6l5 5V7c3.31 0 6 2.69 6 6s-2.69 6-6 6-6-2.69-6-6H4c0 4.42 3.58 8 8 8s8-3.58 8-8-3.58-8-8-8z"/></svg>',
    sleep: '<svg viewBox="0 0 24 24"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 18c-4.41 0-8-3.59-8-8s3.59-8 8-8 8 3.59 8 8-3.59 8-8 8zm.5-13H11v6l5.25 3.15.75-1.23-4.5-2.67z"/></svg>',
    settings: '<svg viewBox="0 0 24 24"><path d="M19.14 12.94c.04-.3.06-.61.06-.94 0-.32-.02-.64-.07-.94l2.03-1.58c.18-.14.23-.41.12-.61l-1.92-3.32c-.12-.22-.37-.29-.59-.22l-2.39.96c-.5-.38-1.03-.7-1.62-.94l-.36-2.54c-.04-.24-.24-.41-.48-.41h-3.84c-.24 0-.43.17-.47.41l-.36 2.54c-.59.24-1.13.57-1.62.94l-2.39-.96c-.22-.08-.47 0-.59.22L2.74 8.87c-.12.21-.08.47.12.61l2.03 1.58c-.05.3-.09.63-.09.94s.02.64.07.94l-2.03 1.58c-.18.14-.23.41-.12.61l1.92 3.32c.12.22.37.29.59.22l2.39-.96c.5.38 1.03.7 1.62.94l.36 2.54c.05.24.24.41.48.41h3.84c.24 0 .44-.17.47-.41l.36-2.54c.59-.24 1.13-.56 1.62-.94l2.39.96c.22.08.47 0 .59-.22l1.92-3.32c.12-.22.07-.47-.12-.61l-2.01-1.58zM12 15.6c-1.98 0-3.6-1.62-3.6-3.6s1.62-3.6 3.6-3.6 3.6 1.62 3.6 3.6-1.62 3.6-3.6 3.6z"/></svg>',
    check: '<svg viewBox="0 0 24 24"><path d="M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z"/></svg>',
    trash: '<svg viewBox="0 0 24 24"><path d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z"/></svg>',
    link: '<svg viewBox="0 0 24 24"><path d="M3.9 12c0-1.71 1.39-3.1 3.1-3.1h4V7H7c-2.76 0-5 2.24-5 5s2.24 5 5 5h4v-1.9H7c-1.71 0-3.1-1.39-3.1-3.1zM8 13h8v-2H8v2zm9-6h-4v1.9h4c1.71 0 3.1 1.39 3.1 3.1s-1.39 3.1-3.1 3.1h-4V17h4c2.76 0 5-2.24 5-5s-2.24-5-5-5z"/></svg>',
    clock: '<svg viewBox="0 0 24 24"><path d="M11.99 2C6.47 2 2 6.48 2 12s4.47 10 9.99 10C17.52 22 22 17.52 22 12S17.52 2 11.99 2zM12 20c-4.42 0-8-3.58-8-8s3.58-8 8-8 8 3.58 8 8-3.58 8-8 8zm.5-13H11v6l5.25 3.15.75-1.23-4.5-2.67z"/></svg>',
    music: '<svg viewBox="0 0 24 24"><path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z"/></svg>',
    drag: '<svg viewBox="0 0 24 24"><path d="M20 9H4v2h16V9zM4 15h16v-2H4v2z"/></svg>',
    plus: '<svg viewBox="0 0 24 24"><path d="M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z"/></svg>',
    stop: '<svg viewBox="0 0 24 24"><path d="M6 6h12v12H6z"/></svg>',
    warning: '<svg viewBox="0 0 24 24"><path d="M1 21h22L12 2 1 21zm12-3h-2v-2h2v2zm0-4h-2v-4h2v4z"/></svg>',
    expand: '<svg viewBox="0 0 24 24"><path d="M7 14l5-5 5 5H7z"/></svg>',
    play_small: '<svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>',
    download: '<svg viewBox="0 0 24 24"><path d="M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z"/></svg>',
    file: '<svg viewBox="0 0 24 24"><path d="M14 2H6c-1.1 0-1.99.9-1.99 2L4 20c0 1.1.89 2 1.99 2H18c1.1 0 2-.9 2-2V8l-6-6zm2 16H8v-2h8v2zm0-4H8v-2h8v2zm-3-5V3.5L18.5 9H13z"/></svg>',
};

/** 取图标（ICONS 优先，其次 ICONS2）。 */
export function icon(name) {
    return ICONS[name] || ICONS2[name] || '';
}
`, 'utf8');

console.log('style.css   ', fs.statSync(path.join(root, 'style.css')).size, 'bytes');
console.log('icons.js    ', fs.statSync(path.join(root, 'src/ui/icons.js')).size, 'bytes');
