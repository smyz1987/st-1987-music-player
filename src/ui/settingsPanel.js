/**
 * 1987音乐播放器 —— 酒馆「扩展」抽屉里的设置面板。
 * 每次 render() 整体重画（设置项不多，省得做双向绑定），事件用 data-act / data-set 委托。
 */

import { DISPLAY_NAME, VERSION, SOURCE_INFO, sourceLabel } from '../constants.js';
import { icon } from './icons.js';
import { escapeHtml, downloadText, copyText, fmtBitrate } from '../util.js';
import { scanSongTags } from '../chat.js';

const SAMPLE_TAG = '那么我为你唱一首吧。[点一首歌: 晴天 - 周杰伦] 希望你喜欢。';

const setPath = (obj, path, value) => {
    const keys = path.split('.');
    let cur = obj;
    for (let i = 0; i < keys.length - 1; i++) cur = cur[keys[i]];
    cur[keys[keys.length - 1]] = value;
};
const getPath = (obj, path) => path.split('.').reduce((o, k) => (o == null ? o : o[k]), obj);

export function createSettingsPanel({ settings, store, engine, actions = {} }) {
    const st = settings.state;
    const root = document.createElement('div');
    root.id = 'mp1987-settings-root';
    root.innerHTML = `
        <div class="inline-drawer wide100p">
            <div class="inline-drawer-toggle inline-drawer-header">
                <b>${DISPLAY_NAME}</b>
                <i class="fa-solid fa-circle-chevron-down inline-drawer-icon down"></i>
            </div>
            <div class="inline-drawer-content">
                <div class="mp1987-setting" id="mp1987-setting-body"></div>
            </div>
        </div>
    `;
    const body = root.querySelector('#mp1987-setting-body');

    /** @type {Awaited<ReturnType<engine.status>>|null} */
    let status = null;
    let statusLoading = false;
    /** @type {object|null} */
    let diag = null;
    let diagLoading = false;

    async function refreshStatus() {
        if (statusLoading) return;
        statusLoading = true;
        try {
            status = await engine.status();
        } catch {
            status = null;
        }
        statusLoading = false;
        render();
    }

    // -------------------------------------------------------------------------
    // 各分区
    // -------------------------------------------------------------------------

    const check = (path, label, help = '') =>
        `<label class="mp1987-set-check"><input type="checkbox" data-set="${path}" ${getPath(st, path) ? 'checked' : ''}><span>${label}</span></label>${help ? `<div class="mp1987-set-help">${help}</div>` : ''}`;
    const btn = (act, label, extra = '') => `<button type="button" class="menu_button mp1987-btn2" data-act="${act}" ${extra}>${label}</button>`;

    function sectionStatus() {
        const mode = status ? status.mode : '…';
        const badge =
            mode === 'plugin'
                ? `<span class="mp1987-badge ok">服务端插件 · 已连接 v${escapeHtml(status.pluginVersion || '')}</span>`
                : mode === 'direct'
                  ? '<span class="mp1987-badge warn">浏览器直连 · 没装服务端插件</span>'
                  : '<span class="mp1987-badge">检测中…</span>';
        const quota = status ? `GD音乐台剩余额度：约 ${status.gdQuota} 次 / 5 分钟` : '';
        const install =
            mode === 'direct'
                ? `<details class="mp1987-install-details">
                        <summary>想导入酷狗 / QQ / B 站链接、全平台换源？装服务端插件</summary>
                        <div class="mp1987-install">
                            <ol style="margin:4px 0 0;padding-left:20px;line-height:1.8;">
                                <li>把扩展目录里的 <code>server/1987-music</code> 整个文件夹复制到酒馆根目录的 <code>plugins</code> 文件夹里（和 <code>server.js</code> 同级，没有 <code>plugins</code> 就新建一个）；</li>
                                <li>确认 <code>config.yaml</code> 里 <code>enableServerPlugins: true</code>；</li>
                                <li>重启酒馆，刷新页面，再点上面的「重新检测」。</li>
                            </ol>
                        </div>
                    </details>`
                : '';
        return `
            <div class="mp1987-set-card">
                <div class="mp1987-set-title">${DISPLAY_NAME} <span class="mp1987-set-sub">v${VERSION}</span></div>
                <div class="mp1987-set-row between">
                    <div class="mp1987-set-row" style="flex-wrap:wrap;gap:8px">${badge}<span class="mp1987-set-help" style="margin:0">${quota}</span></div>
                    ${btn('reprobe', '重新检测')}
                </div>
                ${install}
            </div>`;
    }

    function sectionSources() {
        const enabled = st.sources || [];
        const disabled = SOURCE_INFO.filter((s) => !enabled.includes(s.id)).map((s) => s.id);
        const rows = [...enabled, ...disabled]
            .map((id, i) => {
                const s = SOURCE_INFO.find((x) => x.id === id) || { id, name: id, desc: '' };
                const on = enabled.includes(id);
                return `<div class="mp1987-src${on ? '' : ' off'}">
                    <label class="mp1987-set-check" style="flex:0 0 auto;margin:0" title="${on ? '已启用' : '已关闭'}"><input type="checkbox" data-src-toggle="${escapeHtml(id)}" ${on ? 'checked' : ''}></label>
                    <span class="mp1987-src-name">${escapeHtml(s.name)}</span>
                    <span class="mp1987-src-desc">${escapeHtml(s.desc)}</span>
                    <span class="mp1987-src-ops">
                        <button type="button" class="menu_button mp1987-icon-btn" data-act="src-up" data-id="${escapeHtml(id)}" title="提高优先级" ${!on || i === 0 ? 'disabled' : ''}>${icon('up')}</button>
                        <button type="button" class="menu_button mp1987-icon-btn" data-act="src-down" data-id="${escapeHtml(id)}" title="降低优先级" ${!on || i === enabled.length - 1 ? 'disabled' : ''}>${icon('down')}</button>
                    </span>
                </div>`;
            })
            .join('');
        const custom = (st.customSources || [])
            .map(
                (c, i) => `<div class="mp1987-custom-row">
                    <span class="mp1987-src-name">${escapeHtml(c.name || '自定义音源')}</span>
                    <span class="mp1987-src-desc" style="min-width:0;word-break:break-all">${escapeHtml(c.base)}（${c.style === 'metowolf' ? 'Meting 原版' : 'injahow 版'}）</span>
                    <button type="button" class="menu_button mp1987-icon-btn" data-act="custom-del" data-id="${i}" title="删除">${icon('trash')}</button>
                </div>`,
            )
            .join('');
        return `
            <div class="mp1987-set-card">
                <div class="mp1987-set-title">音源管理 <span class="mp1987-set-sub">从上到下依次尝试；直连平台拿不到完整版时自动换下一家</span></div>
                <div class="mp1987-set-row" style="flex-direction:column;align-items:stretch;gap:6px">${rows}</div>
                <div class="mp1987-set-row">${check('playback.alwaysProxy', '音频一律走酒馆中转（个别网络环境下直连被拦时打开）')}</div>
                <div class="mp1987-set-row">${btn('clear-cache', '清空解析缓存')}</div>
            </div>
            <div class="mp1987-set-card">
                <div class="mp1987-set-title">自定义公共音源 <span class="mp1987-set-sub">Meting 协议接口，可不填；失效的记得删</span></div>
                <div class="mp1987-set-help">网上有人免费维护的 Meting 接口，填地址进来就加进「公共音源池」。只要它允许跨域，不装插件也能用。</div>
                <div class="mp1987-custom-list">${custom}</div>
                <div class="mp1987-custom-row">
                    <input type="text" class="text_pole mp1987-custom-name" id="mp1987-custom-name" placeholder="名字（可选）" maxlength="30">
                    <input type="text" class="text_pole" id="mp1987-custom-base" placeholder="https://xxx.example/meting/?server=:server&type=:type&id=:id&r=:r" spellcheck="false">
                    <select class="text_pole" id="mp1987-custom-style" style="flex:0 0 auto;width:auto">
                        <option value="injahow">injahow 版</option>
                        <option value="metowolf">Meting 原版</option>
                    </select>
                    ${btn('custom-add', '添加')}
                </div>
            </div>`;
    }

    function sectionPlayback() {
        return `
            <div class="mp1987-set-card">
                <div class="mp1987-set-title">播放</div>
                <div class="mp1987-set-row">${check('playback.autoplayOnStart', '打开酒馆 / 切换聊天时自动开始播放', '前提是列表里有歌，并且浏览器允许自动播放（没和页面交互过时浏览器会拦着，点一下播放键就行）')}</div>
                <div class="mp1987-set-row">${check('playback.resumePosition', '从上次停下的位置继续播')}</div>
                <div class="mp1987-set-row">${check('playback.skipTrial', '只有试听版时跳过，直接换下一首')}</div>
                <div class="mp1987-set-row">${check('playback.autoSkipFailed', '放不出来时自动跳下一首', '连续 3 首都失败就停下，不会把整张列表刷完')}</div>
                <div class="mp1987-set-row between">
                    <span class="mp1987-set-label">悬浮播放器</span>
                    ${btn('toggle-player', st.showPlayer ? '隐藏播放器' : '显示播放器')}
                    ${btn('reset-pos', '位置复位')}
                </div>
                <div class="mp1987-set-help">键盘快捷键（焦点在播放器里时）：空格 播放/暂停，← → 切歌，↑ ↓ 调音量，M 静音，L 开关歌词。</div>
            </div>`;
    }

    function sectionLyrics() {
        const off = Number(st.lyric.offset) || 0;
        const size = Math.max(12, Math.min(20, Math.round(Number(st.lyric.fontSize) || 14)));
        const gap = Math.max(1, Math.min(2, Number(st.lyric.lineGap) || 1.3));
        return `
            <div class="mp1987-set-card">
                <div class="mp1987-set-title">歌词</div>
                <div class="mp1987-set-row between">
                    <span class="mp1987-set-label">全局偏移（秒）</span>
                    <input type="number" class="text_pole" id="mp1987-lyric-offset" min="-10" max="10" step="0.5" value="${off}" style="width:90px">
                </div>
                <div class="mp1987-set-row between">
                    <span class="mp1987-set-label">字号</span>
                    <input type="range" class="mp1987-set-range" id="mp1987-lyric-size" min="12" max="20" step="1" value="${size}">
                    <span class="mp1987-set-value" id="mp1987-lyric-size-val">${size}px</span>
                </div>
                <div class="mp1987-set-row between">
                    <span class="mp1987-set-label">行距</span>
                    <input type="range" class="mp1987-set-range" id="mp1987-lyric-gap" min="1" max="2" step="0.1" value="${gap}">
                    <span class="mp1987-set-value" id="mp1987-lyric-gap-val">${gap.toFixed(1)}</span>
                </div>
                <div class="mp1987-set-help">歌词比声音出得早，就调大（+）；比声音晚，就调小（−）。也可以在歌词面板的工具栏里按 − / + 快速微调，点中间的数字归零。字号和行距对面板和悬浮歌词同时生效。</div>
            </div>`;
    }

    function sectionDiagnostics() {
        const track = store.get(st.currentId) || store.all[0] || null;
        const card = (inner) => `
            <div class="mp1987-set-card">
                <div class="mp1987-set-title">音源诊断 <span class="mp1987-set-sub">排查「这首歌为什么放不出来」</span></div>
                <div class="mp1987-set-help">对当前歌曲做一次「不读缓存、深度解析」，把每个音源实际返回的结果列出来。诊断会重新访问网络，可能花几秒。</div>
                <div class="mp1987-set-row between">
                    <span class="mp1987-set-label">诊断对象：${track ? `${escapeHtml(track.title)}${track.artist ? ` - ${escapeHtml(track.artist)}` : ''}` : '（列表里还没有歌）'}</span>
                    ${btn('diag-run', diagLoading ? '诊断中…' : '开始诊断', track && !diagLoading ? '' : 'disabled')}
                    ${diag ? btn('diag-copy', '复制结果') : ''}
                </div>
                ${inner}
            </div>`;
        if (diagLoading) return card('<div class="mp1987-diag"><div class="mp1987-diag-row">正在逐个音源解析…</div></div>');
        if (!diag) return card('');
        const notes = Array.isArray(diag.notes) ? diag.notes : [];
        const streams = Array.isArray(diag.streams) ? diag.streams : [];
        const mode = diag.mode === 'plugin' ? '服务端插件' : '浏览器直连';
        const head = `<div class="mp1987-diag-row">模式：${mode} · 用时 ${Number(diag.elapsedMs) || 0} ms · ${diag.ok ? `找到 ${streams.length} 个地址` : '没找到可播地址'}${diag.trialOnly ? '（只有试听）' : ''}</div>`;
        const noteRows = notes.length ? notes.map((n) => `<div class="mp1987-diag-row mp1987-diag-note">· ${escapeHtml(n)}</div>`).join('') : '';
        const streamRows = streams.length
            ? streams
                  .map((s) => {
                      const meta = [s.trial ? '试听片段' : s.verified ? '已验证能播' : '未验证', fmtBitrate(s.bitrate) ? `${fmtBitrate(s.bitrate)}k` : '', s.directOk === false ? '需中转' : ''].filter(Boolean).join(' · ');
                      return `<div class="mp1987-diag-stream"><span class="mp1987-diag-name">${escapeHtml(sourceLabel(s))}</span><span class="mp1987-diag-meta">${escapeHtml(meta)}</span></div>`;
                  })
                  .join('')
            : `<div class="mp1987-diag-row mp1987-diag-note">${diag.ok ? '' : '所有音源都没有返回可播地址。'}</div>`;
        return card(`<div class="mp1987-diag">${head}${noteRows}${streamRows}</div>`);
    }

    function sectionChat() {
        const sample = scanSongTags(SAMPLE_TAG, st.chat.pattern);
        const sampleText = sample.length ? sample.map((t) => `${t.title} / ${t.artist || '（没写歌手）'}`).join('；') : '（示例匹配不到任何标签）';
        return `
            <div class="mp1987-set-card">
                <div class="mp1987-set-title">聊天联动</div>
                <div class="mp1987-set-row">${check('chat.enabled', '识别点歌标签 <code>[点一首歌: 歌名 - 歌手]</code>', 'AI 回复里出现这个标签就自动加进列表。把这句话发给你的角色卡就能用：「想放歌的时候输出 [点一首歌: 歌名 - 歌手]」')}</div>
                <div class="mp1987-set-row">${check('chat.autoplay', '点到新歌时自动播放（只在空闲时）')}</div>
                <div class="mp1987-set-row">${check('chat.smartPick', '根据剧情自动选歌（会调用一次模型）', 'AI 回复里没有点歌标签时，让它看最近几段剧情，从歌单里挑一首最贴合的；歌单里没有就推荐一首真实存在的歌。默认关闭，避免意外消耗额度。')}</div>
                <div class="mp1987-set-row between">
                    <span class="mp1987-set-label">自动选歌最短间隔</span>
                    <input type="number" class="text_pole" id="mp1987-smart-gap" min="0" max="60" step="1" value="${Math.max(0, Math.min(60, Math.round(Number(st.chat.smartPickGap) || 0)))}" style="width:72px">
                    <span class="mp1987-set-help" style="margin:0">分钟</span>
                </div>
                <div class="mp1987-set-row">${btn('smart-try', '现在分析剧情选一首')}</div>
                <div class="mp1987-set-row">${check('chat.scanUser', '也识别你自己发的消息')}</div>
                <div class="mp1987-set-label" style="margin-top:2px">自定义标签写法（正则，留空用默认；两个分组 = 歌名 / 歌手）</div>
                <input type="text" class="text_pole wide100p" id="mp1987-chat-pattern" value="${escapeHtml(st.chat.pattern || '')}" placeholder="\\[点一首歌[:：]\\s*(.+)\\s*-\\s*(.+)\\]" spellcheck="false">
                <div class="mp1987-set-help">示例：<code>[点一首歌: 晴天 - 周杰伦]</code> → ${escapeHtml(sampleText)}</div>
            </div>`;
    }

    function sectionBindings() {
        const chat = actions.chat;
        if (!chat) return '';
        const b = chat.bindings();
        const cur = chat.currentSwipe();
        const rows = Object.entries(b.openings)
            .sort((a, c) => Number(a[0]) - Number(c[0]))
            .map(([idx, id]) => {
                const t = store.get(id);
                return `<div class="mp1987-bind-row">
                    <span class="mp1987-bind-idx">第 ${Number(idx) + 1} 个开场白</span>
                    <span class="mp1987-bind-name">${t ? `${escapeHtml(t.title)} - ${escapeHtml(t.artist || '未知歌手')}` : '<i>歌已经不在列表里</i>'}</span>
                    <button type="button" class="menu_button mp1987-icon-btn" data-act="bind-del" data-id="${Number(idx)}" title="解除">${icon('close')}</button>
                </div>`;
            })
            .join('');
        const silent = b.silent.map((n) => `第 ${n + 1} 个`).join('、');
        return `
            <div class="mp1987-set-card">
                <div class="mp1987-set-title">开场白 BGM <span class="mp1987-set-sub">只对当前这个聊天生效</span></div>
                <div class="mp1987-set-help">角色卡有多个开场白时，可以把歌单里的歌绑到某一个开场白上：左右滑到它就自动放那首歌。绑定方法：在播放列表里点某首歌右边的「⋯」→「绑定到当前开场白」。</div>
                <div class="mp1987-bind-list">${rows || '<div class="mp1987-set-help">还没有绑定。</div>'}</div>
                <div class="mp1987-set-row between">
                    <span class="mp1987-set-label">${b.silent.includes(cur) ? `当前是第 ${cur + 1} 个开场白，已设成「安静」` : `当前是第 ${cur + 1} 个开场白`}${silent ? `（安静：${silent}）` : ''}</span>
                    ${btn('silent-toggle', b.silent.includes(cur) ? '取消「安静」' : '把这个开场白设成「安静」')}
                </div>
            </div>`;
    }

    function sectionData() {
        return `
            <div class="mp1987-set-card">
                <div class="mp1987-set-title">数据 <span class="mp1987-set-sub">列表里有 ${store.length} 首</span></div>
                <div class="mp1987-set-row">
                    ${btn('export', '导出歌单')}
                    ${btn('import', '导入歌单')}
                    ${btn('clear', '清空列表')}
                    ${btn('reset-all', '恢复默认设置', 'style="margin-left:auto"')}
                </div>
                <div class="mp1987-set-help">歌单和设置都保存在酒馆的 settings.json 里，跟着备份走。导出的 JSON 可以分享给别人导入。</div>
            </div>`;
    }

    function render() {
        body.innerHTML = [sectionStatus(), sectionSources(), sectionDiagnostics(), sectionPlayback(), sectionLyrics(), sectionChat(), sectionBindings(), sectionData()].join('');
    }

    // -------------------------------------------------------------------------
    // 事件
    // -------------------------------------------------------------------------

    const fileImport = () => {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.json,.txt,application/json,text/plain';
        input.onchange = async () => {
            const file = input.files?.[0];
            if (!file) return;
            const r = store.importText(await file.text());
            actions.toast?.(r.error ? r.error : `导入了 ${r.added} 首${r.dup ? `，${r.dup} 首重复已跳过` : ''}`, r.error ? 'error' : r.added ? 'success' : 'info');
            render();
        };
        input.click();
    };

    body.addEventListener('change', (e) => {
        const t = e.target;
        if (t.matches('input[type="checkbox"][data-set]')) {
            setPath(st, t.dataset.set, t.checked);
            settings.save();
            render();
        } else if (t.matches('input[data-src-toggle]')) {
            const id = t.dataset.srcToggle;
            if (!t.checked && st.sources.length <= 1) {
                t.checked = true;
                actions.toast?.('至少要留一个音源', 'warning');
                return;
            }
            const list = st.sources.filter((x) => x !== id);
            if (t.checked) list.push(id);
            st.sources = list;
            settings.save();
            render();
        } else if (t.id === 'mp1987-lyric-offset') {
            t.value = String(st.lyric.offset);
        }
    });
    body.addEventListener('input', (e) => {
        if (e.target.id === 'mp1987-chat-pattern') {
            st.chat.pattern = e.target.value;
            settings.save();
        } else if (e.target.id === 'mp1987-lyric-offset') {
            const v = Number(e.target.value);
            st.lyric.offset = Number.isFinite(v) ? Math.max(-10, Math.min(10, Math.round(v * 10) / 10)) : 0;
            settings.save();
        } else if (e.target.id === 'mp1987-lyric-size') {
            st.lyric.fontSize = Math.max(12, Math.min(20, Math.round(Number(e.target.value) || 14)));
            const val = body.querySelector('#mp1987-lyric-size-val');
            if (val) val.textContent = `${st.lyric.fontSize}px`;
            settings.save();
            actions.onLyricStyle?.();
        } else if (e.target.id === 'mp1987-lyric-gap') {
            st.lyric.lineGap = Math.max(1, Math.min(2, Math.round((Number(e.target.value) || 1.3) * 10) / 10));
            const val = body.querySelector('#mp1987-lyric-gap-val');
            if (val) val.textContent = st.lyric.lineGap.toFixed(1);
            settings.save();
            actions.onLyricStyle?.();
        } else if (e.target.id === 'mp1987-smart-gap') {
            const v = Number(e.target.value);
            st.chat.smartPickGap = Number.isFinite(v) ? Math.max(0, Math.min(60, Math.round(v))) : 3;
            settings.save();
        }
    });

    body.addEventListener('click', async (e) => {
        const b = e.target.closest('[data-act]');
        if (!b) return;
        const act = b.dataset.act;
        const id = b.dataset.id;
        switch (act) {
            case 'reprobe':
                status = null;
                render();
                await engine.reprobe();
                await refreshStatus();
                actions.onEngineChange?.();
                break;
            case 'src-up':
            case 'src-down': {
                const list = [...st.sources];
                const i = list.indexOf(id);
                const j = act === 'src-up' ? i - 1 : i + 1;
                if (i >= 0 && j >= 0 && j < list.length) [list[i], list[j]] = [list[j], list[i]];
                st.sources = list;
                settings.save();
                render();
                break;
            }
            case 'custom-add': {
                const base = body.querySelector('#mp1987-custom-base')?.value.trim() || '';
                if (!/^https?:\/\/[^\s]+$/i.test(base)) {
                    actions.toast?.('地址要以 http:// 或 https:// 开头', 'error');
                    return;
                }
                const name = body.querySelector('#mp1987-custom-name')?.value.trim() || '';
                const style = body.querySelector('#mp1987-custom-style')?.value || 'injahow';
                st.customSources = [...(st.customSources || []), { name, base, style }];
                settings.save();
                await engine.clearCaches();
                render();
                actions.toast?.('已添加自定义音源', 'success');
                break;
            }
            case 'custom-del': {
                const list = [...(st.customSources || [])];
                list.splice(Number(id), 1);
                st.customSources = list;
                settings.save();
                await engine.clearCaches();
                render();
                break;
            }
            case 'clear-cache': {
                const r = await engine.clearCaches();
                actions.toast?.(r?.ok ? '解析缓存已清空' : r?.message || '清空失败', r?.ok ? 'success' : 'error');
                break;
            }
            case 'diag-run': {
                const track = store.get(st.currentId) || store.all[0];
                if (!track || diagLoading) return;
                diagLoading = true;
                diag = null;
                render();
                const r = await engine.resolve(track, { noCache: true, deep: true });
                diag = { ...r, track: { title: track.title, artist: track.artist } };
                diagLoading = false;
                render();
                break;
            }
            case 'diag-copy': {
                if (!diag) return;
                const ok = await copyText(JSON.stringify(diag, null, 2));
                actions.toast?.(ok ? '诊断结果已复制到剪贴板' : '复制失败', ok ? 'success' : 'error');
                break;
            }
            case 'smart-try': {
                if (typeof actions.smartPickNow !== 'function') {
                    actions.toast?.('当前环境不支持调用模型', 'warning');
                    break;
                }
                const track = await actions.smartPickNow();
                if (!track) actions.toast?.('这次没选出合适的歌', 'info');
                break;
            }
            case 'toggle-player':
                actions.togglePlayer?.();
                render();
                break;
            case 'reset-pos':
                actions.resetPosition?.();
                break;
            case 'export':
                downloadText(`1987歌单-${new Date().toISOString().slice(0, 10)}.json`, store.toJSON());
                break;
            case 'import':
                fileImport();
                break;
            case 'clear':
                if (await actions.confirmClear?.()) render();
                break;
            case 'reset-all':
                if (await actions.confirmReset?.()) {
                    status = null;
                    render();
                }
                break;
            case 'bind-del':
                actions.chat?.unbindOpening(Number(id));
                render();
                break;
            case 'silent-toggle':
                actions.chat?.toggleSilent(actions.chat.currentSwipe());
                render();
                break;
            default:
                break;
        }
    });

    render();
    refreshStatus();

    return {
        root,
        render,
        refreshStatus,
        destroy() {
            root.remove();
        },
    };
}
