import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import zhCN from '../src/renderer/i18n/locales/zh-CN.ts';
import en from '../src/renderer/i18n/locales/en.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RENDERER = path.join(HERE, '..', 'src', 'renderer');
const read = (relativePath) => readFile(path.join(RENDERER, relativePath), 'utf8');

test('SongListPanel emits a snapshot of the currently visible sorted list', async () => {
  const source = await read('components/SongListPanel.vue');
  assert.match(source, /play:\s*\[payload:\s*SongListPlayPayload\]/);
  assert.match(source, /visibleSongs:\s*\[\.\.\.filteredSongs\.value\]/);
  assert.match(source, /@click="emitPlay\(song\)"/);
  assert.doesNotMatch(source, /@click="\$emit\('play',\s*song\)"/);
});

test('library, folders, and playlist views forward the full play payload', async () => {
  const [library, folders, playlist] = await Promise.all([
    read('views/LibraryView.vue'),
    read('views/FoldersView.vue'),
    read('views/PlaylistView.vue')
  ]);

  assert.match(library, /@play="\$emit\('play', \$event\)"/);
  assert.match(library, /play:\s*\[payload:\s*SongListPlayPayload\]/);
  assert.match(folders, /@play="\$emit\('play', \$event\)"/);
  assert.match(folders, /play:\s*\[payload:\s*SongListPlayPayload\]/);
  assert.match(playlist, /@play="onPlaySong\(\$event\)"/);
  assert.match(playlist, /onPlaySong:\s*\(payload:\s*SongListPlayPayload\)/);
  assert.doesNotMatch(playlist, /@play="onPlaySong\(\$event\.songId\)"/);
});

test('view bindings turn all three list origins into a track queue payload', async () => {
  const source = await read('composables/useViewBindings.ts');
  assert.match(source, /shell\.playTrackQueue\(buildTrackQueuePayload\(payload,\s*libraryQueueSource\(\)\)\)/);
  assert.match(source, /folderQueueSource\(label\)/);
  assert.match(source, /onlinePlaylistQueueSource\(playlistName\)/);
  assert.doesNotMatch(source, /playSongFromList/);
});

