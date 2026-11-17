import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decodeSubtitleBuffer } from '../src/index.js';

const ASS_TEXT = [
  '[Script Info]',
  'Title: Encoding fixture',
  '[Events]',
  'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  'Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,こんにちは'
].join('\n');

test('decodeSubtitleBuffer：UTF-8 BOM / UTF-16LE / UTF-16BE', () => {
  const utf8Bom = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(ASS_TEXT, 'utf8')]);
  const decodedUtf8 = decodeSubtitleBuffer(utf8Bom);
  assert.equal(decodedUtf8.encoding, 'utf-8');
  assert.equal(decodedUtf8.usedFallback, false);
  assert.ok(decodedUtf8.text.includes('こんにちは'));

  const utf16le = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(ASS_TEXT, 'utf16le')]);
  const decodedLe = decodeSubtitleBuffer(utf16le);
  assert.equal(decodedLe.encoding, 'utf-16le');
  assert.equal(decodedLe.usedFallback, false);
  assert.ok(decodedLe.text.includes('こんにちは'));

  const utf16beBody = Buffer.from(ASS_TEXT, 'utf16le');
  utf16beBody.swap16();
  const utf16be = Buffer.concat([Buffer.from([0xfe, 0xff]), utf16beBody]);
  const decodedBe = decodeSubtitleBuffer(utf16be);
  assert.equal(decodedBe.encoding, 'utf-16be');
  assert.equal(decodedBe.usedFallback, false);
  assert.ok(decodedBe.text.includes('こんにちは'));
});

test('decodeSubtitleBuffer：严格 UTF-8 失败后走 GB18030 并校验 ASS 结构', () => {
  const prefix = Buffer.from('[Script Info]\nTitle:', 'ascii');
  const suffix = Buffer.from(
    '\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n',
    'ascii'
  );
  // GB18030/GBK 的「中」是 D6 D0，作为 UTF-8 是非法序列。
  const gb18030 = Buffer.concat([prefix, Buffer.from([0xd6, 0xd0]), suffix]);
  const decoded = decodeSubtitleBuffer(gb18030);
  assert.equal(decoded.encoding, 'gb18030');
  assert.equal(decoded.usedFallback, true);
  assert.ok(decoded.text.includes('中'));
  assert.ok(decoded.text.includes('[Events]'));
});

test('decodeSubtitleBuffer：无法识别的字节仍返回 replacement 文本而不抛错', () => {
  const decoded = decodeSubtitleBuffer(Buffer.from([0xff, 0x00, 0xfe, 0x00, 0x41]));
  assert.equal(decoded.usedFallback, true);
  assert.ok(decoded.text.includes('A'));
});
