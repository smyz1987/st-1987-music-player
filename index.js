/**
 * 1987音乐播放器 —— SillyTavern 扩展入口。
 * 这里只做和酒馆的对接（取全局对象、挂设置面板、生命周期钩子），功能都在 ./src/ 里。
 *
 * 由「悬浮音乐播放器」（作者：嘬嘬）改写而来；音源引擎见 server/1987-music（可选的服务端插件）。
 */

// 注意酒馆的文件布局：extensions.js / events.js / popup.js 在 public/scripts/ 下（往上三级），
// 而 script.js 在 public/ 根下（要往上四级）。
import { extension_settings, getContext } from '../../../extensions.js';
import { saveSettings, saveSettingsDebounced, getRequestHeaders } from '../../../../script.js';
import * as STScript from '../../../../script.js';
import { eventSource, event_types } from '../../../events.js';
import { callGenericPopup, POPUP_TYPE, POPUP_RESULT } from '../../../popup.js';
import { createApp } from './src/app.js';
import { SETTINGS_KEY } from './src/constants.js';

/** third-party/<文件夹名>，跟着实际安装的目录名走。 */
const EXT_NAME = (() => {
    try {
        const path = new URL(import.meta.url).pathname;
        const m = path.match(/\/scripts\/extensions\/(third-party\/[^/]+)\//);
        return m ? m[1] : 'third-party/st-1987-music-player';
    } catch {
        return 'third-party/st-1987-music-player';
    }
})();

const SETTINGS_HOST = '#extensions_settings2';

/** @type {ReturnType<createApp>|null} */
let app = null;

const isDisabled = () => Array.isArray(extension_settings.disabledExtensions) && extension_settings.disabledExtensions.includes(EXT_NAME);

function makeHost() {
    return {
        settings: extension_settings,
        saveSettings: saveSettingsDebounced,
        getRequestHeaders,
        getContext,
        // 有的酒馆版本没有 generateRaw，用命名空间取，缺了也只是 undefined，不会让扩展整体加载失败
        generateRaw: STScript.generateRaw,
        generateQuietPrompt: STScript.generateQuietPrompt,
        setExtensionPrompt: STScript.setExtensionPrompt,
        extensionPromptTypes: STScript.extension_prompt_types,
        extensionPromptRoles: STScript.extension_prompt_roles,
        eventSource,
        eventTypes: event_types,
        toastr: typeof toastr !== 'undefined' ? toastr : null,
        confirm: async (text, { ok = '确定', cancel = '取消' } = {}) => {
            const result = await callGenericPopup(String(text), POPUP_TYPE.CONFIRM, '', { okButton: ok, cancelButton: cancel });
            return result === POPUP_RESULT.AFFIRMATIVE;
        },
        openSettings: () => openExtensionSettings(),
    };
}

/** 打开「扩展」抽屉并定位到本扩展的设置。 */
async function openExtensionSettings() {
    try {
        // 酒馆的扩展设置在顶栏「积木」图标那个抽屉里（#extensions-settings-button）；
        // 输入框旁边的魔法棒按钮（#extensionsMenuButton）是快捷菜单，不是设置面板
        const drawer = document.querySelector('#extensions-settings-button');
        const content = drawer?.querySelector('.drawer-content');
        if (drawer && content && !content.classList.contains('openDrawer')) drawer.querySelector('.drawer-toggle')?.click();
    } catch (err) {
        console.warn('[1987music] 打开扩展抽屉失败', err);
    }
    // 等抽屉动画，再展开本扩展那一张卡片并滚到它
    for (let i = 0; i < 20; i++) {
        await new Promise((r) => setTimeout(r, 100));
        const root = document.querySelector('#mp1987-settings-root');
        if (!root || !root.isConnected) continue;
        if (root.closest('.drawer-content') && !root.closest('.drawer-content').classList.contains('openDrawer')) continue;
        const content = root.querySelector('.inline-drawer-content');
        if (content && getComputedStyle(content).display === 'none') root.querySelector('.inline-drawer-toggle')?.click();
        root.scrollIntoView({ block: 'start' });
        return;
    }
}

async function init() {
    if (isDisabled()) return;
    if (app) return;

    app = createApp(makeHost());
    // 调试用的全局句柄（控制台里可以 window.__1987music.player 查看状态）
    globalThis.__1987music = app;

    // 设置面板挂到「扩展」抽屉里
    const container = document.querySelector(SETTINGS_HOST);
    if (container) {
        app.mountSettings(container);
    } else {
        console.warn('[1987music] 没找到扩展设置容器，设置面板没有挂上');
    }

    await app.start();
    console.log(`[1987music] ${EXT_NAME} 已启动（${app.engine.mode}）`);
}

// ---------------------------------------------------------------------------
// 生命周期钩子（manifest.json -> hooks）
// ---------------------------------------------------------------------------

/** 在扩展列表里点了「启用」。默认随后会刷新页面，这里只做个兜底。 */
export async function onEnable() {
    if (!app) await init();
}

/** 在扩展列表里点了「停用」。 */
export async function onDisable() {
    if (!app) return;
    app.destroy();
    app = null;
    delete globalThis.__1987music;
}

/** 在扩展列表里点了「清除扩展数据」（扫帚图标）：清空歌单和设置。 */
export async function onClean() {
    const result = await callGenericPopup('清除 1987音乐播放器 的全部数据？<br>歌单、设置、自定义封面都会被清空（聊天里的开场白绑定不受影响）。', POPUP_TYPE.CONFIRM, '', { okButton: '清除', cancelButton: '取消' });
    if (result !== POPUP_RESULT.AFFIRMATIVE) return;

    app?.destroy();
    app = null;
    delete globalThis.__1987music;
    try {
        await Promise.all([indexedDB.deleteDatabase('1987-music-player')]);
    } catch (err) {
        console.warn('[1987music] 清除自定义封面失败', err);
    }
    delete extension_settings[SETTINGS_KEY];
    await saveSettings();
}

jQuery(() => {
    init().catch((err) => console.error('[1987music] 启动失败', err));
});
