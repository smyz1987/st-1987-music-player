/**
 * 1987音乐播放器 —— 常量。
 */

export const VERSION = '1.4.1';
export const DISPLAY_NAME = '1987音乐播放器';

/** 酒馆 extension_settings 里存放本扩展数据的键名。 */
export const SETTINGS_KEY = '1987_music_player';
/** 服务端插件的 id（路由前缀 /api/plugins/<id>）。 */
export const PLUGIN_ID = '1987-music';
export const API_BASE = `/api/plugins/${PLUGIN_ID}`;

export const ID = {
    player: 'mp1987-player',
    style: 'mp1987-style',
    settings: 'mp1987-settings',
};

/** 播放模式。 */
export const MODES = ['repeat_one', 'repeat_all', 'shuffle'];
export const MODE_NAMES = { repeat_one: '单曲循环', repeat_all: '列表循环', shuffle: '随机播放' };

/** 主题（顺序即滚轮里的顺序）。 */
export const THEMES = [
    { id: 'adaptive', name: '自适应' },
    { id: 'default', name: '浅夜梦' },
    { id: 'daydream', name: '白日梦' },
    { id: 'centuryend', name: '世纪末' },
    { id: 'dihua', name: '荻花' },
    { id: 'blue', name: '深海' },
    { id: 'crimson', name: '朱隐' },
    { id: 'qingdai', name: '青黛' },
    { id: 'xuansha', name: '宣砂' },
];

/** 歌词悬浮位置。 */
export const LYRIC_POSITIONS = ['bottom', 'top', 'left', 'right'];
const LYRIC_POS_NAME = { bottom: '下', top: '上', left: '左', right: '右' };
export const lyricPositionName = (p) => LYRIC_POS_NAME[p] || p;

/**
 * 音源池。和出厂预设保持一致；服务端插件返回的 status.sources 会覆盖名称和说明。
 * 顺序即换源时的优先级，用户可以在设置里拖动 / 关掉。
 */
export const SOURCE_INFO = [
    { id: 'kugou', name: '酷狗', desc: '直连。免费歌完整版，一部分 VIP 标记的歌也能拿到完整版' },
    { id: 'kuwo', name: '酷我', desc: '直连。曲库大，很多别处的 VIP 歌在酷我是免费的' },
    { id: 'netease', name: '网易云', desc: '直连。免费歌 320k 完整版，带翻译歌词' },
    { id: 'public', name: '公共音源池', desc: '4 家免费 Meting 接口，当网易云的备用线路；不装插件时扩展靠它工作' },
    { id: 'bilibili', name: '哔哩哔哩', desc: '视频的音频。翻唱 / 鬼畜 / 纯音乐 / 小众曲的兜底曲库' },
    { id: 'gdstudio', name: 'GD音乐台', desc: '原版播放器用的聚合接口，有限额（5 分钟 50 次），joox / B 站曲库兜底' },
    { id: 'audius', name: 'Audius', desc: '免费独立音乐库，完整版；中文歌多为用户上传的翻唱 / 现场（需插件）' },
    { id: 'itunes', name: 'iTunes 试听', desc: 'Apple 公开曲库，主流歌基本都有，但只有 30 秒试听片段，只当最后兜底' },
];

export const PLATFORM_NAMES = {
    kugou: '酷狗',
    kuwo: '酷我',
    netease: '网易云',
    qq: 'QQ音乐',
    bilibili: 'B站',
    joox: 'JOOX',
    gdstudio: 'GD音乐台',
    audius: 'Audius',
    itunes: 'iTunes 试听',
    direct: '直链',
    manual: '手动',
    public: '公共源',
};
export const platformName = (p) => PLATFORM_NAMES[p] || p || '';

/** 取流线路的名字（stream.via / track.via 里的那段）。 */
export const VIA_NAMES = {
    hash: '直连',
    url: '直连',
    'anti.s': '直连',
    audio_id: '会员通道',
    dash: '音频流',
    netease: '网易云线路',
    joox: 'JOOX 曲库',
    bilibili: 'B站线路',
    qijieya: '祈杰',
    liiiu: '清羽',
    injahow: 'injahow',
    'i-meto': 'i-meto',
    gdstudio: 'GD音乐台',
    audius: 'Audius',
    itunes: '试听',
    direct: '直链',
};

export const viaName = (via) => VIA_NAMES[via] || via || '';
/** 「酷狗 · 直连」这样的音源名。 */
export const sourceLabel = (s) => `${platformName(s?.source)}${s?.via && s.via !== s.source ? ` · ${viaName(s.via)}` : ''}`;
