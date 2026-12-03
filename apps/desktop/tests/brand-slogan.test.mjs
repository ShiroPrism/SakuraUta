import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  pickNextBrandSlogan,
  pickRandomBrandSlogan,
  STARTUP_BRAND_SLOGAN,
  WALKURE_SLOGANS
} from '../src/renderer/utils/brandSlogan.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const renderer = path.join(here, '..', 'src', 'renderer');

test('WALKURE_SLOGANS 包含全部五位女武神成员、日语原句与官方主题色', () => {
  assert.equal(WALKURE_SLOGANS.length, 5);
  assert.deepEqual(
    WALKURE_SLOGANS.map((entry) => [entry.character, entry.slogan, entry.color]),
    [
      ['美雲・ギンヌメール', '歌は神秘。', '#9B51E0'],
      ['フレイア・ヴィオン', '歌は元気！', '#FF3366'],
      ['カナメ・バッカニア', '歌は命。', '#F5A623'],
      ['マキナ・中島', '歌は希望。', '#FF6584'],
      ['レイナ・プラウラー', '歌は愛。', '#2ED573']
    ]
  );
});

test('pickRandomBrandSlogan 能均匀并边界安全地选取语录', () => {
  assert.equal(pickRandomBrandSlogan(() => 0).slogan, '歌は神秘。');
  assert.equal(pickRandomBrandSlogan(() => 0.25).slogan, '歌は元気！');
  assert.equal(pickRandomBrandSlogan(() => 0.5).slogan, '歌は命。');
  assert.equal(pickRandomBrandSlogan(() => 0.75).slogan, '歌は希望。');
  assert.equal(pickRandomBrandSlogan(() => 0.9999).slogan, '歌は愛。');
  assert.equal(pickRandomBrandSlogan(() => 1.5).slogan, '歌は愛。');
  assert.equal(pickRandomBrandSlogan(() => -0.1).slogan, '歌は神秘。');
  assert.ok(WALKURE_SLOGANS.some((entry) => entry.slogan === STARTUP_BRAND_SLOGAN.slogan));
});

test('pickNextBrandSlogan 每次都不重复当前语录并在边界下安全收敛', () => {
  const randomSamples = [-0.1, 0, 0.25, 0.5, 0.75, 0.9999, 1.5];
  for (const current of WALKURE_SLOGANS) {
    for (const r of randomSamples) {
      const next = pickNextBrandSlogan(current, () => r);
      assert.notEqual(next.slogan, current.slogan);
      assert.ok(WALKURE_SLOGANS.some((entry) => entry.slogan === next.slogan));
    }
  }
});

test('App.vue 在收起侧边栏时轮换 Slogan 并传入 SidebarNav', () => {
  const appVue = fs.readFileSync(path.join(renderer, 'App.vue'), 'utf8');
  const sidebarNav = fs.readFileSync(path.join(renderer, 'components', 'navigation', 'SidebarNav.vue'), 'utf8');

  assert.match(appVue, /pickNextBrandSlogan\(brandSlogan\.value\)/);
  assert.match(appVue, /watch\(sidebarCollapsed,/);
  assert.match(appVue, /:brand-slogan="brandSlogan"/);

  assert.match(sidebarNav, /currentBrandSlogan\.color/);
  assert.match(sidebarNav, /currentBrandSlogan\.slogan/);
  assert.doesNotMatch(sidebarNav, /brand-wordmark-glow/);
});
