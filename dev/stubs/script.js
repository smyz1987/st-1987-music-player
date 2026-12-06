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
