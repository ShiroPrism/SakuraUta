import assert from 'node:assert/strict';
import test from 'node:test';

const { usePlaybackQueue } = await import('../src/renderer/composables/usePlaybackQueue.ts');
const {
  buildTrackQueuePayload,
  canLocateQueueTrack,
  folderQueueSource,
  formatQueueDuration,
  isCurrentPlaybackTarget,
  libraryQueueSource,
  onlinePlaylistQueueSource,
  searchQueueSource,
  shouldAutoAdvanceTrackQueue,
  toTrackQueueEntries,
  unplayableTrackMessage
} = await import('../src/renderer/utils/playbackQueue.ts');
const { remoteAudioLabel, remoteTrackAudioState } = await import('../src/renderer/utils/remotePlaylistDisplay.ts');

const row = (songId, title = songId, album = '', duration = 180, remote) => ({
  songId,
  title,
  artist: 'artist',
  album,
  hasCover: false,
  fileSize: 0,
  modifiedAt: 0,
  duration,
  rootPath: null,
  relativeDir: null,
  dirPath: '',
  ...(remote ? { remote } : {})
});

const track = (songId, overrides = {}) => ({
  mode: 'tracks',
  songId,
  title: overrides.title ?? songId,
  artist: overrides.artist ?? 'artist',
  album: overrides.album ?? '',
  durationSec: overrides.durationSec ?? 180,
  mediaKind: 'audio',
  playable: overrides.playable ?? true
});

const hit = (songId, time) => ({
  songId,
  time,
  rawText: `line-${time}`,
  mediaKind: 'audio',
  tokens: [],
  songTitle: songId
});

const makeQueue = () => {
  const playedHits = [];
  const playedTracks = [];
  const queue = usePlaybackQueue({
    getPlayingHit: () => null,
    playEntry: async (entry) => {
      playedHits.push(entry);
    },
    playTrackEntry: async (entry, index) => {
      playedTracks.push({ entry, index });
    }
  });
  return { queue, playedHits, playedTracks };
};

test('hit queue keeps songId + time cursor identity', async () => {
  const { queue, playedHits } = makeQueue();
  queue.replaceFromResults(
    [
      { songId: 'A - Song', mediaKind: 'audio', origin: 'local', hits: [hit('A - Song', 10), hit('A - Song', 20)] },
      { songId: 'B - Song', mediaKind: 'audio', origin: 'local', hits: [hit('B - Song', 30)] }
    ],
    searchQueueSource('言葉')
  );

  assert.equal(queue.queueMode.value, 'hits');
  assert.equal(queue.queueSource.value.label, '搜索结果 · 言葉');
  assert.equal(queue.playbackQueue.value.length, 3);
  assert.equal(queue.findQueueIndex({ songId: 'A - Song', time: 20 }), 1);
  assert.equal(queue.findQueueIndex({ songId: 'B - Song', time: 10 }), -1);

  queue.alignCursorToSongStart('B - Song');
  assert.equal(queue.currentQueueIndex.value, 2);

  await queue.playQueueItem(0);
  assert.equal(playedHits.length, 1);
  assert.equal(playedHits[0].time, 10);
});

test('track queue is read-only, plays by index, and disambiguates duplicate songIds', async () => {
  const { queue, playedTracks } = makeQueue();
  queue.replaceFromTracks([track('A', { title: 'A1' }), track('A', { title: 'A2' }), track('B')], libraryQueueSource());

  // 只读是模型契约（命中与曲目共用同一个 owner），不是"按钮藏着"：重新引入移除能力必须先改这里。
  assert.equal('removeQueueItem' in queue, false, 'queue model must not expose any removal capability');
  assert.equal(queue.queueMode.value, 'tracks');
  assert.equal(queue.queueSource.value.label, '歌曲 · 整个曲库');
  queue.alignCursorToSongStart('A', 1);
  assert.equal(queue.currentQueueIndex.value, 1);

  queue.setPlaybackTargetTrackIndex(1);
  assert.equal(queue.findQueueIndex({ songId: 'A', time: 0 }), 1);

  await queue.playQueueItem(2);
  assert.deepEqual(
    playedTracks.map(({ index }) => index),
    [2]
  );
  assert.equal(playedTracks[0].entry.mode, 'tracks');
});

