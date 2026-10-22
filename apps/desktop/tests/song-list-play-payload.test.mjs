import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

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

test('both queue surfaces branch by mode and preserve hit-only controls', async () => {
  const [overlayList, queuePanel] = await Promise.all([
    read('components/PlaybackQueueList.vue'),
    read('components/QueuePanel.vue')
  ]);

  for (const source of [overlayList, queuePanel]) {
    assert.match(source, /queueMode\s*===\s*'hits'/);
    assert.match(source, /queueSource/);
    assert.match(source, /aria-current/);
  }
  assert.match(overlayList, /SongHitsCard/);
  assert.match(overlayList, /<span>#<\/span>/);
  assert.match(overlayList, /<span>歌曲<\/span>/);
  assert.match(overlayList, /<span>专辑<\/span>/);
  assert.match(overlayList, /<span>时长<\/span>/);
  assert.match(overlayList, /h-\[72px\].*rounded-lg border px-6/);
  assert.match(overlayList, /'border-transparent bg-\[var\(--ok-surface-1\)\] hover:bg-\[var\(--ok-surface-3\)\]'/);
  assert.match(overlayList, /import \{ getSongCoverUrl \} from '\.\.\/utils\/coverUrl\.js';/);
  assert.match(overlayList, /<img\s/);
  assert.match(overlayList, /:src="getSongCoverUrl\(entry\.songId\)"/);
  assert.match(overlayList, /failedCoverIds\.has\(entry\.songId\)/);
  assert.match(overlayList, /loading="lazy"/);
  assert.match(overlayList, /decoding="async"/);
  assert.match(overlayList, /@error="markCoverFailed\(entry\.songId\)"/);
  assert.match(overlayList, /v-if="queueMode === 'tracks'"/);
  assert.match(overlayList, /h-9 w-9 items-center justify-center rounded-full/);
  assert.match(overlayList, /:disabled="!canLocateCurrentTrack"/);
  assert.match(overlayList, /canLocateQueueTrack/);
  assert.match(overlayList, /'定位当前播放歌曲'/);
  assert.match(overlayList, /'当前播放歌曲不在播放队列中'/);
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
  assert.match(overlayList, /\.querySelectorAll<HTMLElement>\('ol > li > button'\)/);
  assert.match(overlayList, /suppressScrollForIndex/);
  assert.match(overlayList, /props\.currentIndex < 0/);
  assert.match(overlayList, /queueSource\.kind/);
  assert.match(overlayList, /RETRY_DELAYS_MS/);
  assert.doesNotMatch(overlayList, /:ref="\(element\) => registerTrackRow/);
  assert.match(queuePanel, /v-else-if="queueMode === 'hits'"/);
  assert.match(queuePanel, /class="ok-queue-panel__remove"/);
  assert.match(queuePanel, /queueMode === 'hits'/);
  assert.match(queuePanel, /v-else class="ok-queue-panel__list/);
});

test('current track rows use a conspicuous shared treatment with a non-color marker', async () => {
  const [songList, overlayList, queuePanel] = await Promise.all([
    read('components/SongListPanel.vue'),
    read('components/PlaybackQueueList.vue'),
    read('components/QueuePanel.vue')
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

  assert.match(queuePanel, /data-current-track-marker/);
  assert.match(queuePanel, /\.ok-queue-panel__track\.is-current\s*\{[^}]*background:\s*var\(--ok-current-track-bg\)/s);
  assert.match(
    queuePanel,
    /\.ok-queue-panel__track\.is-current:hover\s*\{[^}]*background:\s*var\(--ok-current-track-bg-hover\)/s
  );
  assert.match(
    queuePanel,
    /\.ok-queue-panel__current-marker\s*\{[^}]*width:\s*3px[^}]*background:\s*var\(--ok-brand\)/s
  );
  assert.match(
    queuePanel,
    /\.ok-queue-panel__track\.is-current \.ok-queue-panel__track-title\s*\{[^}]*font-weight:\s*600/s
  );
  assert.doesNotMatch(queuePanel, /border-l-(?:\[[2-9]\d*px\]|[2-9])/);
});

test('current track background tokens are stronger in dark mode and restrained in light mode', async () => {
  const source = await read('App.vue');
  assert.match(source, /--ok-current-track-bg:\s*color-mix\(in srgb, var\(--ok-brand\) 22%/);
  assert.match(source, /--ok-current-track-bg-hover:\s*color-mix\(in srgb, var\(--ok-brand\) 26%/);
  assert.match(source, /--ok-current-track-bg:\s*color-mix\(in srgb, var\(--ok-brand\) 10%/);
  assert.match(source, /--ok-current-track-bg-hover:\s*color-mix\(in srgb, var\(--ok-brand\) 14%/);
});

test('composition root has a single ended handler and no list-only playback bypass', async () => {
  const source = await read('App.vue');
  assert.match(source, /@ended="onAudioEnded"/);
  assert.match(source, /shouldAutoAdvanceTrackQueue/);
  assert.match(source, /audioElement\.currentSrc/);
  assert.match(source, /getSongAudioUrl\(currentEntry\.songId\)/);
  assert.match(source, /playTrackQueue/);
  assert.doesNotMatch(source, /const playSongFromList/);
  assert.match(source, /playNext/);
  assert.match(source, /playTrackQueueEntry\(target,\s*nextIndex\)/);
});

test('playback errors are visible outside the search route', async () => {
  const [source, toast] = await Promise.all([read('App.vue'), read('components/navigation/PlaybackErrorToast.vue')]);
  assert.match(source, /<PlaybackErrorToast\s+:message="error"\s+@dismiss="error = ''"\s*\/>/);
  assert.match(toast, /role="alert"/);
  assert.match(toast, /aria-live="assertive"/);
  assert.match(toast, /aria-label="关闭播放错误提示"/);
  assert.match(toast, /bottom:\s*96px/);
});
