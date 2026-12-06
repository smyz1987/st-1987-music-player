/**
 * LRC 解析 / 翻译合并 / 当前行查找。
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseLrc, mergeTranslation, findLyricIndex, splitLyricChars, fmtTime, fmtBitrate } from '../../src/util.js';

test('parseLrc: 一行多个时间标签、毫秒 2~3 位', () => {
    const lines = parseLrc('[00:12.34]第一行\n[01:02.5][01:05.500]第二行');
    assert.equal(lines.length, 3);
    assert.deepEqual(lines[0], { time: 12.34, text: '第一行' });
    assert.deepEqual(lines[1], { time: 62.5, text: '第二行' });
    assert.deepEqual(lines[2], { time: 65.5, text: '第二行' });
});

test('parseLrc: offset 生效，负时间被丢掉', () => {
    const lines = parseLrc('[offset:500]\n[00:00.30]太早了\n[00:01.50]正好');
    assert.equal(lines.length, 1);
    assert.equal(lines[0].text, '正好');
    assert.ok(Math.abs(lines[0].time - 1.0) < 1e-9);
});

test('parseLrc: 纯文本、空内容、没有时间标签都返回空数组', () => {
    assert.deepEqual(parseLrc(''), []);
    assert.deepEqual(parseLrc(null), []);
    assert.deepEqual(parseLrc('这是一段没有时间的歌词'), []);
    assert.deepEqual(parseLrc('[00:01.00]'), []);
});

test('parseLrc: 输出按时间排序', () => {
    const lines = parseLrc('[00:10.00]B\n[00:02.00]A');
    assert.deepEqual(lines.map((l) => l.text), ['A', 'B']);
});

test('mergeTranslation: 容差 0.6 秒内合并翻译', () => {
    const lines = [
        { time: 1.0, text: 'hello' },
        { time: 2.0, text: 'world' },
    ];
    const merged = mergeTranslation(lines, '[00:01.00]你好\n[00:02.50]世界');
    assert.equal(merged[0].trans, '你好');
    assert.equal(merged[1].trans, '世界');
    assert.equal(mergeTranslation(lines, '')[0].trans, undefined);
});

test('findLyricIndex: 二分查找当前行', () => {
    const lines = [{ time: 0 }, { time: 2 }, { time: 4 }];
    assert.equal(findLyricIndex(lines, -1), -1);
    assert.equal(findLyricIndex(lines, 0), 0);
    assert.equal(findLyricIndex(lines, 1.99), 0);
    assert.equal(findLyricIndex(lines, 2), 1);
    assert.equal(findLyricIndex(lines, 100), 2);
    assert.equal(findLyricIndex([], 1), -1);
});

test('splitLyricChars: 英文单词整体、中文逐字', () => {
    assert.deepEqual(splitLyricChars('你好 world'), ['你好 ', 'world', '']);
});

test('fmtTime / fmtBitrate: 时间与码率格式', () => {
    assert.equal(fmtTime(0), '00:00');
    assert.equal(fmtTime(65.9), '01:05');
    assert.equal(fmtTime(-3), '00:00');
    assert.equal(fmtBitrate(320000), 320);
    assert.equal(fmtBitrate(320), 320);
});