test('the queue has a single surface that branches by mode', async () => {
  const overlayList = await read('components/PlaybackQueueList.vue');

  assert.match(overlayList, /queueMode\s*===\s*'hits'/);
  assert.match(overlayList, /queueSource/);
  assert.match(overlayList, /aria-current/);
  assert.match(overlayList, /SongHitsCard/);
  assert.match(overlayList, /<span>#<\/span>/);
  assert.match(overlayList, /t\('library\.columns\.title'\)/);
  assert.match(overlayList, /t\('library\.columns\.album'\)/);
  assert.match(overlayList, /t\('library\.columns\.duration'\)/);
  assert.equal(zhCN.library.columns.title, '歌曲');
  assert.equal(zhCN.library.columns.album, '专辑');
  assert.equal(zhCN.library.columns.duration, '时长');
  assert.match(overlayList, /h-\[72px\].*rounded-lg border px-6/);
  assert.match(overlayList, /'border-transparent bg-\[var\(--ok-surface-1\)\] hover:bg-\[var\(--ok-surface-3\)\]'/);
  assert.match(overlayList, /import \{ buildSongCoverVersion, getSongCoverUrl \} from '\.\.\/utils\/coverUrl\.js';/);
  assert.match(overlayList, /<img\s/);
  assert.match(overlayList, /:src="getTrackCoverUrl\(entry\)"/);
  assert.match(overlayList, /failedCoverUrls\.has\(getTrackCoverUrl\(entry\)\)/);
  assert.match(overlayList, /loading="lazy"/);
  assert.match(overlayList, /decoding="async"/);
  assert.match(overlayList, /@error="markCoverFailed\(getTrackCoverUrl\(entry\)\)"/);
  assert.match(overlayList, /v-if="queueMode === 'tracks'"/);
  assert.match(overlayList, /h-9 w-9 items-center justify-center rounded-full/);
  assert.match(overlayList, /:disabled="!canLocateCurrentTrack"/);
  assert.match(overlayList, /canLocateQueueTrack/);
  assert.match(overlayList, /'player\.queue\.locateCurrent'/);
  assert.match(overlayList, /'player\.queue\.locateUnavailable'/);
  assert.equal(zhCN.player.queue.locateCurrent, '定位当前播放项');
  assert.equal(zhCN.player.queue.locateUnavailable, '当前播放项不在播放队列中');
  assert.ok(en.player.queue.locateCurrent.length > 0);
  assert.match(overlayList, /<Crosshair class="h-4 w-4" \/>/);
  assert.match(overlayList, /smoothScrollTo\(container, targetTop\)/);
  assert.match(overlayList, /cancelSmoothScroll\(container\)/);
  assert.match(overlayList, /onBeforeUnmount\(\(\) => \{/);
  assert.match(overlayList, /cancelSmoothScroll\(containerRef\.value\)/);
  assert.match(overlayList, /<Music class="h-4 w-4" \/>/);
  assert.match(overlayList, /\{\{ entry\.artist \}\}/);
  const trackRowBaseClass = overlayList.match(/class="(playback-queue-track-row[^"]*)"/)?.[1] ?? '';
  assert.ok(trackRowBaseClass, 'track row base class must be discoverable');
  assert.doesNotMatch(
    trackRowBaseClass,
    /bg-\[var\(--ok-surface-1\)\]/,
    'surface background must stay conditional so it cannot override the current-track brand background'
  );
  // 旧曲目前缀的行查找（`ol > li > button`）随虚拟层一并删除；命中行仍走 rowElements。
  assert.doesNotMatch(overlayList, /querySelectorAll<HTMLElement>\('ol > li > button'\)/);
  assert.match(overlayList, /rowElements/);
  assert.match(overlayList, /registerHitRow/);
  assert.match(overlayList, /suppressScrollForIndex/);
  assert.match(overlayList, /props\.currentIndex < 0/);
  assert.match(overlayList, /queueSource\.kind/);
  assert.match(overlayList, /RETRY_DELAYS_MS/);
  assert.doesNotMatch(overlayList, /:ref="\(element\) => registerTrackRow/);
});

test('queue tracks branch is a full virtual list while hits keeps the DOM prefix', async () => {
  const overlayList = await read('components/PlaybackQueueList.vue');
  const template = overlayList.slice(0, overlayList.indexOf('<script setup'));
  const tracksMarker = template.indexOf('<!-- 曲目队列');
  assert.ok(tracksMarker > 0, 'tracks branch marker must exist so the two render paths stay separable');

  const hitsBranch = template.slice(0, tracksMarker);
  const tracksBranch = template.slice(template.indexOf('-->', tracksMarker) + 3);

  // 命中队列：200 条 DOM 前缀 + 整页揭示不动。
  assert.match(hitsBranch, /visibleHitsQueue/);
  assert.match(hitsBranch, /t\('player\.queue\.showMore'\)/);
  assert.equal(zhCN.player.queue.showMore, '显示更多');
  assert.equal(en.player.queue.showMore, 'Show more');
  assert.match(overlayList, /queueVisibleCount\(/);
  assert.match(overlayList, /revealQueuePage\(/);
  assert.doesNotMatch(overlayList, /visibleQueue\b/);

  // 曲目队列：没有可见前缀 / 渲染上限 / 「显示更多」。
  assert.doesNotMatch(
    tracksBranch,
    /player\.queue\.showMore|player\.queue\.shownProgress|显示更多|已显示|renderLimit|visibleHitsQueue|hasMoreHitEntries/
  );

  // 曲目队列：固定表头在滚动容器外 + 固定行高虚拟窗口（与 SongListPanel 同口径）。
  assert.match(overlayList, /const ROW_HEIGHT = 80;/);
  assert.match(overlayList, /const OVERSCAN_ROWS = 6;/);
  assert.match(overlayList, /const virtualRange = computed/);
  assert.match(overlayList, /Math\.max\(0, firstVisible - OVERSCAN_ROWS\)/);
  assert.match(overlayList, /firstVisible \+ visibleRows \+ OVERSCAN_ROWS/);
  assert.match(overlayList, /const virtualTracks = computed/);
  assert.match(overlayList, /virtualRange\.value\.start \* ROW_HEIGHT/);
  assert.match(overlayList, /props\.queue\.length \* ROW_HEIGHT/);
  assert.match(tracksBranch, /height: `\$\{totalTracksHeight\}px`/);
  assert.match(tracksBranch, /translateY\(\$\{virtualOffset\}px\)/);
  assert.match(tracksBranch, /v-for="\{ entry, index \} in virtualTracks"/);
  assert.match(tracksBranch, /class="relative mt-1"/);
  // 固定表头：必须在滚动容器（`ref="containerRef"`）之前，不能随列表滚走。
  const headerIndex = tracksBranch.indexOf('<span>#</span>');
  const scrollContainerIndex = tracksBranch.indexOf('ref="containerRef"');
  assert.ok(
    headerIndex > -1 && scrollContainerIndex > headerIndex,
    'tracks header must render outside (before) the scroll container'
  );
  // 旧的 DOM 前缀行列表（`<ol>` + `<li>`）已随虚拟层删除。
  assert.doesNotMatch(tracksBranch, /<ol\b/);
  assert.match(overlayList, /flatIndex \* ROW_HEIGHT - \(container\.clientHeight - ROW_HEIGHT\) \/ 2/);
  assert.match(overlayList, /new ResizeObserver/);
  assert.match(overlayList, /playTrackEntry\(index\)/);
  // tracks 恢复滚动只消费 scrollTop，renderLimit 只在 hits 分支回到内存。
  assert.match(overlayList, /if \(props\.queueMode === 'hits'\) \{/);
});

test('current track rows use a conspicuous shared treatment with a non-color marker', async () => {
  const [songList, overlayList] = await Promise.all([
    read('components/SongListPanel.vue'),
    read('components/PlaybackQueueList.vue')
  ]);

  for (const source of [songList, overlayList]) {
    assert.match(source, /current-track-row/);
    assert.match(source, /data-current-track-marker/);
    assert.match(source, /bg-\[var\(--ok-current-track-bg\)\]/);
    assert.match(source, /hover:bg-\[var\(--ok-current-track-bg-hover\)\]/);
    assert.match(source, /absolute bottom-2 left-0 top-2 w-\[3px\] rounded-full bg-\[var\(--ok-brand\)\]/);
    assert.match(source, /font-semibold text-\[var\(--ok-brand-text\)\]/);
    assert.doesNotMatch(source, /border-l-(?:\[[2-9]\d*px\]|[2-9])/);
  }
});

test('current track background tokens are stronger in dark mode and restrained in light mode', async () => {
  const source = await read('App.vue');
  assert.match(source, /--ok-current-track-bg:\s*color-mix\(in srgb, var\(--ok-brand\) 22%/);
  assert.match(source, /--ok-current-track-bg-hover:\s*color-mix\(in srgb, var\(--ok-brand\) 26%/);
  assert.match(source, /--ok-current-track-bg:\s*color-mix\(in srgb, var\(--ok-brand\) 10%/);
  assert.match(source, /--ok-current-track-bg-hover:\s*color-mix\(in srgb, var\(--ok-brand\) 14%/);
});

test('composition root has a single ended handler and no list-only playback bypass', async () => {
  const [source, orchestrator] = await Promise.all([read('App.vue'), read('composables/usePlaybackOrchestrator.ts')]);
  assert.match(source, /@ended="onAudioEnded"/);
  assert.match(orchestrator, /shouldAutoAdvanceTrackQueue/);
  assert.match(orchestrator, /audioElement\.currentSrc/);
  assert.match(orchestrator, /getSongAudioUrl\(currentEntry\.songId\)/);
  assert.match(orchestrator, /playTrackQueue/);
  assert.doesNotMatch(source, /const playSongFromList/);
  assert.doesNotMatch(orchestrator, /const playSongFromList/);
  assert.match(orchestrator, /playNext/);
  assert.match(orchestrator, /playTrackQueueEntry\(target,\s*nextIndex(?:,\s*playOptions)?\)/);
});

test('list and queue row clicks toggle the current playback target instead of restarting', async () => {
  const orchestrator = await read('composables/usePlaybackOrchestrator.ts');
  assert.match(orchestrator, /isCurrentPlaybackTarget\(/);
  assert.match(orchestrator, /targetSongId: payload\.targetSongId/);
  assert.match(orchestrator, /currentQueueIndex: queue\.currentQueueIndex\.value/);
  assert.match(orchestrator, /toggleCurrentMedia\(\)/);
  assert.doesNotMatch(orchestrator, /playTrackQueue\([\s\S]{0,120}playSongById\(payload\.targetSongId\)/);
});

test('playback errors are visible outside the search route', async () => {
  const [source, toast] = await Promise.all([read('App.vue'), read('components/navigation/PlaybackErrorToast.vue')]);
  assert.match(source, /<PlaybackErrorToast\s+:message="error"\s+@dismiss="error = ''"\s*\/>/);
  assert.match(toast, /role="alert"/);
  assert.match(toast, /aria-live="assertive"/);
  assert.match(toast, /:aria-label="t\('nav\.dismissPlaybackError'\)"/);
  assert.equal(zhCN.nav.dismissPlaybackError, '关闭播放错误提示');
  assert.ok(en.nav.dismissPlaybackError.length > 0);
  assert.match(toast, /bottom:\s*96px/);
});
