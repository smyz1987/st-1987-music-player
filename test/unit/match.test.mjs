/**
 * 歌名 / 歌手比对与打分。
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeText, splitBrackets, splitArtists, matchScore, pickBest, toSimplified } from '../../src/lib/match.js';

test('normalizeText: 繁简、全角、大小写、标点空白都抹平', () => {
    assert.equal(toSimplified('起風了'), '起风了');
    assert.equal(normalizeText(' 晴天！'), normalizeText('晴天'));
    assert.equal(normalizeText('ＡＢＣ'), normalizeText('abc'));
    assert.equal(normalizeText('Hello, World!'), normalizeText('helloworld'));
    assert.equal(normalizeText('周杰伦 / 费玉清'), normalizeText('周杰伦/费玉清'));
    assert.equal(normalizeText(''), '');
});

test('splitBrackets: 括号里的版本信息单独拿出来', () => {
    assert.deepEqual(splitBrackets('起风了 (Live)'), { core: '起风了', brackets: ['Live'] });
    assert.deepEqual(splitBrackets('晴天（现场版）'), { core: '晴天', brackets: ['现场版'] });
    assert.deepEqual(splitBrackets('普通歌名'), { core: '普通歌名', brackets: [] });
});

test('splitArtists: 常见的合唱写法都能拆开', () => {
    assert.deepEqual(splitArtists('周杰伦 / 费玉清'), ['周杰伦', '费玉清']);
    assert.deepEqual(splitArtists('周杰伦、费玉清'), ['周杰伦', '费玉清']);
    assert.deepEqual(splitArtists('A feat. B'), ['A', 'B']);
    assert.deepEqual(splitArtists(['A', 'B']), ['A', 'B']);
    assert.deepEqual(splitArtists(''), []);
});

test('matchScore: 完全一致分数最高', () => {
    const a = { title: '晴天', artist: '周杰伦', duration: 269, album: '叶惠美' };
    const b = { title: '晴天', artist: '周杰伦', duration: 270, album: '叶惠美' };
    const s = matchScore(a, b);
    assert.ok(s >= 140, `expect >= 140, got ${s}`);
});

test('matchScore: 现场版等版本标签要扣分', () => {
    const target = { title: '晴天', artist: '周杰伦', duration: 269 };
    const studio = { title: '晴天', artist: '周杰伦', duration: 269 };
    const live = { title: '晴天 (Live)', artist: '周杰伦', duration: 269 };
    assert.ok(matchScore(target, studio) > matchScore(target, live));
});

test('matchScore: 不同歌直接不及格', () => {
    const s = matchScore({ title: '晴天', artist: '周杰伦' }, { title: '七里香', artist: '周杰伦' });
    assert.ok(s < 60, `expect < 60, got ${s}`);
});

test('matchScore: 排除词命中直接判 -999', () => {
    const s = matchScore({ title: '晴天', artist: '周杰伦', exclude: ['伴奏'] }, { title: '晴天 (伴奏)', artist: '周杰伦' });
    assert.equal(s, -999);
});

test('pickBest: 从候选中挑最高分，低于阈值返回 null', () => {
    const target = { title: '起风了', artist: '买辣椒也用券', duration: 325 };
    const candidates = [
        { title: '起风了 (Live)', artist: '买辣椒也用券', duration: 325 },
        { title: '起风了', artist: '买辣椒也用券', duration: 325 },
        { title: '起风了', artist: '周深', duration: 320 },
    ];
    const { best, all } = pickBest(target, candidates);
    assert.equal(best.title, '起风了');
    assert.equal(best.artist, '买辣椒也用券');
    assert.equal(all.length, 3);
    assert.ok(all[0].score >= all[1].score && all[1].score >= all[2].score);

    assert.equal(pickBest(target, [{ title: '完全无关', artist: '别人' }]).best, null);
});

test('matchScore: 空候选 / 空标题不崩', () => {
    assert.equal(matchScore({ title: '晴天' }, null), -999);
    assert.equal(matchScore({ title: '晴天' }, { title: '' }), -999);
});
