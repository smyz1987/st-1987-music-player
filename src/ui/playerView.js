/**
 * 1987音乐播放器 —— 悬浮播放器本体（圆形 ↔ 胶囊）。
 * 结构、9 套主题、拖拽、闲置缩小、主题滚轮都移植自「悬浮音乐播放器」（作者：嘬嘬），
 * 在这之上加了：进度条 / 时间、音量、右键快捷菜单、面板自动向上弹。
 *
 * createPlayerView({ player, store, settings, host, actions }) -> view
 */

import { THEMES, MODES, MODE_NAMES } from '../constants.js';
import { icon } from './icons.js';
import { fmtTime, fmtBitrate, clamp, debounce, showMenu, isTouch, safeInsets } from '../util.js';

const W_EXPANDED = 340;
const W_COLLAPSED = 60;
const THUMB_RE = /\.(jpg|jpeg|png|webp)(\?|$)/i;

export function createPlayerView({ player, store, settings, host, actions = {} }) {
    const st = settings.state;
    const doc = document;

    const root = doc.createElement('div');
    root.id = 'mp1987-player';
    root.className = 'mp1987-player mp1987-themed collapsed';
    root.innerHTML = `
        <div class="mp1987-wave"><span></span><span></span><span></span></div>
        <div class="mp1987-cover-wrapper mp1987-drag-handle" id="mp1987-cover-wrapper" tabindex="0" role="button" aria-label="展开或收起播放器" title="点击展开/收起（可拖动）">
            <div class="mp1987-cover" id="mp1987-cover">${icon('note')}</div>
            <div class="mp1987-theme-float-btn" id="mp1987-theme-btn" title="切换主题">${icon('skin')}</div>
        </div>
        <div class="mp1987-body mp1987-drag-handle" id="mp1987-body">
            <div class="mp1987-info mp1987-drag-handle" id="mp1987-info" title="按住可拖动">
                <div class="mp1987-title" id="mp1987-title">未播放</div>
                <div class="mp1987-artist" id="mp1987-artist"></div>
                <div class="mp1987-time" id="mp1987-time"></div>
            </div>
            <div class="mp1987-controls">
                <button type="button" class="mp1987-btn" id="mp1987-mode" title="播放模式"></button>
                <button type="button" class="mp1987-btn" id="mp1987-lyrics-btn" title="歌词开关">${icon('lyrics')}</button>
                <button type="button" class="mp1987-btn" id="mp1987-prev" title="上一首">${icon('prev')}</button>
                <button type="button" class="mp1987-btn play-btn" id="mp1987-play" title="播放/暂停">${icon('play')}</button>
                <button type="button" class="mp1987-btn" id="mp1987-next" title="下一首">${icon('next')}</button>
                <button type="button" class="mp1987-btn" id="mp1987-vol-btn" title="音量">${icon('volume')}</button>
                <button type="button" class="mp1987-btn" id="mp1987-list-btn" title="播放列表">${icon('list')}</button>
            </div>
        </div>
        <div class="mp1987-progress" id="mp1987-progress" title="拖动调整进度">
            <div class="mp1987-progress-track" id="mp1987-progress-track">
                <div class="mp1987-progress-buffer" id="mp1987-progress-buffer"></div>
                <div class="mp1987-progress-bar" id="mp1987-progress-bar"></div>
            </div>
        </div>
        <div class="mp1987-volume-pop" id="mp1987-volume-pop">
            <input type="range" id="mp1987-volume" class="mp1987-volume-range" min="0" max="100" step="1" aria-label="音量">
        </div>
    `;

    /** @type {Record<string, HTMLElement>} id 去掉前缀、转驼峰：mp1987-list-btn -> el.listBtn */
    const el = {};
    for (const node of root.querySelectorAll('[id^="mp1987-"]')) {
        el[node.id.slice('mp1987-'.length).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = node;
    }

    // 主题滚轮（挂在播放器上方）
    const themePanel = doc.createElement('div');
    themePanel.className = 'mp1987-theme-panel';
    themePanel.id = 'mp1987-theme-panel';
    themePanel.innerHTML =
        `<div class="mp1987-theme-upload" id="mp1987-upload-cover" title="上传自定义封面图片">${icon('upload')}</div>` +
        `<div class="mp1987-theme-upload" id="mp1987-clear-cover" title="恢复默认封面">${icon('reset')}</div>` +
        THEMES.map((t) => `<div class="mp1987-theme-item" data-theme="${t.id}">${t.name}</div>`).join('');
    root.insertBefore(themePanel, root.firstChild);

    const themeItems = [...themePanel.querySelectorAll('.mp1987-theme-item')];
    el.uploadCover = themePanel.querySelector('#mp1987-upload-cover');
    el.clearCover = themePanel.querySelector('#mp1987-clear-cover');

    // -------------------------------------------------------------------------
    // 主题
    // -------------------------------------------------------------------------

    function applyTheme() {
        for (const t of THEMES) root.classList.toggle(`theme-${t.id}`, st.theme === t.id);
        for (const item of themeItems) item.classList.toggle('active', item.dataset.theme === st.theme);
    }

    function switchTheme(theme) {
        if (!THEMES.some((t) => t.id === theme)) return;
        st.theme = theme;
        settings.save();
        applyTheme();
        const active = themeItems.find((i) => i.dataset.theme === theme);
        if (active) {
            scrollToThemeItem(active);
            setTimeout(updateThemeWheelStyles, 350);
        }
        actions.onThemeChange?.(theme);
    }

    function scrollToThemeItem(item) {
        const panelWidth = themePanel.offsetWidth || 180;
        const target = item.offsetLeft - panelWidth / 2 + (item.offsetWidth || 50) / 2;
        themePanel.scrollTo({ left: target, behavior: 'smooth' });
    }

    function updateThemeWheelStyles() {
        const panelWidth = themePanel.offsetWidth || 180;
        const center = themePanel.scrollLeft + panelWidth / 2;
        for (const item of themeItems) {
            const dist = Math.abs(center - (item.offsetLeft + item.offsetWidth / 2));
            const maxDist = panelWidth / 2;
            let scale = 0.8;
            let opacity = 0.4;
            if (dist < maxDist) {
                const ratio = 1 - dist / maxDist;
                const smooth = 1 - Math.cos((ratio * Math.PI) / 2);
                scale = 0.8 + 0.35 * smooth;
                opacity = 0.4 + 0.6 * smooth;
            }
            item.style.transform = `scale3d(${scale}, ${scale}, 1)`;
            item.style.opacity = opacity.toFixed(2);
        }
    }

    function toggleThemePanel() {
        const show = !themePanel.classList.contains('show');
        themePanel.classList.toggle('show', show);
        if (show) {
            wake();
            const active = themeItems.find((i) => i.classList.contains('active'));
            setTimeout(() => {
                updateThemeWheelStyles();
                if (active) scrollToThemeItem(active);
                setTimeout(updateThemeWheelStyles, 350);
            }, 60);
        } else startIdleTimer();
    }

    themePanel.addEventListener('scroll', () => requestAnimationFrame(updateThemeWheelStyles), { passive: true });
    // 点到播放器外面时收起主题滚轮
    doc.addEventListener('pointerdown', (e) => {
        if (themePanel.classList.contains('show') && !themePanel.contains(e.target) && !e.target.closest?.('#mp1987-theme-btn')) themePanel.classList.remove('show');
    });
    for (const item of themeItems) item.addEventListener('click', (e) => { e.stopPropagation(); switchTheme(item.dataset.theme); });

    // -------------------------------------------------------------------------
    // 位置 / 展开方向 / 面板方向
    // -------------------------------------------------------------------------

    const vw = () => doc.documentElement.clientWidth || window.innerWidth;
    const vh = () => doc.documentElement.clientHeight || window.innerHeight;
    const isExpanded = () => root.classList.contains('expanded');

    /** pos: { x, y, side }。side='left' 时 x 是播放器左边缘到屏幕左边的距离；side='right' 时是右边缘到屏幕右边的距离。 */
    function getPos() {
        if (!st.pos || !Number.isFinite(st.pos.x) || !Number.isFinite(st.pos.y)) return null;
        return st.pos;
    }

    function setPos(x, y, side, { save = true } = {}) {
        const safe = safeInsets();
        x = clamp(x, safe.left, Math.max(safe.left, vw() - safe.right - W_COLLAPSED));
        y = clamp(y, safe.top, Math.max(safe.top, vh() - safe.bottom - W_COLLAPSED));
        st.pos = { x: Math.round(x), y: Math.round(y), side };
        renderPos();
        if (save) savePos();
    }

    const savePos = debounce(() => settings.save(), 400);

    function renderPos() {
        const p = getPos();
        root.style.top = p ? `${p.y}px` : '';
        root.style.bottom = p ? 'auto' : '';
        if (!p) {
            root.style.left = '';
            root.style.right = '';
            return;
        }
        if (p.side === 'right') {
            root.style.right = `${p.x}px`;
            root.style.left = 'auto';
        } else {
            root.style.left = `${p.x}px`;
            root.style.right = 'auto';
        }
    }

    /** 封面圆圈（始终在原地的那 60px）的左边缘。 */
    function circleLeft() {
        const p = getPos();
        if (!p) {
            const r = root.getBoundingClientRect();
            return r.left; // 默认位置
        }
        return p.side === 'left' ? p.x : vw() - p.x - W_COLLAPSED;
    }

    /** 往右展开时，封面圆圈左边缘允许的范围（保证 340px 的胶囊整条都在屏幕里）。 */
    const rangeRight = () => [4, vw() - W_EXPANDED - 4];
    /** 往左展开时（封面在胶囊右端）封面左边缘允许的范围。 */
    const rangeLeft = () => [W_EXPANDED - W_COLLAPSED + 4, vw() - W_COLLAPSED - 4];

    /**
     * 往左还是往右展开：和原版一致——悬浮歌词在左侧就向左展开，否则向右展开。
     * 屏幕窄到某一侧放不下整条胶囊时，再退回「剩余空间更大的一边」。
     */
    function chooseDirection() {
        const left = circleLeft();
        const [rl0, rl1] = rangeRight();
        const [ll0, ll1] = rangeLeft();
        const fitsRight = rl0 <= rl1;
        const fitsLeft = ll0 <= ll1;
        const preferLeft = st.lyric.position === 'left';
        if (preferLeft && fitsLeft) return true;
        if (!preferLeft && fitsRight) return false;
        if (fitsRight && !fitsLeft) return false;
        if (fitsLeft && !fitsRight) return true;
        // 两边都放不下整条：挑剩下的空间大的那边
        return left + W_COLLAPSED - 4 > vw() - 4 - left;
    }

    /** 把位置换算成指定锚点，并保证胶囊展开后整条都在屏幕里。 */
    function anchorFor(expandLeft) {
        const left = circleLeft();
        const [lo0, hi0] = expandLeft ? rangeLeft() : rangeRight();
        const lo = Math.min(lo0, hi0);
        const hi = Math.max(lo0, hi0);
        const want = clamp(left, lo, hi);
        const y = getPos()?.y ?? root.getBoundingClientRect().top;
        setPos(expandLeft ? vw() - want - W_COLLAPSED : want, y, expandLeft ? 'right' : 'left', { save: true });
    }

    function setExpanded(expanded, { save = true } = {}) {
        if (expanded) {
        const left = chooseDirection();
        anchorFor(left);
        root.classList.toggle('expand-left', left);
        root.classList.remove('collapsed', 'mini');
        root.classList.add('expanded');
        clearTimeout(idleTimer);
        actions.onMoved?.();
        } else {
            // 收起时所有面板一起关掉
            closePanels();
            root.classList.remove('expanded', 'mini');
            root.classList.add('collapsed');
            startIdleTimer();
        }
        st.expanded = expanded;
        if (save) settings.save();
        actions.onExpand?.(expanded);
    }

    /** 悬浮歌词换边 / 窗口变化后，重新决定展开方向（展开状态下会顺带挪回屏幕内）。 */
    function refreshDirection() {
        const left = chooseDirection();
        root.classList.toggle('expand-left', left);
        if (isExpanded()) anchorFor(left);
    }

    /** 面板往下弹会不会出屏幕？会就改成往上弹。 */
    function updatePanelsDirection(need = 300) {
        const rect = root.getBoundingClientRect();
        const below = vh() - rect.bottom - 8;
        const above = rect.top - 8;
        const up = below < Math.min(need, Math.max(above, 150));
        root.classList.toggle('panels-up', up);
        return up;
    }

    function closePanels() {
        themePanel.classList.remove('show');
        actions.onCollapsePanels?.();
    }

    function panelsOpen() {
        return Boolean(root.querySelector('.mp1987-playlist.show, .mp1987-lyrics-panel.show, .mp1987-theme-panel.show'));
    }

    // -------------------------------------------------------------------------
    // 闲置缩小
    // -------------------------------------------------------------------------

    let idleTimer = null;
    function startIdleTimer() {
        clearTimeout(idleTimer);
        idleTimer = setTimeout(() => {
            if (!isExpanded() && !st.lyric.enabled && !panelsOpen()) root.classList.add('mini');
        }, 6000);
    }
    function wake() {
        clearTimeout(idleTimer);
        root.classList.remove('mini');
        if (!isExpanded()) startIdleTimer();
    }
    root.addEventListener('pointerenter', wake);
    root.addEventListener('pointermove', wake);
    root.addEventListener('focusin', wake);

    // -------------------------------------------------------------------------
    // 拖拽
    // -------------------------------------------------------------------------

    /** @param {HTMLElement} handle @param {{ ignore?: string }} [opts] 忽略落在控件上的按下（按钮、进度条等） */
    function makeDraggable(handle, { ignore = '' } = {}) {
        let dragging = false;
        let moved = false;
        let startX = 0;
        let startY = 0;
        let baseLeft = 0;
        let baseTop = 0;
        let raf = 0;
        let dx = 0;
        let dy = 0;

        const apply = () => {
            raf = 0;
            root.style.left = `${baseLeft + dx}px`;
            root.style.top = `${baseTop + dy}px`;
        };

        const onMove = (e) => {
            if (!dragging) return;
            dx = e.clientX - startX;
            dy = e.clientY - startY;
            if (!moved && (Math.abs(dx) > 5 || Math.abs(dy) > 5)) {
                moved = true;
                root.classList.add('dragging');
            }
            if (!raf) raf = requestAnimationFrame(apply);
        };

        const onUp = (e) => {
            if (!dragging) return;
            dragging = false;
            cancelAnimationFrame(raf);
            raf = 0;
            handle.releasePointerCapture?.(e.pointerId);
            handle.removeEventListener('pointermove', onMove);
            handle.removeEventListener('pointerup', onUp);
            handle.removeEventListener('pointercancel', onUp);
            root.classList.remove('dragging');
            root.style.willChange = 'auto';

            if (!moved) {
                renderPos(); // 没拖动：还原成保存的定位方式，点击交给后面的 click 处理
                return;
            }
            // 拖动过：记下新位置；展开着的话顺手保证整条胶囊还在屏幕里
            justDragged = true;
            setTimeout(() => (justDragged = false), 0);
            const r = root.getBoundingClientRect();
            const circle = el.coverWrapper.getBoundingClientRect();
            const expandLeft = root.classList.contains('expand-left');
            const y = clamp(r.top, 0, Math.max(0, vh() - W_COLLAPSED));
            setPos(expandLeft ? vw() - circle.right : circle.left, y, expandLeft ? 'right' : 'left');
            if (isExpanded()) anchorFor(expandLeft);
            updatePanelsDirection();
            actions.onMoved?.();
        };

        handle.addEventListener('pointerdown', (e) => {
            if (e.button !== 0) return;
            // 主题小按钮自己处理点击
            if (e.target.closest('.mp1987-theme-float-btn')) return;
            // 按钮 / 进度条 / 音量条自己处理，不当拖动
            if (ignore && e.target.closest(ignore)) return;
            dragging = true;
            moved = false;
            dx = dy = 0;
            const r = root.getBoundingClientRect();
            baseLeft = r.left;
            baseTop = r.top;
            startX = e.clientX;
            startY = e.clientY;
            root.style.left = `${baseLeft}px`;
            root.style.top = `${baseTop}px`;
            root.style.right = 'auto';
            root.style.bottom = 'auto';
            root.style.willChange = 'left, top';
            try {
                handle.setPointerCapture(e.pointerId);
            } catch {
                /* ignore */
            }
            handle.addEventListener('pointermove', onMove);
            handle.addEventListener('pointerup', onUp);
            handle.addEventListener('pointercancel', onUp);
        });
    }

    let justDragged = false;
    makeDraggable(el.coverWrapper);
    // 展开后整块信息区都能拖（手机上标题行很矮，只按标题容易按空）
    makeDraggable(el.body, { ignore: 'button, input, .mp1987-progress, .mp1987-volume-pop, .mp1987-volume-inline' });

    // -------------------------------------------------------------------------
    // 键盘快捷键：焦点在播放器里时生效，不打断聊天输入框
    // -------------------------------------------------------------------------

    root.tabIndex = -1;
    root.addEventListener('pointerdown', (e) => {
        if (e.target.closest('input, textarea, select, button, a, [contenteditable="true"]')) return;
        root.focus({ preventScroll: true });
    });
    root.addEventListener('keydown', (e) => {
        if (e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
        const t = e.target;
        if (t.closest?.('input, textarea, select, [contenteditable="true"], button, a')) return;
        // 封面本身是 role=button，空格 / 回车留给它处理「展开 / 收起」
        if (t.closest?.('[role="button"]') && (e.key === ' ' || e.key === 'Enter')) return;
        let handled = true;
        if (e.key === ' ' || e.code === 'Space') player.toggle();
        else if (e.key === 'ArrowLeft') player.prev();
        else if (e.key === 'ArrowRight') player.next();
        else if (e.key === 'ArrowUp') setVolume(st.volume + 0.05);
        else if (e.key === 'ArrowDown') setVolume(st.volume - 0.05);
        else if (e.key === 'm' || e.key === 'M') {
            st.muted = !st.muted;
            player.applyVolume();
            renderVolume();
            settings.save();
        } else if (e.key === 'l' || e.key === 'L') actions.toggleLyrics?.();
        else handled = false;
        if (handled) e.preventDefault();
    });

    const toggleCollapse = () => setExpanded(!isExpanded());

    el.coverWrapper.addEventListener('click', (e) => {
        if (e.target.closest('.mp1987-theme-float-btn') || justDragged) return;
        toggleCollapse();
    });
    el.coverWrapper.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            toggleCollapse();
        }
    });
    el.themeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        toggleThemePanel();
    });
    el.themeBtn.addEventListener('pointerdown', (e) => e.stopPropagation());

    // 窗口大小变化时把播放器拉回屏幕里
    window.addEventListener('resize', onResize);
    window.visualViewport?.addEventListener('resize', onResize);
    function onResize() {
        const p = getPos();
        if (!p) return;
        setPos(p.x, p.y, p.side, { save: false });
        if (isExpanded()) {
            const left = chooseDirection();
            root.classList.toggle('expand-left', left);
            anchorFor(left);
        }
        actions.onMoved?.();
    }

    // -------------------------------------------------------------------------
    // 右键快捷菜单
    // -------------------------------------------------------------------------

    root.addEventListener('contextmenu', (e) => {
        if (e.target.closest('input, textarea')) return;
        e.preventDefault();
        const track = player.track;
        const items = [];
        if (track) {
            items.push(
                { label: '换一个音源', icon: icon('swap'), onClick: () => actions.openSwap?.(track) },
                { label: '重新解析这首歌', icon: icon('retry'), onClick: () => player.play(track.id, { force: true }) },
                { label: '复制「歌名+歌手」', icon: icon('copy'), onClick: () => actions.copyTrack?.(track) },
                '-',
            );
        }
        items.push(
            { label: '添加歌曲 / 导入歌单', icon: icon('plus'), onClick: () => actions.openList?.() },
            { label: '在线搜索', icon: icon('search'), onClick: () => actions.openSearch?.() },
            {
                label: '睡眠定时',
                icon: icon('sleep'),
                onClick: () =>
                    showMenu(
                        root,
                        [15, 30, 45, 60, 90].map((m) => ({ label: `${m} 分钟后停止`, onClick: () => actions.setSleep?.(m) })).concat([{ label: '取消定时', danger: true, onClick: () => actions.setSleep?.(0) }]),
                    ),
            },
            '-',
            { label: '隐藏播放器', icon: icon('close'), danger: true, onClick: () => actions.hide?.() },
        );
        showMenu(root, items);
    });

    // -------------------------------------------------------------------------
    // 控制按钮
    // -------------------------------------------------------------------------

    function renderMode() {
        const i = MODES.indexOf(st.mode);
        el.mode.innerHTML = icon(`mode_${st.mode}`);
        el.mode.title = `播放模式：${MODE_NAMES[st.mode] || st.mode}（点击切换）`;
    }
    el.mode.addEventListener('click', () => {
        const i = MODES.indexOf(st.mode);
        st.mode = MODES[(i + 1) % MODES.length];
        settings.save();
        renderMode();
        actions.toast?.(`播放模式：${MODE_NAMES[st.mode]}`, 'info');
    });

    el.play.addEventListener('click', () => player.toggle());
    el.prev.addEventListener('click', () => player.prev());
    el.next.addEventListener('click', () => player.next());
    el.listBtn.addEventListener('click', () => actions.openList?.());
    el.lyricsBtn.addEventListener('click', () => actions.toggleLyrics?.());

    // -------------------------------------------------------------------------
    // 进度条
    // -------------------------------------------------------------------------

    let scrubbing = false;
    let scrubRatio = 0;

    function ratioFromEvent(e) {
        const r = el.progressTrack.getBoundingClientRect();
        return clamp((e.clientX - r.left) / Math.max(1, r.width), 0, 1);
    }

    el.progress.addEventListener('pointerdown', (e) => {
        if (!player.duration || player.status === 'loading') return;
        scrubbing = true;
        scrubRatio = ratioFromEvent(e);
        el.progress.setPointerCapture(e.pointerId);
        el.progress.classList.add('scrubbing');
        renderProgress();
    });
    el.progress.addEventListener('pointermove', (e) => {
        if (!scrubbing) return;
        scrubRatio = ratioFromEvent(e);
        renderProgress();
    });
    const endScrub = () => {
        if (!scrubbing) return;
        scrubbing = false;
        el.progress.classList.remove('scrubbing');
        player.seek(scrubRatio * player.duration);
    };
    el.progress.addEventListener('pointerup', endScrub);
    el.progress.addEventListener('pointercancel', endScrub);

    function renderProgress() {
        const cur = scrubbing ? scrubRatio * player.duration : player.time;
        const dur = player.duration;
        const pct = dur > 0 ? clamp((cur / dur) * 100, 0, 100) : 0;
        el.progressBar.style.width = `${pct}%`;
        el.time.textContent = dur > 0 ? `${fmtTime(cur)} / ${fmtTime(dur)}` : cur > 0 ? fmtTime(cur) : '';
        el.progress.style.display = isExpanded() && (dur > 0 || player.status === 'loading') ? '' : 'none';
    }

    function renderBuffered(buf) {
        const dur = player.duration;
        el.progressBuffer.style.width = dur > 0 ? `${clamp((buf / dur) * 100, 0, 100)}%` : '0%';
    }

    // -------------------------------------------------------------------------
    // 音量
    // -------------------------------------------------------------------------

    function renderVolume() {
        const v = clamp(Number(st.volume) || 0, 0, 1);
        const muted = st.muted || v === 0;
        el.volBtn.innerHTML = icon(muted ? 'mute' : 'volume');
        el.volBtn.title = muted ? '已静音（点击取消）' : `音量 ${Math.round(v * 100)}%（点击静音）`;
        el.volume.value = String(Math.round(v * 100));
        el.volume.title = `音量 ${Math.round(v * 100)}%`;
    }

    function setVolume(v, { mute = false } = {}) {
        st.volume = clamp(Number(v) || 0, 0, 1);
        if (st.volume > 0) st.muted = mute;
        player.applyVolume();
        renderVolume();
        settings.save();
    }

    el.volume.addEventListener('input', () => setVolume(Number(el.volume.value) / 100));
    el.volBtn.addEventListener('click', () => {
        st.muted = !st.muted;
        player.applyVolume();
        renderVolume();
        settings.save();
    });
    // 鼠标悬停在音量按钮上时弹出滑条（触屏没有悬停，滑条在播放列表面板的标签栏里还有一个）
    let volTimer = null;
    const showVol = () => {
        clearTimeout(volTimer);
        el.volumePop.classList.add('show');
    };
    const hideVol = () => {
        clearTimeout(volTimer);
        volTimer = setTimeout(() => el.volumePop.classList.remove('show'), 250);
    };
    if (!isTouch()) {
        el.volBtn.addEventListener('pointerenter', showVol);
        el.volBtn.addEventListener('pointerleave', hideVol);
        el.volumePop.addEventListener('pointerenter', showVol);
        el.volumePop.addEventListener('pointerleave', hideVol);
    }
    // 封面上滚轮调音量
    el.coverWrapper.addEventListener(
        'wheel',
        (e) => {
            e.preventDefault();
            setVolume(st.volume + (e.deltaY < 0 ? 0.05 : -0.05));
        },
        { passive: false },
    );

    // -------------------------------------------------------------------------
    // 状态渲染
    // -------------------------------------------------------------------------

    let coverUrl = '';
    function setCover(url) {
        const target = url || '';
        if (target === coverUrl) return;
        coverUrl = target;
        if (!target) {
            el.cover.style.backgroundImage = '';
            return;
        }
        const img = new Image();
        img.onload = () => {
            if (coverUrl === target) el.cover.style.backgroundImage = `url("${target.replace(/"/g, '%22')}")`;
        };
        img.onerror = () => {
            if (coverUrl === target) {
                coverUrl = '';
                el.cover.style.backgroundImage = '';
            }
        };
        img.src = target;
    }

    let lastCoverKey = '';
    function renderState(snap) {
        const { status, track, loading } = snap || player.snapshot();
        root.classList.toggle('playing', status === 'playing');
        root.classList.toggle('loading', loading || status === 'loading');
        root.classList.toggle('error', status === 'error');
        root.classList.toggle('lyrics-on', Boolean(st.lyric.enabled));
        el.play.innerHTML = icon(status === 'playing' ? 'pause' : 'play');
        el.play.title = status === 'playing' ? '暂停' : '播放';
        el.lyricsBtn.classList.toggle('active', Boolean(st.lyric.enabled));

        if (!track) {
            el.title.textContent = store.length ? '未播放' : '还没有歌曲';
            el.artist.textContent = store.length ? `列表里有 ${store.length} 首` : '点右边的列表添加';
            el.info.title = '';
            setCover(actions.getCover?.() || '');
            lastCoverKey = '';
        } else {
            el.title.textContent = track.title || '未命名';
            el.artist.textContent =
                loading || status === 'loading'
                    ? '正在寻找能播的音源…'
                    : status === 'error'
                      ? `播放失败：${snap?.message || player.message || '没有可用音源'}`
                      : (track.artist || '未知歌手') + (player.currentStream?.trial ? ' · 试听版' : '');
            const stream = player.currentStream;
            const source = stream ? `${actions.sourceLabel?.(stream) || stream.via || stream.source}${fmtBitrate(stream.bitrate) ? ` ${fmtBitrate(stream.bitrate)}k` : ''}` : '';
            el.info.title = [track.title, track.artist, stream ? `音源：${source}` : ''].filter(Boolean).join(' - ');
            const key = actions.getCover?.() || track.cover || '';
            if (key !== lastCoverKey) {
                lastCoverKey = key;
                setCover(key);
            }
        }
        renderProgress();
        renderVolume();
        renderMode();
    }

    player.bus.on('state', renderState);
    player.bus.on('time', ({ buffered }) => {
        renderProgress();
        if (buffered) renderBuffered(buffered);
    });
    store.bus.on('update', (t) => {
        if (t.id === player.track?.id) renderState();
    });

    // -------------------------------------------------------------------------
    // 自定义封面（ IndexedDB，见 coverStore.js）
    // -------------------------------------------------------------------------

    el.uploadCover.addEventListener('click', async (e) => {
        e.stopPropagation();
        const input = doc.createElement('input');
        input.type = 'file';
        input.accept = 'image/*';
        input.onchange = async () => {
            const file = input.files?.[0];
            if (!file) return;
            const r = await actions.setCustomCover?.(file);
            const ok = r?.ok !== false;
            actions.toast?.(ok ? (r?.persisted === false ? '封面已应用（浏览器禁用了本地存储，只在本次会话有效）' : '自定义封面已保存') : '封面保存失败，可能图片过大', ok ? 'success' : 'error');
            lastCoverKey = '';
            renderState();
        };
        input.click();
    });
    el.clearCover.addEventListener('click', async (e) => {
        e.stopPropagation();
        await actions.clearCustomCover?.();
        lastCoverKey = '';
        renderState();
        actions.toast?.('已恢复默认封面', 'success');
    });
    for (const n of [el.uploadCover, el.clearCover]) n.addEventListener('pointerdown', (e) => e.stopPropagation());

    // -------------------------------------------------------------------------
    // 对外
    // -------------------------------------------------------------------------

    renderMode();
    renderVolume();
    renderProgress();
    applyTheme();

    return {
        root,
        el,
        themePanel,
        themeItems,
        isExpanded,
        setExpanded,
        toggleCollapse,
        toggleThemePanel,
        updatePanelsDirection,
        closePanels,
        render: () => renderState(),
        wake,
        /** 挂进一个子面板（歌词面板 / 播放列表面板）。 */
        mount(node) {
            root.appendChild(node);
        },
        /** 应用保存的主题、位置、展开状态。挂到 DOM 之后调用。 */
        restore() {
            applyTheme();
            const p = getPos();
            if (p) {
                // 屏幕变小了也不能让它跑到屏幕外
                setPos(p.x, p.y, p.side, { save: false });
            } else {
                // 没存过位置时算一个默认位置（窄屏右下角、桌面右下角）。
                // 不能用 CSS 的 bottom：有些酒馆主题会给 <html> 加 filter/transform，
                // 这时 fixed 元素的包含块会变成 <html>（高度 0），bottom 定位会直接跑到屏幕外。
                const safe = safeInsets();
                const narrow = vw() <= 768;
                const marginRight = narrow ? 10 : 50;
                const marginBottom = narrow ? 120 : 100;
                setPos(vw() - safe.right - marginRight - W_COLLAPSED, vh() - safe.bottom - marginBottom - W_COLLAPSED, 'left', { save: false });
            }
            root.classList.toggle('expand-left', chooseDirection());
            if (st.expanded) {
                root.classList.remove('collapsed');
                root.classList.add('expanded');
                anchorFor(chooseDirection());
            } else startIdleTimer();
            renderState();
            actions.onMoved?.();
        },
        refreshDirection,
        destroy() {
            clearTimeout(idleTimer);
            clearTimeout(volTimer);
            savePos.cancel();
            window.removeEventListener('resize', onResize);
            window.visualViewport?.removeEventListener('resize', onResize);
            root.remove();
        },
    };
}
