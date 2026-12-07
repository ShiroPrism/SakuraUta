import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const renderer = path.join(here, '..', 'src', 'renderer');

test('PlayerControls：倍速按钮支持点击恢复 1.0x 与切回上次非默认倍速', () => {
  const controls = fs.readFileSync(path.join(renderer, 'components', 'PlayerControls.vue'), 'utf8');
  const bottomBar = fs.readFileSync(path.join(renderer, 'components', 'navigation', 'BottomPlayerBar.vue'), 'utf8');
  const app = fs.readFileSync(path.join(renderer, 'App.vue'), 'utf8');

  assert.match(controls, /class="ok-player-controls__rate-btn"[\s\S]*?@click="togglePlaybackRate"/);
  assert.match(controls, /const isNonDefaultPlaybackRate = \(value: number\) => Math\.abs\(value - 1\) > 1e-6;/);
  assert.match(controls, /const lastNonDefaultPlaybackRate = ref<number \| null>/);
  assert.match(
    controls,
    /const togglePlaybackRate = \(\) => \{\s*if \(isNonDefaultPlaybackRate\(props\.playbackRate\)\) \{\s*emit\('playback-rate-change', 1\);\s*return;\s*\}\s*if \(lastNonDefaultPlaybackRate\.value !== null\) \{\s*emit\('playback-rate-change', lastNonDefaultPlaybackRate\.value\);\s*\}\s*\};/s
  );

  assert.match(bottomBar, /:playback-rate="playbackRate"/);
  assert.match(bottomBar, /@playback-rate-change="\$emit\('playback-rate-change', \$event\)"/);
  assert.match(app, /:playback-rate="playbackRate"/);
  assert.match(app, /@playback-rate-change="setPlaybackRate"/);
});
