// 测试页用的 script.js 替身。
const save = () => globalThis.__ST.save();

export const saveSettings = save;
export const saveSettingsDebounced = (() => {
    let timer = null;
    return () => {
        clearTimeout(timer);
        timer = setTimeout(save, 500);
    };
})();
export const getRequestHeaders = () => ({ 'Content-Type': 'application/json', 'X-CSRF-Token': 'test-token' });
export const CLIENT_VERSION = 'ST-1.19.0';

/** AI 配乐测试钩子：可以在页面里覆盖 __ST.generateRaw 返回固定的「歌名 - 歌手」。 */
export const generateRaw = async (opts) => (globalThis.__ST.generateRaw ? globalThis.__ST.generateRaw(opts) : 'NONE');
export const generateQuietPrompt = async (opts) => (globalThis.__ST.generateQuietPrompt ? globalThis.__ST.generateQuietPrompt(opts) : 'NONE');

export const extension_prompt_types = { NONE: -1, IN_PROMPT: 0, IN_CHAT: 1, BEFORE_PROMPT: 2 };
export const extension_prompt_roles = { SYSTEM: 0, USER: 1, ASSISTANT: 2 };
export function setExtensionPrompt(key, value, position, depth, scan = false, role = 0) {
    const st = (globalThis.__ST ||= {});
    st.extensionPrompts ||= {};
    st.extensionPrompts[key] = { value: String(value), position, depth, scan, role };
}
