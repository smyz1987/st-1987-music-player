// 测试页用的 popup.js 替身：用原生 confirm 顶一下。
export const POPUP_TYPE = { TEXT: 1, CONFIRM: 2, INPUT: 3, DISPLAY: 4 };
export const POPUP_RESULT = { AFFIRMATIVE: 1, NEGATIVE: 0, CANCELLED: null };

export function callGenericPopup(content, type, inputValue = '', popupOptions = {}) {
    const text = String(content).replace(/<[^>]*>/g, ' ');
    return Promise.resolve(globalThis.confirm(text) ? POPUP_RESULT.AFFIRMATIVE : POPUP_RESULT.NEGATIVE);
}
