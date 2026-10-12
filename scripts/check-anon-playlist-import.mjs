/**
 * 非网易云歌单导入·实机验收（ADR-0044 落地验证）
 *
 * 走**真实链路**：匿名读歌单 → 路由网易云取完整音源 → 落库形状产出。
 * ⚠️ **不写真实索引库**：`onTrack` 只在内存里收集，绝不触碰 `remote_tracks`
 * 之外的任何真实状态（写库会覆盖既有数据，须显式确认后才可做）。
 *
 * 用法：node scripts/check-anon-playlist-import.mjs [--platform kuwo|kugou] [--playlist <id>] [--limit N]
 *   - kuwo  默认歌单 1082685104（酷我 pid）
 *   - kugou 默认歌单 gcid_3zo0k7swzjbz0f2（也接受纯数字 specialid）
 */

import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const dist = require('../packages/music-import/dist/index.js');

const args = process.argv.slice(2);
const argOf = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};

/** 各平台的默认验收歌单（均为实测匿名可读）。 */
const PLATFORM = argOf('platform', 'kuwo');
const DEFAULT_PLAYLISTS = { kuwo: '1082685104', kugou: 'gcid_3zo0k7swzjbz0f2' };
const PLAYLIST_ID = argOf('playlist', DEFAULT_PLAYLISTS[PLATFORM] ?? DEFAULT_PLAYLISTS.kuwo);
const LIMIT = Number(argOf('limit', '12'));

const failures = [];
function check(label, ok, detail = '') {
  console.log(`  ${ok ? '✔' : '✗'} ${label}${detail ? ` —— ${detail}` : ''}`);
  if (!ok) failures.push(label);
}

console.log(`=== 实机验收：${PLATFORM} 歌单 ${PLAYLIST_ID}（limit=${LIMIT}）===\n`);

console.log(`[1] ${PLATFORM} 匿名读歌单（零凭据）`);
const reader = PLATFORM === 'kugou' ? dist.createKugouAnonClient() : dist.createKuwoAnonClient();
let tracks;
try {
  tracks = await reader.playlistTracks(PLAYLIST_ID, { limit: LIMIT });
  check('匿名读到曲目', tracks.length > 0, `${tracks.length} 首`);
  const withDuration = tracks.filter((t) => typeof t.durationMs === 'number' && t.durationMs > 0);
  check(
    '时长字段完整（路由闸门依赖它）',
    withDuration.length === tracks.length,
    `${withDuration.length}/${tracks.length}`
  );
  const withArtist = tracks.filter((t) => t.artists.length > 0);
  check('艺人字段完整', withArtist.length === tracks.length, `${withArtist.length}/${tracks.length}`);
  console.log('  样例：');
  for (const t of tracks.slice(0, 3)) {
    console.log(
      `    - ${t.title.slice(0, 34).padEnd(36)} ${t.artists.join('/').slice(0, 20).padEnd(22)} ${t.durationMs}ms`
    );
  }
} catch (error) {
  check('匿名读到曲目', false, error.message);
  console.log('\n❌ 第一步就失败，后续无法验证。');
  process.exit(1);
}

console.log('\n[2] 路由到网易云（真实搜索 + gdstudio取源）');
// ⚠️ `routeTracks` 接受**整批**并返回 `{ routed, failures }`（不是逐首调用）。
const { routed, failures: routeFailures } = await dist.routeTracks(tracks, {
  meting: dist.createMetingClient(),
  gdstudio: dist.createGdstudioClient()
});
const rate = Math.round((routed.length / tracks.length) * 100);
console.log(`  路由成功 ${routed.length}/${tracks.length}（${rate}%）`);
for (const r of routed.slice(0, 3)) {
  console.log(`    ★ ${r.track.title.slice(0, 30).padEnd(32)} → netease:${r.neteaseId}`);
}
for (const f of routeFailures.slice(0, 4)) {
  console.log(`    ✗ ${f.track.title.slice(0, 30).padEnd(32)} ${f.failure.reason}`);
}

console.log('\n[3] 落库形状（onTrack 产出，不写真实库）');
// ⚠️ 必须用 `neteaseTrack` 而**不是 `track`**：后者 platform 仍是 kuwo，
// `runOnlineImport` 会按 platform 回酷我取源、丢弃路由阶段解析好的完整直链。
const neteaseTracks = routed.map((r) => r.neteaseTrack);
check(
  '路由产出的曲目已换源为网易云',
  neteaseTracks.every((t) => t.platform === 'netease'),
  neteaseTracks.map((t) => t.platform).join(',') || '(空)'
);
const collected = [];
try {
  // ⚠️ 签名是 `runOnlineImport(deps, playlist, options)` —— **deps 在前**（不是 options 在前）。
  await dist.runOnlineImport(
    { meting: dist.createMetingClient(), gdstudio: dist.createGdstudioClient() },
    {
      platform: 'netease',
      id: `route-from-${PLATFORM}-${PLAYLIST_ID}`,
      name: `${PLATFORM} ${PLAYLIST_ID} 路由实机验收`,
      tracks: neteaseTracks
    },
    {
      onTrack: (result) => {
        collected.push(result);
      }
    }
  );
  check('onTrack 逐曲回调', collected.length === neteaseTracks.length, `${collected.length}/${neteaseTracks.length}`);
  // ⚠️ 产出字段是 `source` / `sourceFailure` / `reason`，**没有 `playable`** ——
  // `playable` 是 `RemoteTrack` 上的平台侧标记，不是导入结果字段。
  const withSource = collected.filter((r) => r.source !== undefined);
  console.log(`  取源成功 ${withSource.length}/${collected.length}`);
  const channels = [...new Set(withSource.map((r) => r.source.channel))];
  if (channels.length > 0) console.log(`  解析通道：${channels.join(', ')}`);
  const sample = collected[0];
  if (sample) {
    console.log(`  产出字段：${Object.keys(sample).join(', ')}`);
    check(
      '取源成功项带来源身份',
      withSource.every((r) => r.source.resolvedFrom === 'netease' && r.source.sourceId),
      withSource.map((r) => r.source.resolvedFrom).join(',')
    );
    check(
      '取源失败项带原因分类',
      collected.every((r) => r.source !== undefined || (r.sourceFailure?.reason && r.reason)),
      collected
        .filter((r) => !r.source)
        .map((r) => r.sourceFailure?.reason)
        .join(',') || '(无失败项)'
    );
    check(
      '歌词状态已分类',
      collected.every((r) => typeof r.lyricState === 'string'),
      [...new Set(collected.map((r) => r.lyricState))].join(',')
    );
  }
} catch (error) {
  check('runOnlineImport 执行', false, error.message);
}

console.log('\n=== 结论 ===');
if (failures.length === 0) {
  console.log(`✔ 全部检查通过。实机路由命中率 ${rate}%。`);
} else {
  console.log(`✗ ${failures.length} 项未通过：${failures.join('、')}`);
}
console.log('ℹ 本脚本未写入真实索引库（onTrack 仅内存收集）。');
process.exit(failures.length === 0 ? 0 : 1);
