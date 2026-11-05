/**
 * 搜索结果追加（0.63.0 后端分页）：按 songId 合并、songId+time 去重、组顺序稳定。
 * 后端按歌组切页时通常不会命中合并分支；这里覆盖版本漂移 / 重试的防御性兜底。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendResultGroups, countSearchHits } from '../src/renderer/utils/searchResultsPaging.ts';

const hit = (songId, time) => ({ songId, time, rawText: `line-${time}`, mediaKind: 'audio', tokens: [] });

const groups = [
  {
    songId: 'song-a',
    mediaKind: 'audio',
    origin: 'local',
    hits: [hit('song-a', 1), hit('song-a', 2)]
  },
  {
    songId: 'remote:netease:1',
    mediaKind: 'audio',
    origin: 'remote',
    displayTitle: 'Remote Title',
    displayArtist: 'Remote Artist',
    hits: [hit('remote:netease:1', 3), hit('remote:netease:1', 4)]
  },
  {
    songId: 'song-b',
    mediaKind: 'video',
    origin: 'local',
    hits: [hit('song-b', 5)]
  }
];

test('countSearchHits 统计所有分组命中数', () => {
  assert.equal(countSearchHits(groups), 5);
  assert.equal(countSearchHits([]), 0);
});

test('appendResultGroups：新歌追加到尾部，旧歌补命中且去重', () => {
  const snapshot = JSON.parse(JSON.stringify(groups));
  const incoming = [
    {
      songId: 'song-a',
      mediaKind: 'audio',
      origin: 'local',
      hits: [hit('song-a', 2), hit('song-a', 3)]
    },
    {
      songId: 'song-c',
      mediaKind: 'audio',
      origin: 'local',
      hits: [hit('song-c', 6)]
    }
  ];

  const merged = appendResultGroups(groups, incoming);

  assert.deepEqual(
    merged.map((group) => [group.songId, group.hits.map((item) => item.time)]),
    [
      ['song-a', [1, 2, 3]],
      ['remote:netease:1', [3, 4]],
      ['song-b', [5]],
      ['song-c', [6]]
    ]
  );
  assert.equal(merged[1].origin, 'remote');
  assert.equal(merged[1].displayTitle, 'Remote Title');
  assert.equal(merged[1].displayArtist, 'Remote Artist');
  assert.deepEqual(groups, snapshot, '不得改动输入结果');
  assert.equal(countSearchHits(merged), 7);
});

test('appendResultGroups：已有组缺展示元数据时由新组补齐', () => {
  const existing = [
    {
      songId: 'remote:netease:2',
      mediaKind: 'audio',
      origin: 'remote',
      hits: [hit('remote:netease:2', 1)]
    }
  ];
  const incoming = [
    {
      songId: 'remote:netease:2',
      mediaKind: 'audio',
      origin: 'remote',
      displayTitle: 'Late Title',
      displayArtist: 'Late Artist',
      hits: [hit('remote:netease:2', 1), hit('remote:netease:2', 2)]
    }
  ];

  const merged = appendResultGroups(existing, incoming);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].displayTitle, 'Late Title');
  assert.equal(merged[0].displayArtist, 'Late Artist');
  assert.deepEqual(
    merged[0].hits.map((item) => item.time),
    [1, 2]
  );
});

test('appendResultGroups：空输入 / 空追加边界', () => {
  assert.deepEqual(appendResultGroups([], []), []);
  assert.deepEqual(appendResultGroups([], groups), groups);
  const copied = appendResultGroups(groups, []);
  assert.deepEqual(copied, groups);
  assert.notEqual(copied, groups, '返回新数组，避免原地修改调用方状态');
});
