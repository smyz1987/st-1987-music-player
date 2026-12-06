// 测试页用的 extensions.js 替身：只提供本扩展用到的两个导出。
export const extension_settings = globalThis.__ST.settings;
export const getContext = () => globalThis.__ST.context;
