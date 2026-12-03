/**
 * 搜索媒体筛选的 UI 源码契约（离线）。
 *
 * 这些断言只钉住接线与文案；真实布局、键盘与 Select 行为仍须在 Electron 实机回归。
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import zhCN from '../src/renderer/i18n/locales/zh-CN.ts';
import en from '../src/renderer/i18n/locales/en.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RENDERER = path.join(HERE, '..', 'src', 'renderer');
const read = (relativePath) => readFile(path.join(RENDERER, relativePath), 'utf8');

test('搜索输入面板：紧凑媒体下拉、三项文案与禁用态', async () => {
  const source = await read('components/SearchInputHistoryPanel.vue');

  assert.match(source, /import \{ ChevronDown, ChevronUp, Funnel, Search, X \} from '@lucide\/vue';/);
  assert.match(source, /import \{ Select, SelectContent, SelectItem, SelectTrigger \} from '\.\/ui\/select';/);
  assert.match(source, /data-testid="search-media-filter"/);
  assert.match(source, /:aria-label="t\('search\.mediaFilterAria', \{ label: mediaFilterLabel \}\)"/);
  assert.match(source, /<span>\{\{ mediaFilterLabel \}\}<\/span>/);
  assert.match(source, /t\('search\.mediaFilter\.all'\)/);
  assert.match(source, /t\('search\.mediaFilter\.video'\)/);
  assert.match(source, /t\('search\.mediaFilter\.audio'\)/);
  assert.match(source, /<SelectItem value="all">\{\{ t\('search\.mediaSelect\.all'\) \}\}<\/SelectItem>/);
  assert.match(source, /<SelectItem value="audio">\{\{ t\('search\.mediaSelect\.audio'\) \}\}<\/SelectItem>/);
  assert.match(source, /<SelectItem value="video">\{\{ t\('search\.mediaSelect\.video'\) \}\}<\/SelectItem>/);
  assert.equal(zhCN.search.mediaFilter.all, '全部媒体');
  assert.equal(zhCN.search.mediaFilter.video, '仅视频');
  assert.equal(zhCN.search.mediaFilter.audio, '仅音频');
  assert.equal(en.search.mediaFilter.all, 'All media');
  assert.match(source, /:disabled="props.isSearchLocked"/);
  assert.match(source, /@update:open="onMediaFilterOpenChange"/);
  assert.match(source, /ref="mediaFilterTriggerRef"/);
  assert.match(source, /trigger\.focus\(\{ preventScroll: true \}\)/);
  assert.match(source, /focusMediaFilterSelectedOption/);
  assert.match(source, /\[role="option"\]\[data-state="checked"\]/);
});

test('搜索结果面板：筛选专属零结果与「搜索全部媒体」', async () => {
  const source = await read('components/SearchResultsPanel.vue');

  assert.match(source, /v-if="mediaFilter !== 'all'"/);
  assert.match(source, /t\('search\.emptyFiltered'/);
  assert.match(source, /@click="setMediaFilter\('all'\)"/);
  assert.match(source, /t\('search\.emptyFilteredAllMedia'\)/);
  assert.equal(zhCN.search.emptyFilteredAllMedia, '搜索全部媒体');
  assert.equal(en.search.emptyFilteredAllMedia, 'Search all media');
  assert.match(source, /v-else-if="searchMode === 'vocabulary'"/);
});

test('SearchView 与绑定表透传筛选', async () => {
  const [view, bindings] = await Promise.all([read('views/SearchView.vue'), read('composables/useViewBindings.ts')]);

  assert.match(view, /:media-filter="mediaFilter"/);
  assert.match(view, /:set-media-filter="setMediaFilter"/);
  assert.match(view, /import type \{ SearchHitItem, SearchMediaFilter, SearchMode \}/);
  assert.match(bindings, /mediaFilter: search\.mediaFilter\.value/);
  assert.match(bindings, /setMediaFilter: search\.setMediaFilter/);
});

test('App.vue 接线：队列 pager 与来源 label 使用媒体筛选', async () => {
  const [source, orchestrator] = await Promise.all([read('App.vue'), read('composables/usePlaybackOrchestrator.ts')]);

  assert.match(source, /mediaFilter: pager\.mediaFilter/);
  assert.match(
    orchestrator,
    /searchQueueSource\(search\.queryMeta\.value\?\.word \?\? search\.searchQuery\.value, search\.mediaFilter\.value\)/
  );
});

test('底栏与全屏标题栏均不显示媒体类型徽标', async () => {
  const [bottom, title] = await Promise.all([
    read('components/navigation/BottomPlayerBar.vue'),
    read('components/NowPlayingTitleBar.vue')
  ]);

  assert.doesNotMatch(bottom, /MediaKindBadge/);
  assert.match(bottom, /mediaKind === 'video' \? Video : Music/);
  assert.match(bottom, /line-clamp-2 whitespace-normal \[overflow-wrap:anywhere\]/);
  assert.match(bottom, /:title="mediaKind === 'video' \? title : undefined"/);
  assert.doesNotMatch(title, /MediaKindBadge/);
  assert.match(title, /<AudioSourceBadge v-if="mediaKind !== 'video'" :audio-source="audioSource" \/>/);
});

test('媒体类型徽标：音频 #4060ef、视频 #a74eff、700 字重', async () => {
  const source = await read('components/MediaKindBadge.vue');

  assert.match(source, /mediaKind === 'video' \? '#a74eff' : '#4060ef'/);
  assert.match(source, /return \{ color, borderColor: color \};/);
  assert.match(source, /font-bold/);
});
