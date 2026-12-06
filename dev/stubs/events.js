// 测试页用的 events.js 替身：一个够用的事件总线。
export const event_types = {
    MESSAGE_RECEIVED: 'message_received',
    MESSAGE_SENT: 'message_sent',
    MESSAGE_UPDATED: 'message_updated',
    MESSAGE_SWIPED: 'message_swiped',
    CHARACTER_MESSAGE_RENDERED: 'character_message_rendered',
    USER_MESSAGE_RENDERED: 'user_message_rendered',
    CHAT_CHANGED: 'chat_id_changed',
};

export const eventSource = {
    _l: new Map(),
    on(type, fn) {
        if (!this._l.has(type)) this._l.set(type, new Set());
        this._l.get(type).add(fn);
    },
    makeLast(type, fn) {
        this.on(type, fn);
    },
    removeListener(type, fn) {
        this._l.get(type)?.delete(fn);
    },
    once(type, fn) {
        const wrap = (data) => {
            this.removeListener(type, wrap);
            fn(data);
        };
        this.on(type, wrap);
    },
    emit(type, ...args) {
        for (const fn of [...(this._l.get(type) || [])]) fn(...args);
    },
};
