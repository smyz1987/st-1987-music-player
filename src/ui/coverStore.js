/**
 * 1987音乐播放器 —— 自定义封面的存放（IndexedDB）。
 * 封面图比较大，不放 settings.json 里，免得每次保存设置都要写一大坨。
 * IndexedDB 用不了（隐私模式等）时退到内存，本次会话内仍然生效。
 */

const DB_NAME = '1987-music-player';
const STORE = 'kv';
const KEY = 'custom_cover';
/** 封面最长边不超过这个尺寸，存成 JPEG。 */
const MAX_SIZE = 512;

let memory = null;
let memoryMode = false;
let dbPromise = null;

function getDb() {
    if (memoryMode) return Promise.resolve(null);
    if (!dbPromise) {
        dbPromise = new Promise((resolve) => {
            let req;
            try {
                req = indexedDB.open(DB_NAME, 1);
            } catch {
                memoryMode = true;
                return resolve(null);
            }
            req.onupgradeneeded = () => {
                if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
            };
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => {
                memoryMode = true;
                resolve(null);
            };
            req.onblocked = () => {
                memoryMode = true;
                resolve(null);
            };
        });
    }
    return dbPromise;
}

/** 执行一次读写；失败返回 undefined（调用方自己决定要不要紧）。 */
async function withStore(mode, fn) {
    const db = await getDb();
    if (!db) return undefined;
    try {
        return await new Promise((resolve, reject) => {
            const tx = db.transaction(STORE, mode);
            const req = fn(tx.objectStore(STORE));
            tx.oncomplete = () => resolve(req?.result);
            tx.onerror = () => reject(tx.error);
            tx.onabort = () => reject(tx.error);
        });
    } catch (err) {
        console.warn('[1987music] IndexedDB 操作失败', err);
        return undefined;
    }
}

/** 把图片文件缩到不超过 512px 的 JPEG data URL。 */
function shrink(file) {
    return new Promise((resolve, reject) => {
        const url = URL.createObjectURL(file);
        const img = new Image();
        img.onload = () => {
            try {
                const scale = Math.min(1, MAX_SIZE / Math.max(img.width, img.height));
                const canvas = document.createElement('canvas');
                canvas.width = Math.max(1, Math.round(img.width * scale));
                canvas.height = Math.max(1, Math.round(img.height * scale));
                canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
                resolve(canvas.toDataURL('image/jpeg', 0.86));
            } catch (err) {
                reject(err);
            } finally {
                URL.revokeObjectURL(url);
            }
        };
        img.onerror = () => {
            URL.revokeObjectURL(url);
            reject(new Error('不是能识别的图片'));
        };
        img.src = url;
    });
}

export async function getCustomCover() {
    const v = await withStore('readonly', (store) => store.get(KEY));
    if (typeof v === 'string') memory = v;
    return memory;
}

/** @returns {Promise<{ok:boolean, persisted:boolean}>} */
export async function setCustomCover(file) {
    const data = await shrink(file);
    memory = data;
    const key = await withStore('readwrite', (store) => store.put(data, KEY));
    const persisted = key !== undefined;
    if (!persisted) memoryMode = true;
    return { ok: true, persisted };
}

export async function clearCustomCover() {
    memory = null;
    await withStore('readwrite', (store) => store.delete(KEY));
}
