/**
 * 1987音乐播放器 —— 播放器下方的下拉面板：列表 / 搜索 / 换源。
 * 列表页沿用了原版的「粘贴链接或歌名+歌手」输入框，其余是新增的。
 */

import { platformName, sourceLabel, viaName } from '../constants.js';
import { icon } from './icons.js';
import { escapeHtml, fmtTime, fmtBitrate, looksLikeLink, extractLinks, showMenu, isTouch, downloadText, safeInsets } from '../util.js';
import { parseBulkText } from '../store.js';

const TABS = [
    ['list', '列表'],
    ['search', '搜索'],
    ['recent', '最近'],
    ['swap', '换源'],
];
/** 列表面板最多这么高；空间不够时由 layout() 压缩。 */
const MAX_PANEL_H = 420;

export function createPanelsView({ view, player, store, settings, engine, actions = {} }) {
    const st = settings.state;
    const doc = document;

    const panel = doc.createElement('div');
    panel.className = 'mp1987-playlist';
    panel.id = 'mp1987-playlist-panel';
    panel.innerHTML = `
        <div class="mp1987-tabs">
            ${TABS.map(([id, name]) => `<button type="button" class="mp1987-tab" data-tab="${id}">${name}</button>`).join('')}
            <span class="mp1987-tab-spacer"></span>
            <span class="mp1987-volume-inline" title="音量">
                <span class="mp1987-volume-inline-ic">${icon('volume')}</span>
                <input type="range" class="mp1987-volume-range" id="mp1987-volume-inline" min="0" max="100" step="1" aria-label="音量">
            </span>
            <button type="button" class="mp1987-tab-icon" id="mp1987-panel-more" title="歌单菜单">${icon('more')}</button>
        </div>
        <div class="mp1987-tabpage" data-page="list">
            <div class="mp1987-playlist-input-area">
                <textarea class="mp1987-add-input" id="mp1987-add-input" rows="2" placeholder="粘贴分享链接（网易云 / 酷狗 / QQ / B 站），或「歌名+歌手」，一行一首"></textarea>
                <button type="button" class="mp1987-add-btn" id="mp1987-add-btn" title="添加到列表">+</button>
            </div>
            <div class="mp1987-mode-hint" id="mp1987-mode-hint" hidden></div>
            <div class="mp1987-list-tools">
                <input type="text" class="mp1987-filter" id="mp1987-filter" placeholder="在列表里找…">
                <button type="button" class="mp1987-tool-icon" id="mp1987-pin-filter" title="只看收藏">${icon('pin')}</button>
                <select class="mp1987-sort-select" id="mp1987-sort" title="排序">
                    <option value="manual">手动排序</option>
                    <option value="name">按歌名</option>
                    <option value="artist">按歌手</option>
                    <option value="added">最近添加</option>
                </select>
                <button type="button" class="mp1987-tool-icon" id="mp1987-batch-toggle" title="批量选择">${icon('check')}</button>
                <span class="mp1987-count" id="mp1987-count"></span>
            </div>
            <div class="mp1987-batch-bar" id="mp1987-batch-bar" hidden>
                <button type="button" class="mp1987-mini-btn" id="mp1987-batch-all">全选</button>
                <span class="mp1987-count" id="mp1987-batch-count"></span>
                <button type="button" class="mp1987-mini-btn" id="mp1987-batch-del">删除选中</button>
                <button type="button" class="mp1987-mini-btn" id="mp1987-batch-cancel">取消</button>
            </div>
            <div class="mp1987-playlist-list" id="mp1987-playlist-list"></div>
        </div>
        <div class="mp1987-tabpage" data-page="search">
            <div class="mp1987-search-bar">
                <input type="text" class="mp1987-search-input" id="mp1987-search-input" placeholder="搜歌名 / 歌手" autocomplete="off">
                <button type="button" class="mp1987-add-btn" id="mp1987-search-btn" title="搜索">${icon('search')}</button>
            </div>
            <div class="mp1987-search-history" id="mp1987-search-history" hidden></div>
            <div class="mp1987-search-chips" id="mp1987-search-chips"></div>
            <div class="mp1987-playlist-list mp1987-search-list" id="mp1987-search-list"></div>
        </div>
        <div class="mp1987-tabpage" data-page="recent">
            <div class="mp1987-recent-head">
                <span class="mp1987-set-label">最近播放</span>
                <span class="mp1987-count" id="mp1987-recent-count"></span>
                <button type="button" class="mp1987-mini-btn" id="mp1987-recent-clear" title="清空最近播放">清空</button>
            </div>
            <div class="mp1987-playlist-list" id="mp1987-recent-list"></div>
        </div>
        <div class="mp1987-tabpage" data-page="swap">
            <div class="mp1987-swap-head" id="mp1987-swap-head"></div>
            <div class="mp1987-playlist-list" id="mp1987-swap-list"></div>
        </div>
    `;
    view.mount(panel);

    const $ = (id) => panel.querySelector(`#${id}`);
    const tabButtons = [...panel.querySelectorAll('.mp1987-tab')];
    const pages = [...panel.querySelectorAll('.mp1987-tabpage')];
    const listEl = $('mp1987-playlist-list');
    const countEl = $('mp1987-count');
    const filterEl = $('mp1987-filter');
    const inputEl = $('mp1987-add-input');
    const searchInput = $('mp1987-search-input');
    const searchList = $('mp1987-search-list');
    const searchChips = $('mp1987-search-chips');
    const swapHead = $('mp1987-swap-head');
    const swapList = $('mp1987-swap-list');
    const addBtnEl = $('mp1987-add-btn');
    const volumeInline = $('mp1987-volume-inline');
    const modeHint = $('mp1987-mode-hint');
    const recentList = $('mp1987-recent-list');
    const recentCount = $('mp1987-recent-count');
    const pinFilter = $('mp1987-pin-filter');
    const sortSelect = $('mp1987-sort');
    const batchToggle = $('mp1987-batch-toggle');
    const batchBar = $('mp1987-batch-bar');
    const batchCount = $('mp1987-batch-count');
    const searchHistory = $('mp1987-search-history');

    let tab = 'list';
    let filterText = '';
    let pinnedOnly = false;
    let sortMode = 'manual';
    let batchMode = false;
    /** @type {Set<string>} */
    const selected = new Set();
    let searchCtrl = null;
    let swapCtrl = null;
    let searchToken = 0;
    /** @type {{keyword:string, groups:object, order:string[], mode:string}|null} */
    let searchResult = null;
    let searchPlatform = '';
    /** @type {{track:object, keyword:string, matches:object, order:string[]}|null} */
    let swapData = null;
    let swapLoading = false;
    let swapToken = 0;

    // -------------------------------------------------------------------------
    // 开关 / 标签页
    // -------------------------------------------------------------------------

    const isOpen = () => panel.classList.contains('show');

    /** 空间够不够：不够就往上弹，并压一下高度。 */
    function layout() {
        const up = view.updatePanelsDirection(MAX_PANEL_H + (st.lyric.enabled ? 150 : 0));
        const rect = view.root.getBoundingClientRect();
        const safe = safeInsets();
        const free = up ? rect.top - 8 - safe.top : window.innerHeight - rect.bottom - 8 - safe.bottom;
        const lyricsH = st.lyric.enabled ? 160 : 0;
        panel.style.maxHeight = `${Math.round(Math.min(MAX_PANEL_H, Math.max(170, free - lyricsH)))}px`;
    }

    function showTab(name) {
        tab = TABS.some(([id]) => id === name) ? name : 'list';
        for (const b of tabButtons) b.classList.toggle('active', b.dataset.tab === tab);
        for (const p of pages) p.classList.toggle('show', p.dataset.page === tab);
        if (tab === 'list') renderList();
        if (tab === 'recent') renderRecent();
        if (tab === 'swap') renderSwap();
        if (tab === 'search') {
            setTimeout(() => searchInput.focus(), 50);
            renderSearchHistory();
        }
    }

    function open(name = 'list', opts = {}) {
        if (name === 'swap') {
            if (opts.track) setSwapTrack(opts.track);
            if (swapData && !swapData.searched && !swapLoading) loadSwap(true);
        }
        view.setExpanded(true);
        panel.classList.add('show');
        view.el.listBtn.classList.add('active');
        view.root.classList.remove('mini');
        layout();
        showTab(name);
        if (name === 'list') {
            renderList();
            setTimeout(() => {
                if (!isTouch()) inputEl.focus();
                scrollToCurrent();
            }, 60);
        }
    }

    function close() {
        panel.classList.remove('show');
        view.el.listBtn.classList.remove('active');
        if (view.isExpanded()) view.wake();
    }

    function toggle(name = 'list') {
        if (isOpen() && (tab === name || name === 'list')) close();
        else open(name);
    }

    for (const b of tabButtons) b.addEventListener('click', (e) => { e.stopPropagation(); showTab(b.dataset.tab); });
    // 面板里按下鼠标不要触发播放器拖拽
    panel.addEventListener('pointerdown', (e) => e.stopPropagation());
    panel.addEventListener('keydown', (e) => e.stopPropagation());

    const onResize = () => { if (isOpen()) layout(); };
    window.addEventListener('resize', onResize);
    // 手机键盘弹出 / 地址栏收缩时 window.innerHeight 不一定变，visualViewport 更准
    window.visualViewport?.addEventListener('resize', onResize);

    // -------------------------------------------------------------------------
    // 列表
    // -------------------------------------------------------------------------

    const statusDot = (t) => (t.status ? `<span class="mp1987-dot ${t.status}" title="${t.status === 'ok' ? '上次能播' : t.status === 'trial' ? '上次只有试听版' : '上次没找到音源'}${t.via ? `（${escapeHtml(t.via.split('/').map(viaName).join(' / '))}）` : ''}"></span>` : '<span class="mp1987-dot"></span>');

    /** 当前筛选 / 排序后的列表（只影响显示，不改动歌单本身）。 */
    function visibleTracks() {
        const all = store.all;
        const q = filterText.trim().toLowerCase();
        let items = pinnedOnly ? all.filter((t) => t.pinned) : all.slice();
        if (q) items = items.filter((t) => `${t.title} ${t.artist}`.toLowerCase().includes(q));
        if (sortMode === 'name') items.sort((a, b) => String(a.title).localeCompare(String(b.title), 'zh-Hans-CN'));
        else if (sortMode === 'artist') items.sort((a, b) => String(a.artist).localeCompare(String(b.artist), 'zh-Hans-CN'));
        else if (sortMode === 'added') items.sort((a, b) => (Number(b.addedAt) || 0) - (Number(a.addedAt) || 0));
        return items;
    }

    function updateBatchBar() {
        batchBar.hidden = !batchMode;
        batchToggle.classList.toggle('active', batchMode);
        if (!batchMode) return;
        batchCount.textContent = `已选 ${selected.size} 首`;
        const ids = visibleTracks().map((t) => t.id);
        const allOn = ids.length > 0 && ids.every((id) => selected.has(id));
        $('mp1987-batch-all').textContent = allOn ? '取消全选' : '全选';
        $('mp1987-batch-del').disabled = selected.size === 0;
    }

    function renderList() {
        const all = store.all;
        const curId = player.track?.id;
        const items = visibleTracks();
        const q = filterText.trim();
        // 排序不是「手动」、或者正在筛选 / 批量选择时，拖动会跟显示顺序打架，先关掉
        const canDrag = sortMode === 'manual' && !pinnedOnly && !q && !batchMode;
        const top = listEl.scrollTop;
        const html = [];
        for (const t of items) {
            const on = selected.has(t.id);
            html.push(
                `<div class="mp1987-playlist-item${t.id === curId ? ' active' : ''}${batchMode ? ' selecting' : ''}" data-id="${escapeHtml(t.id)}"${canDrag ? ' draggable="true"' : ''} title="${escapeHtml(`${t.title} - ${t.artist}`)}">` +
                    (batchMode
                        ? `<span class="mp1987-check${on ? ' on' : ''}">${on ? icon('check') : ''}</span>`
                        : statusDot(t)) +
                    `<div class="mp1987-playlist-info"><span class="mp1987-pl-title">${escapeHtml(t.title)}</span><span class="mp1987-pl-artist">${escapeHtml(t.artist || '未知歌手')}</span></div>` +
                    (batchMode
                        ? ''
                        : `<button type="button" class="mp1987-playlist-btn mp1987-pl-pin${t.pinned ? ' pinned' : ''}" title="收藏" tabindex="-1">${icon(t.pinned ? 'pinned' : 'pin')}</button>` +
                          `<button type="button" class="mp1987-playlist-btn mp1987-pl-more" title="更多" tabindex="-1">${icon('more')}</button>` +
                          `<button type="button" class="mp1987-playlist-btn mp1987-pl-del" title="删除" tabindex="-1">${icon('delete')}</button>`) +
                '</div>',
            );
        }
        let empty = '列表是空的。<br>把分享链接或「歌名+歌手」粘到上面，<br>或者去「搜索」里找。';
        if (all.length) empty = pinnedOnly && !q ? '还没有收藏的歌曲。<br>点歌曲右边的图钉就能收藏。' : '没有匹配的歌曲';
        listEl.innerHTML = html.join('') || `<div class="mp1987-empty">${empty}</div>`;
        countEl.textContent = all.length ? `${items.length === all.length ? all.length : `${items.length} / ${all.length}`} 首${pinnedOnly ? ' · 收藏' : ''}` : '';
        listEl.scrollTop = top;
        updateBatchBar();
    }

    function scrollToCurrent() {
        const el = listEl.querySelector('.mp1987-playlist-item.active');
        if (el) el.scrollIntoView({ block: 'nearest' });
    }

    // -------------------------------------------------------------------------
    // 最近播放
    // -------------------------------------------------------------------------

    /** 「刚刚 / 5 分钟前 / 3 小时前 / 12-05」。 */
    function timeAgo(ts) {
        const t = Number(ts);
        if (!Number.isFinite(t) || t <= 0) return '';
        const diff = Date.now() - t;
        if (diff < 60000) return '刚刚';
        if (diff < 3600000) return `${Math.max(1, Math.floor(diff / 60000))} 分钟前`;
        if (diff < 86400000) return `${Math.floor(diff / 3600000)} 小时前`;
        const d = new Date(t);
        return `${d.getMonth() + 1}-${String(d.getDate()).padStart(2, '0')}`;
    }

    function renderRecent() {
        const history = Array.isArray(st.history) ? st.history : [];
        recentCount.textContent = history.length ? `${history.length} 首` : '';
        if (!history.length) {
            recentList.innerHTML = '<div class="mp1987-empty">还没有播放记录。<br>播放过的歌会出现在这里，最多保留 50 首。</div>';
            return;
        }
        const curId = player.track?.id;
        recentList.innerHTML = history
            .map((h, i) => {
                const t = store.get(h.id);
                const title = t?.title || h.title || '未知歌曲';
                const artist = t?.artist || h.artist || '';
                const missing = !t;
                return (
                    `<div class="mp1987-playlist-item mp1987-recent-item${h.id === curId ? ' active' : ''}" data-index="${i}" title="${escapeHtml(`${title} - ${artist}`)}">` +
                    `<div class="mp1987-playlist-info"><span class="mp1987-pl-title">${escapeHtml(title)}</span><span class="mp1987-pl-artist">${escapeHtml(missing ? '已从列表移除' : artist || '未知歌手')}</span></div>` +
                    (missing ? '<span class="mp1987-tag">已移除</span>' : `<span class="mp1987-recent-time">${escapeHtml(timeAgo(h.at))}</span>`) +
                    `<button type="button" class="mp1987-playlist-btn mp1987-recent-del" title="从最近播放移除" tabindex="-1">${icon('close')}</button>` +
                    '</div>'
                );
            })
            .join('');
    }

    recentList.addEventListener('click', (e) => {
        const row = e.target.closest('.mp1987-recent-item');
        if (!row) return;
        e.stopPropagation();
        const i = Number(row.dataset.index);
        const h = st.history?.[i];
        if (!h) return;
        if (e.target.closest('.mp1987-recent-del')) {
            st.history = st.history.filter((_, idx) => idx !== i);
            settings.save();
            renderRecent();
            return;
        }
        // 歌还在列表里就播；已经删掉了就用记录里的歌名歌手加回来再播
        const t = store.get(h.id) || store.findDuplicate(h);
        if (t) {
            player.play(t.id);
            return;
        }
        const { added } = store.add([{ title: h.title, artist: h.artist }]);
        if (added[0]) player.play(added[0].id);
        else actions.toast?.('这首歌已经不在列表里了', 'info');
    });

    $('mp1987-recent-clear').addEventListener('click', (e) => {
        e.stopPropagation();
        if (!st.history?.length) return;
        st.history = [];
        settings.save();
        renderRecent();
        actions.toast?.('已清空最近播放', 'success');
    });

    filterEl.addEventListener('input', () => {
        filterText = filterEl.value;
        renderList();
    });

    pinFilter.addEventListener('click', (e) => {
        e.stopPropagation();
        pinnedOnly = !pinnedOnly;
        pinFilter.classList.toggle('active', pinnedOnly);
        if (pinnedOnly) {
            batchMode = false;
            selected.clear();
        }
        renderList();
    });

    sortSelect.addEventListener('change', () => {
        sortMode = sortSelect.value;
        renderList();
    });

    batchToggle.addEventListener('click', (e) => {
        e.stopPropagation();
        batchMode = !batchMode;
        selected.clear();
        if (batchMode) {
            pinnedOnly = false;
            pinFilter.classList.remove('active');
            sortMode = 'manual';
            sortSelect.value = 'manual';
        }
        renderList();
    });

    batchBar.addEventListener('click', async (e) => {
        e.stopPropagation();
        if (e.target.closest('#mp1987-batch-cancel')) {
            batchMode = false;
            selected.clear();
            renderList();
            return;
        }
        if (e.target.closest('#mp1987-batch-all')) {
            const ids = visibleTracks().map((t) => t.id);
            const allOn = ids.length > 0 && ids.every((id) => selected.has(id));
            if (allOn) for (const id of ids) selected.delete(id);
            else for (const id of ids) selected.add(id);
            renderList();
            return;
        }
        if (e.target.closest('#mp1987-batch-del')) {
            const ids = [...selected].filter((id) => store.get(id));
            if (!ids.length) return;
            const ok = actions.confirmRemove ? await actions.confirmRemove(ids.length) : window.confirm(`从列表里删除选中的 ${ids.length} 首歌？`);
            if (!ok) return;
            const curId = player.track?.id;
            const curIndex = curId ? store.indexOf(curId) : -1;
            store.remove(ids);
            if (curId && ids.includes(curId)) {
                if (store.length) player.play(Math.min(Math.max(curIndex, 0), store.length - 1));
                else player.stop();
            }
            selected.clear();
            batchMode = false;
            renderList();
            actions.toast?.(`已删除 ${ids.length} 首`, 'success');
        }
    });

    listEl.addEventListener('click', (e) => {
        const item = e.target.closest('.mp1987-playlist-item');
        if (!item) return;
        e.stopPropagation();
        const track = store.get(item.dataset.id);
        if (!track) return;
        if (batchMode) {
            if (selected.has(track.id)) selected.delete(track.id);
            else selected.add(track.id);
            renderList();
            return;
        }
        if (e.target.closest('.mp1987-pl-del')) {
            const index = store.indexOf(track.id);
            store.remove(track.id);
            if (player.track?.id === track.id && player.status !== 'idle') {
                // 删掉的是正在播的：接着播原来位置上的下一首（没有就停）
                if (store.length) player.play(Math.min(index, store.length - 1));
                else player.stop();
            }
            return;
        }
        if (e.target.closest('.mp1987-pl-pin')) {
            store.togglePin(track.id);
            return;
        }
        if (e.target.closest('.mp1987-pl-more')) {
            openItemMenu(item.querySelector('.mp1987-pl-more') || item, track);
            return;
        }
        if (player.track?.id === track.id && player.status !== 'error') player.toggle();
        else player.play(track.id);
    });

    function openItemMenu(anchor, track) {
        const index = store.indexOf(track.id);
        const binding = actions.getOpeningBinding?.(track.id);
        showMenu(anchor, [
            { label: '播放这首', icon: icon('play_small'), onClick: () => player.play(track.id) },
            { label: '换一个音源…', icon: icon('swap'), onClick: () => open('swap', { track }) },
            { label: '重新解析（不读缓存）', icon: icon('retry'), onClick: () => { store.update(track.id, { status: '', via: '' }); player.play(track.id, { force: true }); } },
            { label: '复制「歌名+歌手」', icon: icon('copy'), onClick: () => actions.copyTrack?.(track) },
            actions.bindOpening
                ? { label: binding ? `解除开场白绑定（第 ${binding + 1} 个）` : '绑定到当前开场白', icon: icon('link'), onClick: () => actions.bindOpening(track) }
                : null,
            '-',
            { label: '上移', icon: icon('up'), onClick: () => { store.move(track.id, -1); renderList(); } },
            { label: '下移', icon: icon('down'), onClick: () => { store.move(track.id, 1); renderList(); } },
            { label: `从列表删除（第 ${index + 1} 首）`, icon: icon('trash'), danger: true, onClick: () => store.remove(track.id) },
        ]);
    }

    // 桌面端拖动排序
    let dragId = '';
    listEl.addEventListener('dragstart', (e) => {
        const item = e.target.closest('.mp1987-playlist-item');
        if (!item) return;
        dragId = item.dataset.id;
        e.dataTransfer.effectAllowed = 'move';
        try {
            e.dataTransfer.setData('text/plain', dragId);
        } catch {
            /* ignore */
        }
        item.classList.add('dragging');
    });
    listEl.addEventListener('dragover', (e) => {
        const item = e.target.closest('.mp1987-playlist-item');
        if (!item || !dragId) return;
        e.preventDefault();
        const r = item.getBoundingClientRect();
        const before = e.clientY < r.top + r.height / 2;
        listEl.querySelectorAll('.drop-before, .drop-after').forEach((n) => n.classList.remove('drop-before', 'drop-after'));
        item.classList.add(before ? 'drop-before' : 'drop-after');
    });
    listEl.addEventListener('dragleave', () => listEl.querySelectorAll('.drop-before, .drop-after').forEach((n) => n.classList.remove('drop-before', 'drop-after')));
    listEl.addEventListener('drop', (e) => {
        e.preventDefault();
        const item = e.target.closest('.mp1987-playlist-item');
        listEl.querySelectorAll('.drop-before, .drop-after, .dragging').forEach((n) => n.classList.remove('drop-before', 'drop-after', 'dragging'));
        if (!item || !dragId || item.dataset.id === dragId) return;
        const to = store.indexOf(item.dataset.id) + (e.clientY >= item.getBoundingClientRect().top + item.offsetHeight / 2 ? 1 : 0);
        store.moveTo(dragId, to);
        dragId = '';
    });
    listEl.addEventListener('dragend', () => {
        dragId = '';
        listEl.querySelectorAll('.drop-before, .drop-after, .dragging').forEach((n) => n.classList.remove('drop-before', 'drop-after', 'dragging'));
    });

    // -------------------------------------------------------------------------
    // 添加：链接 / 歌名+歌手
    // -------------------------------------------------------------------------

    const setBusy = (on, text = '') => {
        panel.classList.toggle('busy', on);
        view.root.classList.toggle('loading', on || player.status === 'loading');
        addBtnEl.disabled = on;
        addBtnEl.title = on ? text : '添加到列表';
        if (!on) view.render();
    };

    async function handleAdd() {
        const text = inputEl.value.trim();
        if (!text || panel.classList.contains('busy')) return;
        const lines = text.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
        /** @type {{id:string, title:string, artist:string}[]} */
        const firstAdded = [];
        let addedCount = 0;
        let dupCount = 0;

        for (const line of lines) {
            const links = [...new Set([...extractLinks(line), ...(looksLikeLink(line) ? [line] : [])])];
            if (!links.length) continue;
            for (const link of links) {
                setBusy(true, `正在解析 ${link.slice(0, 40)}…`);
                const r = await engine.importLink(link);
                if (!r.ok) {
                    actions.toast?.(r.message || '链接解析失败', 'error', r.code === 'NEED_PLUGIN' ? 12000 : 6000);
                    if (r.code === 'NEED_PLUGIN') actions.onNeedPlugin?.();
                    continue;
                }
                const res = store.add(r.tracks || []);
                addedCount += res.added.length;
                dupCount += res.dup;
                if (res.added.length) firstAdded.push(res.added[0]);
                actions.toast?.(`已导入「${r.name || '歌单'}」${res.added.length} 首${res.dup ? `，${res.dup} 首已经在列表里` : ''}`, 'success');
            }
        }

        const textLines = lines.filter((l) => !extractLinks(l).length && !looksLikeLink(l));
        if (textLines.length) {
            const tracks = parseBulkText(textLines.join('\n'));
            if (tracks.length === 0) actions.toast?.('没认出要添加的歌曲。格式：「歌名+歌手」，一行一首', 'warning');
            const res = store.add(tracks);
            addedCount += res.added.length;
            dupCount += res.dup;
            if (res.added.length) firstAdded.push(res.added[0]);
            if (res.added.length) actions.toast?.(`添加了 ${res.added.length} 首${res.dup ? `，${res.dup} 首重复已跳过` : ''}`, 'success');
        }

        setBusy(false);
        if (addedCount) {
            inputEl.value = '';
            renderList();
            // 导入完自动从新加的第一首开始（已经有歌在放就不打断）
            if (!player.track || player.status === 'idle' || player.status === 'error') {
                const t = store.get(firstAdded[0]?.id);
                if (t) player.play(t.id);
            }
        }
    }

    addBtnEl.addEventListener('click', handleAdd);
    inputEl.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
            e.preventDefault();
            handleAdd();
        }
    });

    // -------------------------------------------------------------------------
    // 歌单菜单：复制 / 导出 / 导入 / 清空
    // -------------------------------------------------------------------------

    const fileImport = () => {
        const input = doc.createElement('input');
        input.type = 'file';
        input.accept = '.json,.txt,application/json,text/plain';
        input.onchange = async () => {
            const file = input.files?.[0];
            if (!file) return;
            const r = store.importText(await file.text());
            if (r.error) actions.toast?.(r.error, 'error');
            else actions.toast?.(`导入了 ${r.added} 首${r.dup ? `，${r.dup} 首重复已跳过` : ''}`, r.added ? 'success' : 'info');
            renderList();
        };
        input.click();
    };

    $('mp1987-panel-more').addEventListener('click', (e) => {
        e.stopPropagation();
        showMenu(
            e.currentTarget,
            [
                { label: '复制整张歌单（歌名+歌手）', icon: icon('copy'), onClick: () => actions.copyList?.() },
                { label: '导出歌单（JSON）', icon: icon('download'), onClick: () => downloadText(`1987歌单-${new Date().toISOString().slice(0, 10)}.json`, store.toJSON()) },
                { label: '导入歌单（JSON / 文本）', icon: icon('file'), onClick: fileImport },
                '-',
                {
                    label: '清空最近播放',
                    icon: icon('trash'),
                    onClick: () => {
                        st.history = [];
                        settings.save();
                        renderRecent();
                        actions.toast?.('已清空最近播放', 'success');
                    },
                },
                { label: `清空列表（${store.length} 首）`, icon: icon('trash'), danger: true, onClick: () => actions.confirmClear?.() },
            ].filter((i) => i === '-' || (i && i.label)),
        );
    });

    // 面板标签栏里的音量条（触屏没有悬停，放这里调）
    const syncVolume = () => {
        volumeInline.value = String(Math.round((st.muted ? 0 : st.volume) * 100));
        volumeInline.parentElement.classList.toggle('muted', st.muted || st.volume === 0);
        volumeInline.parentElement.querySelector('.mp1987-volume-inline-ic').innerHTML = icon(st.muted || st.volume === 0 ? 'mute' : 'volume');
    };
    volumeInline.addEventListener('input', () => {
        st.volume = Number(volumeInline.value) / 100;
        if (st.volume > 0) st.muted = false;
        player.applyVolume();
        syncVolume();
        view.render();
        settings.save();
    });
    player.bus.on('state', syncVolume);
    syncVolume();

    // -------------------------------------------------------------------------
    // 搜索
    // -------------------------------------------------------------------------

    async function runSearch(keyword = searchInput.value.trim()) {
        keyword = keyword.trim();
        if (!keyword) return;
        const token = ++searchToken;
        searchCtrl?.abort();
        searchCtrl = new AbortController();
        searchList.innerHTML = '<div class="mp1987-empty">正在搜索各平台…</div>';
        searchHistory.hidden = true;
        const r = await engine.search(keyword, { limit: 10, signal: searchCtrl.signal });
        if (token !== searchToken || r.aborted) return;
        if (!r.ok) {
            searchList.innerHTML = `<div class="mp1987-empty">${escapeHtml(r.message || '搜索失败')}</div>`;
            return;
        }
        searchResult = r;
        rememberSearch(keyword);
        renderChips();
        renderSearch();
    }

    /** 记住最近 10 个搜索词（同一个词提到最前）。 */
    function rememberSearch(keyword) {
        const kw = String(keyword || '').trim();
        if (!kw) return;
        st.searchHistory = [kw, ...(st.searchHistory || []).filter((s) => s !== kw)].slice(0, 10);
        settings.save();
    }

    function renderSearchHistory() {
        const list = st.searchHistory || [];
        const show = !searchResult && tab === 'search' && list.length > 0;
        searchHistory.hidden = !show;
        if (!show) {
            searchHistory.innerHTML = '';
            return;
        }
        searchHistory.innerHTML =
            '<span class="mp1987-history-label">最近搜索</span>' +
            list.map((s, i) => `<button type="button" class="mp1987-chip" data-history="${i}">${escapeHtml(s)}</button>`).join('') +
            '<button type="button" class="mp1987-mini-btn" id="mp1987-history-clear">清空</button>';
    }

    searchHistory.addEventListener('click', (e) => {
        e.stopPropagation();
        if (e.target.closest('#mp1987-history-clear')) {
            st.searchHistory = [];
            settings.save();
            renderSearchHistory();
            return;
        }
        const chip = e.target.closest('[data-history]');
        if (!chip) return;
        const kw = st.searchHistory?.[Number(chip.dataset.history)];
        if (kw) {
            searchInput.value = kw;
            runSearch(kw);
        }
    });

    function renderChips() {
        const order = searchResult?.order || [];
        searchChips.innerHTML =
            `<button type="button" class="mp1987-chip${!searchPlatform ? ' active' : ''}" data-p="">全部</button>` +
            order.map((p) => `<button type="button" class="mp1987-chip${searchPlatform === p ? ' active' : ''}" data-p="${escapeHtml(p)}">${escapeHtml(platformName(p))}</button>`).join('');
    }
    searchChips.addEventListener('click', (e) => {
        const chip = e.target.closest('.mp1987-chip');
        if (!chip) return;
        searchPlatform = chip.dataset.p;
        renderChips();
        renderSearch();
    });

    function renderSearch() {
        if (!searchResult) {
            searchList.innerHTML = `<div class="mp1987-empty">${engine.mode === 'direct' ? '输入歌名或歌手搜索（直连模式：网易云 / JOOX / iTunes）。<br>装服务端插件后可以搜酷狗 / 酷我 / QQ / B站 / Audius。' : '输入歌名或歌手，回车搜索。<br>点结果直接播放，点 + 只加入列表。'}</div>`;
            return;
        }
        const groups = searchResult.groups || {};
        const order = (searchResult.order || []).filter((p) => !searchPlatform || p === searchPlatform);
        const html = [];
        for (const p of order) {
            const list = groups[p] || [];
            if (!list.length) continue;
            html.push(`<div class="mp1987-group-head">${escapeHtml(platformName(p))}<span>${list.length}</span></div>`);
            for (const c of list) {
                const dup = store.findDuplicate(c);
                html.push(
                    `<div class="mp1987-result" data-key="${escapeHtml(resultKey(p, c))}">` +
                        `<button type="button" class="mp1987-result-add${dup ? ' added' : ''}" title="${dup ? '已在列表里' : '加入列表'}" tabindex="-1">${dup ? icon('check') : icon('plus')}</button>` +
                        `<div class="mp1987-result-info"><span class="mp1987-pl-title">${escapeHtml(c.title)}</span><span class="mp1987-pl-artist">${escapeHtml(c.artist || '未知歌手')}${c.album ? ` · ${escapeHtml(c.album)}` : ''}</span></div>` +
                        `<span class="mp1987-result-dur">${c.duration ? fmtTime(c.duration) : ''}</span>` +
                    '</div>',
                );
            }
        }
        searchList.innerHTML = html.join('') || '<div class="mp1987-empty">没搜到。换个关键词试试，或者去「列表」里用「歌名+歌手」添加，播放时会自动匹配。</div>';
        renderSearchHistory();
    }

    const resultKey = (p, c) => `${p}|${c.via || ''}|${c.ids?.kugou?.hash || c.ids?.netease?.id || c.ids?.mid || c.ids?.qq?.mid || c.ids?.bvid || c.ids?.rid || c.ids?.id || ''}|${c.title}`;
    const findResult = (key) => {
        if (!searchResult) return null;
        const [p] = key.split('|');
        return (searchResult.groups[p] || []).find((c) => resultKey(p, c) === key) || null;
    };

    searchList.addEventListener('click', (e) => {
        const row = e.target.closest('.mp1987-result');
        if (!row) return;
        e.stopPropagation();
        const cand = findResult(row.dataset.key);
        if (!cand) return;
        const addBtn = e.target.closest('.mp1987-result-add');
        const existing = store.findDuplicate(cand);
        if (addBtn && existing) {
            actions.toast?.('这首已经在列表里了', 'info');
            return;
        }
        const { added } = store.add([cand]);
        const target = added[0] || existing;
        if (!addBtn) player.play(target.id);
        renderSearch();
        if (tab === 'list') renderList();
    });

    $('mp1987-search-btn').addEventListener('click', () => runSearch());
    searchInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.isComposing) runSearch();
    });

    // -------------------------------------------------------------------------
    // 换源
    // -------------------------------------------------------------------------

    function setSwapTrack(track) {
        swapData = { track, keyword: '', matches: {}, order: [], searched: false };
        swapLoading = false;
    }

    async function loadSwap(force = false) {
        const track = swapData?.track;
        if (!track || (swapLoading && !force)) return;
        const token = ++swapToken;
        swapCtrl?.abort();
        swapCtrl = new AbortController();
        swapLoading = true;
        renderSwap();
        const r = await engine.matches(track, { signal: swapCtrl.signal });
        if (token !== swapToken || swapData?.track?.id !== track.id || r.aborted) return;
        swapLoading = false;
        swapData = { track, keyword: r.keyword || '', matches: r.matches || {}, order: r.order || [], error: r.ok ? '' : r.message, searched: true };
        renderSwap();
    }

    function renderSwap() {
        if (!swapData) {
            swapHead.innerHTML = '<span class="mp1987-swap-title">换源</span>';
            swapList.innerHTML = '<div class="mp1987-empty">先在列表里选一首歌，点它右边的「⋯」→「换一个音源」。<br>正在播放时也可以直接右键播放器。</div>';
            return;
        }
        const track = store.get(swapData.track.id) || swapData.track;
        swapData.track = track;
        swapHead.innerHTML =
            `<span class="mp1987-swap-title" title="${escapeHtml(`${track.title} - ${track.artist}`)}">给《${escapeHtml(track.title)}》换源</span>` +
            `<button type="button" class="mp1987-tool-btn" id="mp1987-swap-refresh" title="重新搜索">${icon('retry')}</button>`;
        swapHead.querySelector('#mp1987-swap-refresh').addEventListener('click', (e) => { e.stopPropagation(); loadSwap(true); });

        const html = [];
        // 这次解析实际拿到的地址
        const streams = player.track?.id === track.id ? player.streams : [];
        if (streams.length) {
            html.push('<div class="mp1987-group-head">现在能播的地址</div>');
            streams.forEach((s, i) => {
                const cur = player.track?.id === track.id && player.streamIndex === i;
                html.push(
                    `<div class="mp1987-stream${cur ? ' active' : ''}" data-stream="${i}">` +
                        `<span class="mp1987-dot ${s.trial ? 'trial' : s.verified ? 'ok' : ''}"></span>` +
                        `<div class="mp1987-result-info"><span class="mp1987-pl-title">${escapeHtml(sourceLabel(s))}</span><span class="mp1987-pl-artist">${s.trial ? '试听片段' : s.verified ? '已验证能播' : '未验证'}${fmtBitrate(s.bitrate) ? ` · ${fmtBitrate(s.bitrate)}k` : ''}${s.directOk === false ? ' · 需中转' : ''}</span></div>` +
                        (cur ? '<span class="mp1987-tag">在用</span>' : `<button type="button" class="mp1987-mini-btn" tabindex="-1">改用</button>`) +
                    '</div>',
                );
            });
        }
        // 各平台的匹配结果
        if (swapLoading) html.push('<div class="mp1987-empty">正在各平台搜索…</div>');
        else if (swapData.error) html.push(`<div class="mp1987-empty">${escapeHtml(swapData.error)}</div>`);
        else {
            const order = swapData.order.length ? swapData.order : Object.keys(swapData.matches);
            let n = 0;
            for (const p of order) {
                const list = swapData.matches[p] || [];
                if (!list.length) continue;
                n += list.length;
                html.push(`<div class="mp1987-group-head">${escapeHtml(platformName(p))}<span>${list.length}</span></div>`);
                for (const c of list) {
                    const same = sameIds(track, c);
                    const score = Number(c.score);
                    const cls = score >= 130 ? 'hi' : score >= 85 ? 'mid' : 'lo';
                    const label = score >= 130 ? '高度匹配' : score >= 85 ? '可能是同一首' : '不太像';
                    html.push(
                        `<div class="mp1987-result mp1987-cand${same ? ' active' : ''}" data-key="${escapeHTMLKey(resultKey(p, c))}">` +
                            `<div class="mp1987-result-info"><span class="mp1987-pl-title">${escapeHtml(c.title)}</span><span class="mp1987-pl-artist">${escapeHtml(c.artist || '未知歌手')}${c.duration ? ` · ${fmtTime(c.duration)}` : ''}</span></div>` +
                            `<span class="mp1987-score ${cls}" title="匹配度 ${score}">${label}</span>` +
                            (same ? '<span class="mp1987-tag">当前</span>' : `<button type="button" class="mp1987-mini-btn" tabindex="-1">选用</button>`) +
                        '</div>',
                    );
                }
            }
            if (!n && !streams.length) html.push('<div class="mp1987-empty">各平台都没搜到这首歌。</div>');
        }
        swapList.innerHTML = html.join('');
    }

    const sameIds = (a, b) => {
        const x = a.ids || {};
        const y = b.ids || {};
        return Boolean(
            (x.kugou?.hash && y.kugou?.hash && String(x.kugou.hash).toUpperCase() === String(y.kugou.hash).toUpperCase()) ||
                (x.netease?.id && y.netease?.id && String(x.netease.id) === String(y.netease.id)) ||
                (x.qq?.mid && y.qq?.mid && String(x.qq.mid) === String(y.qq.mid)) ||
                (x.kuwo?.rid && y.kuwo?.rid && String(x.kuwo.rid) === String(y.kuwo.rid)) ||
                (x.bilibili?.bvid && y.bilibili?.bvid && String(x.bilibili.bvid) === String(y.bilibili.bvid)),
        );
    };
    /** resultKey 里的 via / id 都是接口给的字符串，放进属性前统一转义。 */
    const escapeHTMLKey = (k) => escapeHtml(k);

    swapList.addEventListener('click', (e) => {
        e.stopPropagation();
        const streamRow = e.target.closest('.mp1987-stream');
        if (streamRow) {
            const i = Number(streamRow.dataset.stream);
            if (player.track?.id === swapData?.track.id && Number.isInteger(i)) player.switchStream?.(i);
            return;
        }
        const row = e.target.closest('.mp1987-cand');
        if (!row || !swapData) return;
        const [p] = row.dataset.key.split('|');
        const key = row.dataset.key;
        const cand = [...Object.entries(swapData.matches)].flatMap(([plat, list]) => (plat === p ? list : [])).find((c) => resultKey(plat, c) === key);
        if (!cand) return;
        const wasCurrent = player.track?.id === swapData.track.id;
        store.update(swapData.track.id, {
            ids: cand.ids || {},
            platform: cand.source || p,
            title: cand.title,
            artist: cand.artist || '',
            album: cand.album || swapData.track.album || '',
            duration: cand.duration || swapData.track.duration || 0,
            cover: cand.cover || swapData.track.cover || '',
            status: '',
            via: '',
        });
        actions.toast?.(`已换成：${platformName(cand.source || p)}的版本`, 'success');
        renderSwap();
        if (tab === 'list') renderList();
        if (wasCurrent) player.play(swapData.track.id, { force: true });
    });

    // -------------------------------------------------------------------------
    // 跟着外部状态刷新
    // -------------------------------------------------------------------------

    store.bus.on('change', () => {
        if (tab === 'list') renderList();
        else if (tab === 'search') renderSearch();
        else if (tab === 'recent') renderRecent();
    });
    store.bus.on('reorder', () => { if (tab === 'list') renderList(); });
    player.bus.on('state', (snap) => {
        // 当前曲目的状态点 / 换源面板里的「在用」/ 最近播放的高亮
        if (tab === 'list') renderList();
        else if (tab === 'recent') renderRecent();
        else if (tab === 'swap' && swapData) renderSwap();
        if (snap.status === 'playing' && tab === 'list') scrollToCurrent();
    });
    player.bus.on('streams', () => { if (tab === 'swap' && swapData) renderSwap(); });

    showTab('list');
    renderSearch();

    /** 把引擎模式同步到界面上（没装服务端插件时给一行提示，可关掉）。 */
    function setEngineMode(mode) {
        const direct = mode !== 'plugin';
        modeHint.hidden = !direct || st.modeHintDismissed;
        modeHint.innerHTML = direct
            ? '直连模式：可搜网易云 / JOOX / iTunes。<a href="#" id="mp1987-mode-help">装插件解锁酷狗 / QQ / B 站</a><button type="button" class="mp1987-mode-close" title="不再提示">×</button>'
            : '';
        if (direct) {
            modeHint.querySelector('a')?.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                actions.onNeedPlugin?.();
            });
            modeHint.querySelector('.mp1987-mode-close')?.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                st.modeHintDismissed = true;
                settings.save();
                modeHint.hidden = true;
            });
        }
        if (!searchResult) renderSearch();
    }

    return {
        setEngineMode,
        panel,
        open,
        close,
        toggle,
        isOpen,
        showTab,
        get tab() {
            return tab;
        },
        /** 把换源页切到某一首并立刻搜索。 */
        swapFor(track) {
            open('swap', { track });
        },
        refreshList: renderList,
        setFilter(q) {
            filterEl.value = q;
            filterText = q;
            renderList();
        },
        destroy() {
            searchCtrl?.abort();
            swapCtrl?.abort();
            window.removeEventListener('resize', onResize);
            window.visualViewport?.removeEventListener('resize', onResize);
            panel.remove();
        },
    };
}