test('failed track request can clear the pending target index', () => {
  const { queue } = makeQueue();
  queue.replaceFromTracks([track('A'), track('A')], libraryQueueSource());
  queue.setPlaybackTargetTrackIndex(1);
  assert.equal(queue.findQueueIndex({ songId: 'A', time: 0 }), 1);
  queue.clearPlaybackTargetTrackIndex();
  assert.equal(queue.findQueueIndex({ songId: 'A', time: 0 }), 0);
});

test('successful track request consumes the pending target index', () => {
  const { queue } = makeQueue();
  queue.replaceFromTracks([track('A'), track('A')], libraryQueueSource());
  queue.setPlaybackTargetTrackIndex(1);
  assert.equal(queue.findQueueIndex({ songId: 'A', time: 0 }), 1);
  queue.consumePlaybackTargetTrackIndex();
  assert.equal(queue.findQueueIndex({ songId: 'A', time: 0 }), 0);
});

test('replacing the queue replaces both entries and source atomically', () => {
  const { queue } = makeQueue();
  queue.replaceFromResults(
    [{ songId: 'A - Song', mediaKind: 'audio', origin: 'local', hits: [hit('A - Song', 10)] }],
    searchQueueSource('one')
  );
  queue.alignCursorToSongStart('A - Song');

  queue.replaceFromTracks([track('B')], onlinePlaylistQueueSource('夜の歌'));
  assert.equal(queue.currentQueueIndex.value, -1);
  assert.equal(queue.queueSource.value.kind, 'online-playlist');
  assert.equal(queue.queueSource.value.label, '在线歌单 · 夜の歌');
  assert.deepEqual(
    queue.playbackQueue.value.map((entry) => [entry.mode, entry.songId]),
    [['tracks', 'B']]
  );
});

test('remote audio mapping distinguishes local, restricted, online, and unavailable states', () => {
  // 对拍判据：把 `playable=false` 映射改回 unavailable 时，下一行必须变红。
  assert.equal(remoteTrackAudioState({ songId: 'local', localSongId: 'local', playable: false }), 'local');
  assert.equal(remoteTrackAudioState({ songId: 'remote:netease:1', localSongId: null, playable: false }), 'restricted');
  assert.equal(remoteTrackAudioState({ songId: 'remote:netease:2', localSongId: null, playable: true }), 'online');
  assert.equal(remoteTrackAudioState({ songId: 'not-remote', localSongId: null, playable: true }), 'unavailable');
  assert.equal(
    remoteTrackAudioState({ songId: 'remote:future-provider:3', localSongId: null, playable: true }),
    'online',
    'renderer must not own a second provider allowlist; runtime resolution is authoritative'
  );

  assert.equal(remoteAudioLabel('local'), '本地');
  assert.equal(remoteAudioLabel('restricted'), 'VIP');
  assert.equal(remoteAudioLabel('online'), '在线');
  assert.equal(remoteAudioLabel('unavailable'), '—');
});

test('track mapping lets restricted entries request playback and preserves unavailable entries', () => {
  const rows = [
    { ...row('local', 'Local', 'Album', 180, { lyric: 'ok', audio: 'local', cache: 'none' }), artist: 'Local Artist' },
    row('remote:ok', 'Remote OK', '', 0, { lyric: 'ok', audio: 'online', cache: 'none' }),
    row('remote:vip', 'Remote VIP', '', 180, { lyric: 'ok', audio: 'restricted', cache: 'none' }),
    row('remote:none', 'Remote Missing', '', 42, { lyric: 'missing', audio: 'unavailable', cache: 'none' })
  ];
  const entries = toTrackQueueEntries(rows);
  assert.equal(entries.length, 4);
  assert.equal(entries[0].artist, 'Local Artist');
  assert.equal(entries[0].playable, true);
  assert.equal(entries[1].album, '');
  assert.equal(entries[2].playable, true, 'restricted only marks the import-time fact, not absolute unplayability');
  assert.equal(entries[3].playable, false);
  assert.equal(unplayableTrackMessage(entries[3]), '无法播放「Remote Missing」：该曲目不可取源');

  const payload = buildTrackQueuePayload({ song: rows[2], visibleSongs: rows }, onlinePlaylistQueueSource('夜の歌'));
  assert.equal(payload.targetIndex, 2);
  assert.equal(payload.targetSongId, 'remote:vip');
  assert.deepEqual(
    payload.entries.map((entry) => entry.songId),
    ['local', 'remote:ok', 'remote:vip', 'remote:none']
  );
  assert.equal(payload.source.label, '在线歌单 · 夜の歌');
});

