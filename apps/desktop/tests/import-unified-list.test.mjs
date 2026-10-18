/**
 * 在线歌单导入弹窗「预览 + 逐曲结果合并为一份列表」的回归测试（ADR-0043 决策 5 的 UI 侧）。
 *
 * 用户报告：导入过程中预览列表与结果列表上下堆叠，同一份歌单连续出现两次。
 * 本测试锁住合并后的行为契约 —— 它是「只剩一份列表」这件事唯一的自动化守卫，
 * 因为问题恰恰是**渲染结构**变了，而结构不会被 typecheck / build 抓到。
 *
 * 被测逻辑已抽到 `src/renderer/composables/importRows.ts`（纯数据变换，无 Vue 依赖），
 * 故这里直接 import，不需要正则从 `.vue` 里刮。
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildImportRows } from '../src/renderer/composables/importRows.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const linkImportPath = path.join(
  here,
  '..',
  'src',
  'renderer',
  'components',
  'playlists',
  'OnlinePlaylistLinkImport.vue'
);
const taskStatusPath = path.join(
  here,
  '..',
  'src',
  'renderer',
  'components',
  'playlists',
  'OnlinePlaylistTaskStatus.vue'
);
const template = fs.readFileSync(linkImportPath, 'utf8').split('<script setup')[0];

const track = (id, overrides = {}) => ({
  platform: 'netease',
  id,
  title: `曲${id}`,
  artists: ['歌手甲'],
  playable: true,
  ...overrides
});

const onlineOk = (id, extra = {}) => ({
  track: track(id),
  source: { resolvedFrom: 'netease', sourceId: id, lyricId: id, channel: 'platform' },
  lyricState: 'ok',
  ...extra
});

test('合并契约：预览与结果指向同一批曲目时，行数**恒等于预览曲数**（不翻倍）', () => {
  const rows = buildImportRows({
    previewTracks: [track('a'), track('b'), track('c')],
    onlineResults: [
      onlineOk('a'),
      onlineOk('b', { lyricState: 'missing', reason: '无歌词' }),
      {
        track: track('c'),
        source: undefined,
        lyricState: 'ok',
        sourceFailure: { reason: 'platform_marked', detail: '平台只给试听片段' }
      }
    ],
    landingResults: []
  });

  assert.equal(rows.length, 3, '预览与结果同批 ⇒ 仍是 3 行，不是 6 行');
  assert.deepEqual(
    rows.map((row) => row.key),
    ['netease:a', 'netease:b', 'netease:c'],
    '行脊梁 = 预览顺序，不是结果完成序'
  );
  assert.deepEqual(
    rows.map((row) => row.status.label),
    ['歌词已收', '无歌词', '取源失败'],
    '状态就地改写'
  );
});

test('导入进行中：未出结果的行显示「待导入」，且行位置不随结果到达而移动', () => {
  const rows = buildImportRows({
    previewTracks: [track('a'), track('b'), track('c'), track('d')],
    onlineResults: [onlineOk('a')],
    landingResults: []
  });

  assert.equal(rows.length, 4, '未完成的曲目仍占行，不消失');
  assert.deepEqual(
    rows.map((row) => row.status.label),
    ['歌词已收', '待导入', '待导入', '待导入']
  );
  assert.deepEqual(
    rows.map((row) => row.index),
    [0, 1, 2, 3],
    '行序号恒定，不随结果到达重排'
  );
});

test('预览标记不可取的曲目，文案是「平台标 VIP」而非「不可取源」（ADR-0043 语义更正）', () => {
  const rows = buildImportRows({
    previewTracks: [track('vip', { playable: false, unplayableReason: 'vip' })],
    onlineResults: [],
    landingResults: []
  });
  assert.equal(rows[0].status.label, '平台标 VIP');
  assert.notEqual(rows[0].status.label, '不可取源');
});

test('取源走 gdstudio 通道时，来源标注出现在行详情里', () => {
  const rows = buildImportRows({
    previewTracks: [track('g', { playable: false, unplayableReason: 'vip' })],
    onlineResults: [
      {
        track: track('g', { playable: false, unplayableReason: 'vip' }),
        source: { resolvedFrom: 'netease', sourceId: 'g', lyricId: 'g', channel: 'gdstudio' },
        lyricState: 'ok'
      }
    ],
    landingResults: []
  });
  assert.equal(rows[0].status.label, '歌词已收');
  assert.match(rows[0].artistsLabel, /GD音乐台/);
});

test('换源命中的曲目，详情标注来源平台', () => {
  const rows = buildImportRows({
    previewTracks: [track('k', { playable: false, unplayableReason: 'vip' })],
    onlineResults: [
      {
        track: track('k', { playable: false, unplayableReason: 'vip' }),
        source: { resolvedFrom: 'kuwo', sourceId: 'k', lyricId: 'k', channel: 'platform' },
        lyricState: 'ok'
      }
    ],
    landingResults: []
  });
  assert.match(rows[0].artistsLabel, /换源自酷我/);
});

test('预览缺失（离开页面后回来）：以结果为脊梁，列表不空', () => {
  const rows = buildImportRows({
    previewTracks: [],
    onlineResults: [
      onlineOk('a'),
      {
        track: track('b'),
        source: undefined,
        lyricState: 'ok',
        sourceFailure: { reason: 'no_url', detail: '直链为空' }
      }
    ],
    landingResults: []
  });
  assert.equal(rows.length, 2);
  assert.equal(rows[0].status.label, '歌词已收');
  assert.equal(rows[1].status.label, '取源失败');
});

test('预览里有、结果里没有的新增行：追加在末尾，不丢结果', () => {
  const rows = buildImportRows({
    previewTracks: [track('a')],
    onlineResults: [onlineOk('a'), onlineOk('zz')],
    landingResults: []
  });
  assert.equal(rows.length, 2);
  assert.equal(rows[1].key, 'netease:zz', '结果里多出的曲目应保留');
});

test('落盘模式（landing）：已导入 / 已跳过 / 失败三态各自映射，失败原因入详情', () => {
  const rows = buildImportRows({
    previewTracks: [track('a'), track('b'), track('c')],
    onlineResults: [],
    landingResults: [
      { track: track('a'), outcome: 'imported' },
      { track: track('b'), outcome: 'skipped' },
      { track: track('c'), outcome: 'failed', reason: '写盘失败' }
    ]
  });
  assert.deepEqual(
    rows.map((row) => row.status.label),
    ['已导入', '已跳过', '失败']
  );
  assert.match(rows[2].artistsLabel, /写盘失败/, '失败原因应出现在详情里');
});

test('结构守卫：模板里只有一处逐曲循环（防止将来又拆成两段列表）', () => {
  const rowLoops = template.match(/v-for="row in /g) ?? [];
  assert.equal(rowLoops.length, 1, `逐曲循环应恰好一处，实际 ${rowLoops.length} 处`);

  // 旧的三份实现各自的循环标记，不应再出现
  for (const legacy of [
    'v-for="track in preview.tracks"',
    'v-for="(result, index) in onlineProgress.results"',
    'v-for="(result, index) in landingProgress.results"'
  ]) {
    assert.equal(template.includes(legacy), false, `不应再有独立循环：${legacy}`);
  }
});

test('结构守卫：进度数字只有一处渲染（landing / online 不再各写一份）', () => {
  const statusTemplate = fs.readFileSync(taskStatusPath, 'utf8').split('<script setup')[0];
  const summary = statusTemplate.match(/\{\{\s*statusDetail\s*\}\}/g) ?? [];
  assert.equal(summary.length, 1, `终态摘要应恰好一处，实际 ${summary.length} 处`);

  assert.equal((template.match(/歌词已收\s*\{\{/g) ?? []).length, 0, '弹窗内的链接导入区不再重复渲染任务终态计数');
});
