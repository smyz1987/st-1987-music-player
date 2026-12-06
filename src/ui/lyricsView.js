/**
 * 1987音乐播放器 —— 歌词面板 + 悬浮歌词。
 * 逐行动效、彩蛋（「爱」字高亮）、滚动居中都移植自「悬浮音乐播放器」（作者：嘬嘬）。
 */

import { LYRIC_POSITIONS } from '../constants.js';
import { icon } from './icons.js';
import { escapeHtml, splitLyricChars, clamp, safeInsets } from '../util.js';

const LOVE_RE = /(爱情|愛情|love|爱|愛|사랑)/gi;
const LOVE_WORDS = ['love', 'Love', 'LOVE', '사랑', '爱情', '愛情'];

export function createLyricsView({ view, player, lyrics, settings }) {
    const st = settings.state;
    const doc = document;

    const panel = doc.createElement('div');
    panel.className = 'mp1987-lyrics-panel';
    panel.id = 'mp1987-lyrics-panel';
    panel.innerHTML = `
        <div class="mp1987-lyrics-toolbar">
            <span class="mp1987-lrc-offset" title="歌词偏移：偏早调 +，偏晚调 −">
                <button type="button" class="mp1987-tool-btn mp1987-tool-text" id="mp1987-lrc-off-dec" title="歌词提前 0.5 秒">−</button>
                <button type="button" class="mp1987-tool-btn mp1987-lrc-off-val" id="mp1987-lrc-off-val" title="歌词偏移：0.0 秒（点数字归零）">0.0s</button>
                <button type="button" class="mp1987-tool-btn mp1987-tool-text" id="mp1987-lrc-off-inc" title="歌词延后 0.5 秒">+</button>
            </span>
            <button type="button" class="mp1987-tool-btn mp1987-tool-text" id="mp1987-lrc-trans" title="翻译开关">译</button>
            <button type="button" class="mp1987-tool-btn" id="mp1987-lrc-pos" title="切换悬浮位置">${icon('pos_right')}</button>
            <button type="button" class="mp1987-tool-btn" id="mp1987-lrc-theme" title="切换悬浮字体颜色">${icon('theme_light')}</button>
            <button type="button" class="mp1987-tool-btn" id="mp1987-lrc-reload" title="重新找歌词">${icon('retry')}</button>
            <button type="button" class="mp1987-tool-btn" id="mp1987-lrc-close" title="关闭歌词">${icon('close')}</button>
        </div>
        <div class="mp1987-lyrics-content" id="mp1987-lyrics-content"></div>
    `;
    view.mount(panel);

    const float = doc.createElement('div');
    float.className = 'mp1987-floating-lyrics';
    float.id = 'mp1987-float-lyrics';
    view.root.insertBefore(float, view.root.querySelector('.mp1987-wave'));

    const content = panel.querySelector('#mp1987-lyrics-content');
    const btn = (id) => panel.querySelector(id);
    const btnTrans = btn('#mp1987-lrc-trans');
    const btnPos = btn('#mp1987-lrc-pos');
    const btnTheme = btn('#mp1987-lrc-theme');
    const btnReload = btn('#mp1987-lrc-reload');
    const btnClose = btn('#mp1987-lrc-close');
    const btnOffDec = btn('#mp1987-lrc-off-dec');
    const btnOffInc = btn('#mp1987-lrc-off-inc');
    const btnOffVal = btn('#mp1987-lrc-off-val');

    /** @type {HTMLElement[]} */
    let lineEls = [];
    let raf = 0;
    let activeIndex = -1;
    /** 实际使用的悬浮方向（见 fit()）。 */
    let fitted = '';
    /** 上一次同步用的偏移，设置面板改了也能自动发现。 */
    let lastOffset = null;

    // -------------------------------------------------------------------------
    // 歌词偏移（秒）：正数 = 歌词晚一点出，负数 = 提前
    // -------------------------------------------------------------------------

    const MAX_OFFSET = 10;
    const getOffset = () => {
        const v = Number(st.lyric?.offset);
        return Number.isFinite(v) ? clamp(v, -MAX_OFFSET, MAX_OFFSET) : 0;
    };

    function renderOffset() {
        const off = getOffset();
        btnOffVal.textContent = off === 0 ? '0.0s' : `${off > 0 ? '+' : ''}${off.toFixed(1)}s`;
        btnOffVal.classList.toggle('active', off !== 0);
        btnOffVal.title = `歌词偏移：${off.toFixed(1)} 秒（点数字归零）`;
        btnOffDec.disabled = off <= -MAX_OFFSET;
        btnOffInc.disabled = off >= MAX_OFFSET;
    }

    function setOffset(v) {
        const next = Math.round(clamp(Number(v) || 0, -MAX_OFFSET, MAX_OFFSET) * 10) / 10;
        if (next === getOffset()) return;
        st.lyric.offset = next;
        settings.save();
        lastOffset = next;
        lyrics.state.index = -1; // 偏移变了，当前行要重新算
        renderOffset();
        if (lyrics.state.found) {
            renderPanel();
            tick(false);
        }
    }

    // -------------------------------------------------------------------------
    // 工具栏
    // -------------------------------------------------------------------------

    /** 悬浮歌词实际显示的方向：用户选的那一侧放不下（会伸出屏幕）时，临时换到放得下的那一侧。 */
    function fit() {
        const want = st.lyric.position;
        const r = view.el.coverWrapper.getBoundingClientRect();
        const safe = safeInsets();
        const room = {
            right: window.innerWidth - r.right - safe.right,
            left: r.left - safe.left,
            top: r.top - safe.top,
            bottom: window.innerHeight - r.bottom - safe.bottom,
        };
        const ok = (p) => (p === 'left' || p === 'right' ? room[p] >= 250 : room[p] >= 80);
        let pos = want;
        if (!ok(pos)) {
            const opposite = { right: 'left', left: 'right', top: 'bottom', bottom: 'top' }[want];
            pos = ok(opposite) ? opposite : Object.keys(room).sort((a, b) => room[b] - room[a])[0];
        }
        if (pos !== fitted) {
            fitted = pos;
            renderConfig();
        }
        return pos;
    }

    function renderConfig() {
        const cfg = st.lyric;
        applyStyle();
        float.className = `mp1987-floating-lyrics pos-${fitted || cfg.position} theme-${cfg.theme}`;
        btnPos.innerHTML = icon(`pos_${cfg.position}`);
        btnTheme.innerHTML = icon(`theme_${cfg.theme}`);
        btnTrans.classList.toggle('active', Boolean(cfg.showTranslation));
        btnTrans.title = cfg.showTranslation ? '翻译：开（点击关闭）' : '翻译：关（点击打开）';
        renderOffset();
        // 歌词换到左边 / 右边时，播放器的展开方向也跟着换
        view.refreshDirection?.();
    }

    /** 字号 / 行距：写成 CSS 变量，面板和悬浮歌词共用。 */
    function applyStyle() {
        const size = clamp(Number(st.lyric.fontSize) || 14, 12, 20);
        const gap = clamp(Number(st.lyric.lineGap) || 1.3, 1, 2);
        view.root.style.setProperty('--mp1987-lrc-size', `${Math.round(size)}px`);
        view.root.style.setProperty('--mp1987-lrc-panel-size', `${Math.max(12, Math.round(size * 0.93))}px`);
        view.root.style.setProperty('--mp1987-lrc-gap', String(Math.round(gap * 10) / 10));
    }

    btnPos.addEventListener('click', () => {
        const i = LYRIC_POSITIONS.indexOf(st.lyric.position);
        st.lyric.position = LYRIC_POSITIONS[(i + 1) % LYRIC_POSITIONS.length];
        settings.save();
        renderConfig();
        fit();
        if (view.isExpanded()) view.setExpanded(true); // 展开方向跟着悬浮歌词的位置走
    });
    btnTheme.addEventListener('click', () => {
        st.lyric.theme = st.lyric.theme === 'light' ? 'dark' : 'light';
        settings.save();
        renderConfig();
    });
    btnTrans.addEventListener('click', () => {
        st.lyric.showTranslation = !st.lyric.showTranslation;
        settings.save();
        renderConfig();
        renderPanel();
    });
    btnReload.addEventListener('click', () => {
        if (player.track) lyrics.load(player.track, { force: true });
    });
    btnClose.addEventListener('click', () => setEnabled(false));
    btnOffDec.addEventListener('click', (e) => {
        e.stopPropagation();
        setOffset(getOffset() - 0.5);
    });
    btnOffInc.addEventListener('click', (e) => {
        e.stopPropagation();
        setOffset(getOffset() + 0.5);
    });
    btnOffVal.addEventListener('click', (e) => {
        e.stopPropagation();
        setOffset(0);
    });
    for (const b of [btnTrans, btnPos, btnTheme, btnReload, btnClose, btnOffDec, btnOffInc, btnOffVal]) b.addEventListener('pointerdown', (e) => e.stopPropagation());

    function setEnabled(on) {
        st.lyric.enabled = Boolean(on);
        settings.save();
        view.el.lyricsBtn.classList.toggle('active', st.lyric.enabled);
        view.root.classList.toggle('lyrics-on', st.lyric.enabled);
        panel.classList.toggle('show', st.lyric.enabled && view.isExpanded());
        if (st.lyric.enabled) {
            view.setExpanded(true);
            if (player.track && !lyrics.state.searched) lyrics.load(player.track);
            startLoop();
        } else stopLoop();
        view.render();
    }

    // -------------------------------------------------------------------------
    // 面板
    // -------------------------------------------------------------------------

    const plain = (line) => {
        let html = '';
        let last = 0;
        for (const m of line.text.matchAll(LOVE_RE)) {
            html += escapeHtml(line.text.slice(last, m.index)) + `<span class="mp1987-lyrics-tint">${escapeHtml(m[0])}</span>`;
            last = m.index + m[0].length;
        }
        return html + escapeHtml(line.text.slice(last));
    };

    function renderPanel() {
        const { lines, found, instrumental, loading, showTranslation } = { ...lyrics.state, showTranslation: st.lyric.showTranslation };
        content.innerHTML = '';
        lineEls = [];
        activeIndex = -1;
        if (loading) {
            content.innerHTML = '<div class="mp1987-lyrics-hint">正在找歌词…</div>';
            return;
        }
        if (!found) {
            content.innerHTML = `<div class="mp1987-lyrics-hint">${instrumental ? '这首是纯音乐' : '没有找到歌词'}</div>`;
            return;
        }
        const pad = doc.createElement('div');
        pad.className = 'mp1987-lyrics-pad';
        content.appendChild(pad.cloneNode());
        for (const line of lines) {
            const div = doc.createElement('div');
            div.className = 'mp1987-lyrics-line';
            div.innerHTML = `<div>${plain(line)}</div>${line.trans && showTranslation ? `<div class="mp1987-lyrics-trans">${escapeHtml(line.trans)}</div>` : ''}`;
            content.appendChild(div);
            lineEls.push(div);
        }
        content.appendChild(pad);
        // 重建了节点：先按当前进度把当前行摆到中间，不做动画
        const off = getOffset();
        lastOffset = off;
        lyrics.state.index = -1;
        const idx = lyrics.sync(player.time + off);
        if (idx >= 0) markActive(idx, false);
    }

    function markActive(idx, smooth = true) {
        for (const n of lineEls) n.classList.remove('active');
        const el = lineEls[idx];
        if (!el) return;
        el.classList.add('active');
        const h = content.offsetHeight || 120;
        content.scrollTo({ top: el.offsetTop - h / 2 + el.offsetHeight / 2, behavior: smooth ? 'smooth' : 'auto' });
    }

    // -------------------------------------------------------------------------
    // 悬浮歌词（逐字动效）
    // -------------------------------------------------------------------------

    function renderFloat(line) {
        const shortGap = lyrics.state.lines[lyrics.state.index + 1] !== undefined && lyrics.state.lines[lyrics.state.index + 1].time - line.time <= 1.0;
        let html = '';
        let charIndex = 0;
        for (const part of splitLyricChars(line.text)) {
            if (!part) continue;
            const isWord = /^[a-zA-Z0-9']+(?:[-‐‑][a-zA-Z0-9']+)*/.test(part);
            if (isWord) html += '<span class="mp1987-pv-word">';
            for (const ch of part) {
                const i = charIndex++;
                if (ch === ' ') {
                    html += ' ';
                    continue;
                }
                const rx = ((Math.random() - 0.5) * 40).toFixed(0);
                const ry = ((Math.random() - 0.5) * 30).toFixed(0);
                const rr = ((Math.random() - 0.5) * 60).toFixed(0);
                const delay = shortGap ? (i * 0.01).toFixed(2) : (Math.random() * 0.2 + i * 0.03).toFixed(2);
                const dur = shortGap ? 'animation-duration:0.2s;' : '';
                html += `<span class="mp1987-pv-char${isLoveChar(line.text, ch, i) ? ' mp1987-lyrics-tint' : ''}" style="--rx:${rx}px;--ry:${ry}px;--rr:${rr}deg;animation-delay:${delay}s;${dur}">${escapeHtml(ch)}</span>`;
            }
            if (isWord) html += '</span>';
        }
        let out = `<div>${html}</div>`;
        if (line.trans && st.lyric.showTranslation) {
            out += `<div class="mp1987-float-line-sub mp1987-pv-char" style="animation-delay:${shortGap ? '0.1' : '0.5'}s;${shortGap ? 'animation-duration:0.2s;' : ''}">${escapeHtml(line.trans)}</div>`;
        }
        float.innerHTML = out;
    }

    /** 彩蛋：「爱」「愛」，以及 love / 사랑 / 爱情 这些词里的字会高亮。 */
    function isLoveChar(text, ch, i) {
        if (ch === '爱' || ch === '愛') return true;
        for (const w of LOVE_WORDS) {
            const at = text.indexOf(w);
            if (at !== -1 && i >= at && i < at + w.length) return true;
        }
        return false;
    }

    function clearFloat() {
        float.innerHTML = '';
    }

    // -------------------------------------------------------------------------
    // 同步
    // -------------------------------------------------------------------------

    function tick(smooth = true) {
        const off = getOffset();
        // 设置面板里改了偏移：这里自动跟上
        if (off !== lastOffset) {
            lastOffset = off;
            lyrics.state.index = -1;
            renderOffset();
        }
        const idx = lyrics.sync(player.time + off);
        if (idx < 0) return;
        if (lyrics.state.found) {
            markActive(idx, smooth);
            renderFloat(lyrics.state.lines[idx]);
        }
    }

    function loop() {
        raf = 0;
        tick();
        if (player.status === 'playing') raf = requestAnimationFrame(loop);
    }
    function startLoop() {
        if (!raf && st.lyric.enabled) raf = requestAnimationFrame(loop);
    }
    function stopLoop() {
        cancelAnimationFrame(raf);
        raf = 0;
    }

    lyrics.bus.on('load', () => {
        renderPanel();
        clearFloat();
        if (st.lyric.enabled) startLoop();
    });
    player.bus.on('state', (snap) => {
        if (snap.status === 'playing') {
            if (st.lyric.enabled) startLoop();
        } else stopLoop();
        if (snap.status === 'loading') clearFloat();
    });
    // 暂停时拖进度条也要跟着走（timeupdate 会触发）
    player.bus.on('time', () => {
        if (player.status !== 'playing') tick(false);
    });
    // 悬浮歌词只在收起时显示；面板只在展开时显示
    const syncVisibility = () => {
        panel.classList.toggle('show', st.lyric.enabled && view.isExpanded());
        if (st.lyric.enabled && view.isExpanded() && !lyrics.state.searched && player.track) lyrics.load(player.track);
    };
    view.el.coverWrapper.addEventListener('click', () => setTimeout(syncVisibility, 0));

    window.addEventListener('resize', onResize);
    window.visualViewport?.addEventListener('resize', onResize);
    function onResize() {
        fit();
    }

    renderConfig();
    fit();
    return {
        panel,
        float,
        fit,
        applyStyle,
        setEnabled,
        toggle: () => setEnabled(!st.lyric.enabled),
        render: renderPanel,
        destroy() {
            stopLoop();
            window.removeEventListener('resize', onResize);
            window.visualViewport?.removeEventListener('resize', onResize);
            panel.remove();
            float.remove();
        },
    };
}
