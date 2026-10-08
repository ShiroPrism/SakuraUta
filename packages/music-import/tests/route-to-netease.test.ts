/**
 * 曲单路由的行为测试（零网络；依赖全部注入 stub）。
 *
 * 覆盖三条约束：
 * - 路由**命中**时产出网易云 id + 直链，且判定走 `matchTrackIdentity`（含时长闸门）；
 * - 失败**显式归类**（`no_match` / `no_url`）而非吞成空结果（ADR-0011、ADR-0044 决策 4）；
 * - 批量路由**不中断整批** —— 一张歌单里十几首匹配不上是常态（实测约 15%）。
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { countFailuresByReason, describeRoute, routeTrack, routeTracks } from '../src/route-to-netease.js';
import { ImportError } from '../src/types.js';
import type { RemoteTrack } from '../src/types.js';
import type { MetingClient } from '../src/providers/meting.js';
import type { GdstudioClient } from '../src/providers/gdstudio.js';

function track(over: Partial<RemoteTrack> = {}): RemoteTrack {
  return {
    platform: 'tencent',
    id: '003dnuy00uuAj9',
    title: '奏 (かなで)',
    artists: ['飯田友子'],
    durationMs: 304000,
    playable: false,
    unplayableReason: 'copyright',
    ...over
  };
}

function metingStub(candidates: Partial<RemoteTrack>[]): MetingClient {
  return {
    playlist: async () => {
      throw new Error('不应调用');
    },
    url: async () => ({ url: '' }),
    lyric: async () => ({ lyric: '', tlyric: '' }),
    pic: async () => ({ url: '' }),
    search: async () =>
      candidates.map((c, i) => ({
        platform: 'netease' as const,
        id: c.id ?? String(200000 + i),
        title: c.title ?? '',
        artists: c.artists ?? [],
        durationMs: c.durationMs ?? 0,
        playable: true
      }))
  } as MetingClient;
}

function gdstudioStub(behaviour: 'ok' | 'empty' | 'throw'): GdstudioClient {
  return {
    url: async (id: string) => {
      if (behaviour === 'throw') throw new Error('上游随机故障（503）');
      if (behaviour === 'empty') return { url: '' };
      return { url: `https://cdn.example/${id}.flac`, size: 30_000_000, br: 1411 };
    }
  };
}

test('路由命中：产出网易云 id + 直链（判定含时长闸门）', async () => {
  const result = await routeTrack(track(), {
    meting: metingStub([{ id: '28738509', title: '奏 (かなで)', artists: ['飯田友子'], durationMs: 304000 }]),
    gdstudio: gdstudioStub('ok')
  });

  assert.equal(result.neteaseId, '28738509');
  assert.equal(result.url, 'https://cdn.example/28738509.flac');
  assert.equal(result.track.platform, 'tencent', '原始曲目的元数据出处应保持为 tencent');
  assert.match(result.matchedName, /奏 \(かなで\)/);
});

test('路由命中：neteaseTrack 已重写为网易云身份（实机验收抓到的缺口）', async () => {
  // ⚠️ 这条是**实机验收**抓出来的：`runOnlineImport` 按 `platform` 取源，
  // 而路由产出的 `track.platform` 仍是外部平台 ⇒ 播放期会回外部平台取源、
  // 丢弃路由阶段已解析好的 `url`。当时离线测试全绿、真机 0 首。
  const result = await routeTrack(track(), {
    meting: metingStub([{ id: '28738509', title: '奏 (かなで)', artists: ['飯田友子'], durationMs: 304000 }]),
    gdstudio: gdstudioStub('ok')
  });

  assert.equal(result.neteaseTrack.platform, 'netease', '落库/取源身份必须是网易云');
  assert.equal(result.neteaseTrack.id, '28738509');
  assert.equal(result.neteaseTrack.lyricId, '28738509', '歌词 id 应随曲目身份一起换成网易云');
  assert.deepEqual(result.neteaseTrack.artists, ['飯田友子']);
  assert.equal(result.neteaseTrack.durationMs, 304000);
  assert.equal(result.track.platform, 'tencent', '原始曲目仍保留外部平台身份（诊断用）');
});

test('路由命中：时长不符的候选被拒（48秒试听片段冒充正曲）', async () => {
  await assert.rejects(
    () =>
      routeTrack(track({ durationMs: 229000 }), {
        meting: metingStub([{ id: '1', title: '告白气球', artists: ['周杰伦'], durationMs: 48_000 }]),
        gdstudio: gdstudioStub('ok')
      }),
    (error: unknown) => {
      assert.ok(error instanceof ImportError);
      assert.equal(error.code, 'no_source');
      assert.equal(error.failure?.reason, 'no_match');
      return true;
    }
  );
});

test('路由命中：Vocal 异名 + 艺人顺序不同仍能命中（走 matchTrackIdentity）', async () => {
  const result = await routeTrack(
    track({
      title: '柔く、ほどいて (feat. 初音ミク & 重音テト)',
      artists: ['初音未来', '重音テト', 'MIMI'],
      durationMs: 184000
    }),
    {
      meting: metingStub([
        {
          id: '2098682979',
          title: '柔く、ほどいて (feat. 初音ミク & 重音テト)',
          artists: ['MIMI', '初音ミク', '重音テト'],
          durationMs: 184000
        }
      ]),
      gdstudio: gdstudioStub('ok')
    }
  );
  assert.equal(result.neteaseId, '2098682979');
});

test('失败·网易云无同曲⇒ no_match（含候选数便于诊断）', async () => {
  await assert.rejects(
    () => routeTrack(track(), { meting: metingStub([]), gdstudio: gdstudioStub('ok') }),
    (error: unknown) => {
      assert.ok(error instanceof ImportError);
      assert.equal(error.failure?.reason, 'no_match');
      assert.match(error.failure?.detail ?? '', /候选 0 首/);
      return true;
    }
  );
});

test('失败·命中但 gdstudio 空直链 ⇒ no_url', async () => {
  await assert.rejects(
    () =>
      routeTrack(track(), {
        meting: metingStub([{ id: '1', title: '奏 (かなで)', artists: ['飯田友子'], durationMs: 304000 }]),
        gdstudio: gdstudioStub('empty')
      }),
    (error: unknown) => {
      assert.ok(error instanceof ImportError);
      assert.equal(error.failure?.reason, 'no_url');
      assert.match(error.failure?.detail ?? '', /无直链/);
      return true;
    }
  );
});

test('失败·gdstudio 抛错 ⇒ no_url（通道故障不等于该曲不可播）', async () => {
  await assert.rejects(
    () =>
      routeTrack(track(), {
        meting: metingStub([{ id: '1', title: '奏 (かなで)', artists: ['飯田友子'], durationMs: 304000 }]),
        gdstudio: gdstudioStub('throw')
      }),
    (error: unknown) => {
      assert.ok(error instanceof ImportError);
      assert.equal(error.failure?.reason, 'no_url');
      return true;
    }
  );
});

test('失败·搜索请求本身失败 ⇒ no_match（显式，不吞）', async () => {
  const failing = {
    ...metingStub([]),
    search: async () => {
      throw new Error('TIMEOUT');
    }
  } as MetingClient;
  await assert.rejects(
    () => routeTrack(track(), { meting: failing, gdstudio: gdstudioStub('ok') }),
    (error: unknown) => {
      assert.ok(error instanceof ImportError);
      assert.equal(error.failure?.reason, 'no_match');
      assert.match(error.failure?.detail ?? '', /搜索请求失败/);
      return true;
    }
  );
});

test('批量路由：部分失败**不中断整批**（实测约 15% 匹配不上是常态）', async () => {
  const tracks = [
    track({ id: 'a', title: '曲A', artists: ['A'], durationMs: 200_000 }),
    track({ id: 'b', title: '曲B不存在', artists: ['B'], durationMs: 200_000 }),
    track({ id: 'c', title: '曲C', artists: ['C'], durationMs: 200_000 })
  ];
  const { routed, failures } = await routeTracks(tracks, {
    meting: metingStub([
      { id: '11', title: '曲A', artists: ['A'], durationMs: 200_000 },
      { id: '33', title: '曲C', artists: ['C'], durationMs: 200_000 }
    ]),
    gdstudio: gdstudioStub('ok')
  });

  assert.equal(routed.length, 2, '两首成功');
  assert.equal(failures.length, 1, '一首失败但不中断');
  assert.deepEqual(
    routed.map((r) => r.neteaseId),
    ['11', '33']
  );
  assert.equal(failures[0].track.id, 'b');
});

test('批量路由：失败计数按三类归类（供 UI 分类展示）', async () => {
  const tracks = [
    track({ id: 'a', title: '曲A', artists: ['A'], durationMs: 200_000 }),
    track({ id: 'b', title: '找不到B', artists: ['B'], durationMs: 200_000 }),
    track({ id: 'c', title: '曲C', artists: ['C'], durationMs: 200_000 })
  ];
  // 让 c命中但取不到直链⇒ no_url；b ⇒ no_match
  const gdstudio: GdstudioClient = {
    url: async (id: string) => (id === '33' ? { url: '' } : { url: `https://cdn.example/${id}.flac` })
  };
  const { failures } = await routeTracks(tracks, {
    meting: metingStub([
      { id: '11', title: '曲A', artists: ['A'], durationMs: 200_000 },
      { id: '33', title: '曲C', artists: ['C'], durationMs: 200_000 }
    ]),
    gdstudio
  });

  const counts = countFailuresByReason(failures);
  assert.equal(counts.no_match, 1);
  assert.equal(counts.no_url, 1);
  assert.equal(counts.platform_marked, 0, '路由不经原平台取源 ⇒ 不该有 platform_marked');
  const sum = counts.no_match + counts.no_url + counts.platform_marked;
  assert.equal(sum, failures.length, '三类之和恒等于失败总数');
});

test('describeRoute 含元数据出处与取源平台（诊断用，不含凭据）', async () => {
  const result = await routeTrack(track(), {
    meting: metingStub([{ id: '28738509', title: '奏 (かなで)', artists: ['飯田友子'], durationMs: 304000 }]),
    gdstudio: gdstudioStub('ok')
  });
  const text = describeRoute(result, 'tencent');
  assert.match(text, /QQ音乐/);
  assert.match(text, /28738509/);
  assert.equal(/keyst|cookie|password/i.test(text), false, '诊断文本不得含凭据');
});