test('source labels and duration placeholders use the reviewed wording', () => {
  assert.equal(libraryQueueSource().label, '歌曲 · 整个曲库');
  assert.equal(folderQueueSource('jp/AAA').label, '文件夹 · jp/AAA');
  assert.equal(searchQueueSource(' 可愛い ').label, '搜索结果 · 可愛い');
  assert.equal(searchQueueSource(' 可愛い ', 'audio').label, '搜索结果 · 可愛い · 仅音频');
  assert.equal(searchQueueSource(' 可愛い ', 'video').label, '搜索结果 · 可愛い · 仅视频');
  assert.equal(formatQueueDuration(0), '--:--');
  assert.equal(formatQueueDuration(Number.NaN), '--:--');
  assert.equal(formatQueueDuration(65.9), '1:05');
});

test('auto advance only applies to tracks mode, matching current entry, with a next item', () => {
  const valid = {
    mode: 'tracks',
    currentIndex: 1,
    queueLength: 3,
    currentEntrySongId: 'B',
    endedSongId: 'B'
  };
  assert.equal(shouldAutoAdvanceTrackQueue(valid), true);
  assert.equal(shouldAutoAdvanceTrackQueue({ ...valid, mode: 'hits' }), false);
  assert.equal(shouldAutoAdvanceTrackQueue({ ...valid, currentEntrySongId: 'A' }), false);
  assert.equal(shouldAutoAdvanceTrackQueue({ ...valid, endedSongId: 'A' }), false);
  assert.equal(shouldAutoAdvanceTrackQueue({ ...valid, currentIndex: 2 }), false);
  assert.equal(shouldAutoAdvanceTrackQueue({ ...valid, endedSongId: '' }), false);
});

test('locate button is only enabled for a valid track queue cursor', () => {
  assert.equal(canLocateQueueTrack({ mode: 'tracks', currentIndex: 0, queueLength: 3 }), true);
  assert.equal(canLocateQueueTrack({ mode: 'tracks', currentIndex: 2, queueLength: 3 }), true);
  assert.equal(canLocateQueueTrack({ mode: 'tracks', currentIndex: -1, queueLength: 3 }), false);
  assert.equal(canLocateQueueTrack({ mode: 'tracks', currentIndex: 3, queueLength: 3 }), false);
  assert.equal(canLocateQueueTrack({ mode: 'tracks', currentIndex: 0, queueLength: 0 }), false);
  assert.equal(canLocateQueueTrack({ mode: 'hits', currentIndex: 0, queueLength: 3 }), false);
});

test('clicking the current playback target toggles instead of restarting', () => {
  assert.equal(isCurrentPlaybackTarget({ targetSongId: 'A', currentSongId: 'A' }), true);
  assert.equal(isCurrentPlaybackTarget({ targetSongId: 'A', currentSongId: 'B' }), false);
  assert.equal(isCurrentPlaybackTarget({ targetSongId: 'A', currentSongId: '' }), false);

  // 曲目队列必须同时命中队列下标，重复 songId 的另一项不能被误判成当前项。
  assert.equal(
    isCurrentPlaybackTarget({
      targetSongId: 'A',
      currentSongId: 'A',
      targetQueueIndex: 2,
      currentQueueIndex: 2
    }),
    true
  );
  assert.equal(
    isCurrentPlaybackTarget({
      targetSongId: 'A',
      currentSongId: 'A',
      targetQueueIndex: 2,
      currentQueueIndex: 3
    }),
    false
  );
});
