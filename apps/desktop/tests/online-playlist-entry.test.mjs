import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  checkOnlinePlaylistInput,
  findImportedPlaylistRowId
} from '../src/renderer/composables/onlinePlaylistEntry.js';
import { setUiLocale } from '../src/renderer/i18n/index.ts';

setUiLocale('zh-CN');

test('输入门禁：纯数字歌单 ID 放行', () => {
  assert.deepEqual(checkOnlinePlaylistInput('123456789'), { ok: true, value: '123456789' });
});

test('输入门禁：网易云链接与短链放行', () => {
  assert.equal(checkOnlinePlaylistInput('https://music.163.com/#/playlist?id=123456789').ok, true);
  assert.equal(checkOnlinePlaylistInput('https://163cn.tv/abc123').ok, true);
});

test('输入门禁：已知非网易云平台链接在发请求前被拒绝', () => {
  for (const url of [
    'https://y.qq.com/n/ryqq/playlist/123456',
    'https://www.kuwo.cn/playlist_detail/123456',
    'https://www.kugou.com/yy/special/single/123456.html',
    'https://open.spotify.com/playlist/123456',
    'https://music.apple.com/cn/playlist/name/pl.123456',
    'https://www.bilibili.com/audio/am123456'
  ]) {
    assert.deepEqual(checkOnlinePlaylistInput(url), {
      ok: false,
      message: '当前仅支持网易云歌单'
    });
  }
});

test('输入门禁：未知文本留给主进程解析，不在 renderer 造第二份平台真相', () => {
  assert.deepEqual(checkOnlinePlaylistInput('share text from clipboard'), {
    ok: true,
    value: 'share text from clipboard'
  });
});

test('完成匹配：按 provider + externalPlaylistId，不按名称', () => {
  const completion = {
    mode: 'online',
    playlist: { platform: 'netease', id: '777', name: '同名歌单', trackCount: 12 }
  };
  assert.equal(
    findImportedPlaylistRowId(completion, [
      { rowId: 1, provider: 'netease', externalPlaylistId: '776' },
      { rowId: 2, provider: 'netease', externalPlaylistId: '777' }
    ]),
    2
  );
  assert.equal(
    findImportedPlaylistRowId(completion, [{ rowId: 9, provider: 'tencent', externalPlaylistId: '777' }]),
    null,
    '平台不同即不是同一身份'
  );
});
