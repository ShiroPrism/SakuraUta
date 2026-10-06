/**
 * 在线导入编排（`online-runner.ts`，ADR-0042）用例。
 *
 * 钉住与落盘导入的差异语义：取源 best-effort（失败不失败整曲）、歌词状态显式
 * （ok / missing / untimed）、取消时已产出结果保留、单曲意外失败不炸整单。
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hasTimelineLrc, runOnlineImport } from '../src/index.js';
import { mockMeting, playlist, track } from './mock-meting.js';
import type { OnlineTrackResult } from '../src/types.js';

const LRC_OK = '[00:01.00]沈むように溶けてゆくように\n[00:05.00]二人だけの空が広がる夜に\n';
const LRC_PLAIN = '沈むように溶けてゆくように\n二人だけの空が広がる夜に\n';

test('hasTimelineLrc：有/无时间轴判定（含 m:ss 形态与空文本）', () => {
  assert.equal(hasTimelineLrc(LRC_OK), true);
  assert.equal(hasTimelineLrc('[00:01]一行'), true);
  assert.equal(hasTimelineLrc(LRC_PLAIN), false);
  assert.equal(hasTimelineLrc(''), false);
});

test('有源有词：逐曲结果 ok + 取源来源；onTrack 逐曲回调；进度计数正确', async () => {
  const results: OnlineTrackResult[] = [];
  const progress = await runOnlineImport(
    {
      meting: mockMeting({
        url: async () => ({ url: 'https://cdn.example.invalid/a.mp3' }),
        lyric: async () => {
          await new Promise((resolve) => setTimeout(resolve, 5));
          return { lyric: LRC_OK, tlyric: '' };
        }
      })
    },
    playlist([track({ id: '1', title: 'A' }), track({ id: '2', title: 'B', urlId: 'u2', lyricId: 'l2' })]),
    {
      onTrack: async (result) => {
        await new Promise((resolve) => setTimeout(resolve, 5));
        results.push(result);
      }
    }
  );

  assert.equal(progress.state, 'done');
  assert.equal(progress.completed, 2);
  assert.equal(progress.lyricOk, 2);
  assert.equal(progress.lyricMissing, 0);
  assert.equal(progress.sourceFailed, 0);
  assert.equal(results.length, 2);
  assert.equal(results[0].lyricState, 'ok');
  assert.ok(results[0].lyricLrc?.includes('沈むように'));
  assert.deepEqual(results[0].source, {
    resolvedFrom: 'netease',
    sourceId: 'u1',
    lyricId: 'l1',
    channel: 'platform'
  });
  assert.equal(results[0].reason, undefined, '全成功不留原因');
  assert.ok(progress.timingsMs.network >= 5, `网络段耗时应累计：${progress.timingsMs.network}`);
  assert.ok(progress.timingsMs.db >= 5, `落库段耗时应累计：${progress.timingsMs.db}`);
});

test('取源 best-effort：全平台取源失败仍抓歌词；source 缺省 + reason 显式', async () => {
  const progress = await runOnlineImport(
    {
      meting: mockMeting({
        url: async () => ({ url: '' }),
        search: async () => [],
        lyric: async () => ({ lyric: LRC_OK, tlyric: '' })
      })
    },
    playlist([track()])
  );

  assert.equal(progress.sourceFailed, 1);
  assert.equal(progress.lyricOk, 1, '取源失败不阻断歌词');
  const result = progress.results[0];
  assert.equal(result.source, undefined);
  assert.ok(result.reason?.includes('取源'), `reason 应显式记录取源失败：${result.reason}`);
});

test('ADR-0043：分类计数随进度事件实时上报（三个数字不再恒为 0）', async () => {
  const snapshots: Array<{ completed: number; lyricOk: number; sourceFailed: number }> = [];
  await runOnlineImport(
    {
      meting: mockMeting({
        url: async () => ({ url: 'https://cdn.example/a.mp3' }),
        lyric: async () => ({ lyric: LRC_OK, tlyric: '' })
      })
    },
    playlist([track({ id: '1' }), track({ id: '2' })]),
    {
      onProgress: (value) =>
        snapshots.push({
          completed: value.completed,
          lyricOk: value.lyricOk,
          sourceFailed: value.sourceFailed
        })
    }
  );

  // 用户报的「实时数据不更新」根因：worker 只在终态带计数。这里断言**过程里**就有非零值。
  const midway = snapshots.filter((snapshot) => snapshot.completed === 1);
  assert.ok(midway.length > 0, '应存在「已处理 1 首」的过程快照');
  assert.equal(midway[midway.length - 1].lyricOk, 1, '处理到第 1 首时 lyricOk 就应为 1');

  const final = snapshots[snapshots.length - 1];
  assert.equal(final.completed, 2);
  assert.equal(final.lyricOk, 2);
  assert.equal(final.sourceFailed, 0);
});

test('ADR-0043：取源失败按成因分类计数，三项之和恒等于总数', async () => {
  const progress = await runOnlineImport(
    {
      meting: mockMeting({
        url: async () => ({ url: '' }),
        search: async () => [],
        lyric: async () => ({ lyric: LRC_OK, tlyric: '' })
      })
    },
    playlist([track({ id: '1' }), track({ id: '2' }), track({ id: '3' })])
  );

  assert.equal(progress.sourceFailed, 3);
  const sum =
    progress.sourceFailedByReason.platform_marked +
    progress.sourceFailedByReason.no_match +
    progress.sourceFailedByReason.no_url;
  assert.equal(sum, progress.sourceFailed, '三类之和必须等于总数，否则 UI 会漏计');
  assert.ok(progress.sourceFailedByReason.no_match > 0, '换源搜索全空 → 应归no_match（而不是笼统的「取源失败」）');
});

test('歌词状态：无歌词 = missing；无时间轴 = untimed（不收文本）', async () => {
  const missing = await runOnlineImport(
    {
      meting: mockMeting({
        url: async () => ({ url: 'https://cdn.example.invalid/a.mp3' }),
        lyric: async () => ({ lyric: '', tlyric: '' })
      })
    },
    playlist([track()])
  );
  assert.equal(missing.results[0].lyricState, 'missing');
  assert.equal(missing.results[0].lyricLrc, undefined);
  assert.ok(missing.results[0].reason?.includes('歌词'));

  const untimed = await runOnlineImport(
    {
      meting: mockMeting({
        url: async () => ({ url: 'https://cdn.example.invalid/a.mp3' }),
        lyric: async () => ({ lyric: LRC_PLAIN, tlyric: '' })
      })
    },
    playlist([track()])
  );
  assert.equal(untimed.results[0].lyricState, 'untimed');
  assert.equal(untimed.results[0].lyricLrc, undefined, '无时间轴歌词不入目录（不伪造时间戳）');
  assert.ok(untimed.results[0].reason?.includes('无时间轴'));
});

test('取消：已产出曲目保留（onTrack 只到取消点）、状态 cancelled', async () => {
  const controller = new AbortController();
  const seen: string[] = [];
  const progress = await runOnlineImport(
    {
      meting: mockMeting({
        url: async () => ({ url: 'https://cdn.example.invalid/a.mp3' }),
        lyric: async () => ({ lyric: LRC_OK, tlyric: '' })
      })
    },
    playlist([track({ id: '1', title: 'A' }), track({ id: '2', title: 'B' })]),
    {
      signal: controller.signal,
      onTrack: (result) => {
        seen.push(result.track.id);
        if (result.track.id === '1') {
          controller.abort();
        }
      }
    }
  );

  assert.equal(progress.state, 'cancelled');
  assert.deepEqual(seen, ['1'], '取消后不再产出/落库后续曲目');
  assert.equal(progress.completed, 1);
});

test('单曲歌词接口抛错：降级为 missing（不炸整单），后续曲目继续', async () => {
  const progress = await runOnlineImport(
    {
      meting: mockMeting({
        url: async () => ({ url: 'https://cdn.example.invalid/a.mp3' }),
        lyric: async (id: string) => {
          if (id === 'l1') {
            throw new Error('boom');
          }
          return { lyric: LRC_OK, tlyric: '' };
        }
      })
    },
    playlist([track({ id: '1', lyricId: 'l1' }), track({ id: '2', lyricId: 'l2' })])
  );

  assert.equal(progress.state, 'done');
  assert.equal(progress.results[0].lyricState, 'missing');
  assert.ok(progress.results[0].reason?.includes('歌词'), `应显式记录歌词失败：${progress.results[0].reason}`);
  assert.equal(progress.results[1].lyricState, 'ok');
});
