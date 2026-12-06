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
