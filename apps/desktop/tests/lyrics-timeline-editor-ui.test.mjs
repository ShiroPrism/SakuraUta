/**
 * 歌词时间轴编辑工具栏的结构回归。
 *
 * 锁定用户可见契约（跨 `LyricsMetadataPanel.vue` / `LyricsTimelineEditBar.vue` /
 * `useLyricsTimelineDraft.ts` 归属文件）：
 * - 整体偏移输入是 spinbutton，快捷按钮与输入框共用同一个累计值；
 * - 不再出现独立「应用」动作；
 * - 编辑态默认与只读态同样紧凑；只有正在编辑的行展开成上下箭头输入框；
 * - 选中时间轴后输入框立即聚焦，失焦自动关闭；
 * - 已修改的时间戳只改字体颜色，并保留 aria 线索。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zhCN from '../src/renderer/i18n/locales/zh-CN.ts';
import en from '../src/renderer/i18n/locales/en.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const readUtf8 = (...segments) => fs.readFileSync(path.join(here, '..', ...segments), 'utf8').replace(/\r\n/g, '\n');

const panelSource = readUtf8('src', 'renderer', 'components', 'LyricsMetadataPanel.vue');
const barSource = readUtf8('src', 'renderer', 'components', 'lyrics', 'LyricsTimelineEditBar.vue');
const draftSource = readUtf8('src', 'renderer', 'composables', 'useLyricsTimelineDraft.ts');

test('整体偏移输入是累计值步进器，快捷按钮不再绕过输入框', () => {
  assert.match(
    barSource,
    /v-model="globalOffsetInput"[\s\S]*?role="spinbutton"[\s\S]*?@keydown\.up\.prevent="stepGlobalOffset\(100\)"[\s\S]*?@keydown\.down\.prevent="stepGlobalOffset\(-100\)"/
  );
  assert.match(barSource, /@click="stepGlobalOffset\(delta\)"/);
  assert.match(
    draftSource,
    /pendingGlobalDeltaMs\.value = nextGlobalMs;\n\s*globalOffsetInput\.value = formatOffsetSeconds\(nextGlobalMs\);/
  );
  for (const source of [panelSource, barSource, draftSource]) {
    assert.doesNotMatch(source, /applyGlobalOffsetInput|applyGlobalOffset\(/);
    assert.doesNotMatch(source, />\s*应用\s*</);
  }
});

test('行时间步进器支持键盘与上下箭头 ±0.1 秒', () => {
  assert.match(panelSource, /@keydown\.up\.prevent\.stop="stepLineTime\(entry, 100\)"/);
  assert.match(panelSource, /@keydown\.down\.prevent\.stop="stepLineTime\(entry, -100\)"/);
  assert.match(panelSource, /@click\.stop="stepLineTime\(entry, -100\)"/);
  assert.match(panelSource, /@click\.stop="stepLineTime\(entry, 100\)"/);
  assert.match(panelSource, /<ChevronUp class="h-3 w-3"/);
  assert.match(panelSource, /<ChevronDown class="h-3 w-3"/);
  assert.match(
    draftSource,
    /lineTimeInput\.value = formatTimelineMs\(Math\.min\(MAX_TIMELINE_MS, Math\.max\(0, current \+ deltaMs\)\)\)/
  );
});

test('编辑态默认紧凑，只有正在编辑的行展开并推动歌词', () => {
  assert.match(
    panelSource,
    /class="flex-shrink-0"\n\s*:class="isEditingEntry\(entry\) \? 'w-\[104px\]' : 'w-\[72px\]'"/
  );
  assert.doesNotMatch(panelSource, /isTimelineEditMode \? 'w-\[104px\]'/);
  assert.match(panelSource, /v-model="lineTimeInput"[\s\S]*?font-mono text-xs/);
  assert.match(panelSource, /class="inline-flex h-8 w-full[^"]*font-mono text-xs/);
});

test('草稿状态文案位于还原 / 保存按钮下方', () => {
  const saveAt = barSource.indexOf("isSavingTimeline ? t('lyrics.timeline.saving') : t('lyrics.timeline.saveChanges')");
  const statusAt = barSource.indexOf('timelineDraftSummary');
  assert.ok(saveAt > 0, '保存按钮应存在');
  assert.ok(statusAt > saveAt, '草稿摘要必须排在操作按钮之后');
  assert.match(barSource, /max-w-\[240px\] text-right text-\[11px\] leading-4/);
  assert.equal(zhCN.lyrics.timeline.saving, '保存中…');
  assert.equal(zhCN.lyrics.timeline.saveChanges, '保存更改');
  assert.ok(en.lyrics.timeline.saving && en.lyrics.timeline.saveChanges);
});

test('选中时间轴后输入框自动聚焦，失焦后关闭', () => {
  assert.match(panelSource, /:ref="focusLineTimeInput"/);
  assert.match(
    draftSource,
    /function focusLineTimeInput\(element: Element \| ComponentPublicInstance \| null\): void \{\n\s*if \(element instanceof HTMLInputElement\) \{\n\s*void nextTick\(\(\) => element\.focus\(\)\);\n\s*\}\n\s*\}/
  );
  assert.match(panelSource, /@blur="commitLineTimeOnBlur\(entry\)"/);
  assert.match(
    draftSource,
    /function commitLineTimeOnBlur\(entry: LyricsMetadataEntry\): void \{\n\s*if \(!commitLineTimeEdit\(entry\)\) \{\n\s*cancelLineTimeEdit\(\);\n\s*\}\n\s*\}/
  );
});

test('已修改时间轴只改字体颜色并保留 aria 线索', () => {
  assert.match(panelSource, /:data-timeline-dirty="isEntryTimeDirty\(entry\) \? 'true' : undefined"/);
  assert.match(
    panelSource,
    /isEntryTimeDirty\(entry\) \? 'text-\[var\(--ok-brand-text\)\]' : 'text-\[var\(--ok-text-muted\)\]'/
  );
  assert.match(
    panelSource,
    /class="inline-flex h-8 w-\[104px\] items-stretch overflow-hidden rounded-md border border-\[var\(--ok-control-border\)\] bg-\[var\(--ok-control-bg\)\]/
  );
  assert.doesNotMatch(
    panelSource,
    /border-\[var\(--ok-brand-muted\)\] bg-\[var\(--ok-brand-subtle\)\] text-\[var\(--ok-brand-text\)\]/
  );
  assert.match(
    panelSource,
    /t\('lyrics\.metadata\.editLineTimeAria', \{\s*prefix: isEntryTimeDirty\(entry\) \? t\('lyrics\.metadata\.modifiedPrefix'\) : ''/
  );
  assert.match(
    panelSource,
    /t\('lyrics\.metadata\.lineTimeInputAria', \{\s*prefix: isEntryTimeDirty\(entry\) \? t\('lyrics\.metadata\.modifiedPrefix'\) : ''\s*\}/
  );
  assert.equal(zhCN.lyrics.metadata.modifiedPrefix, '已修改，');
  assert.ok(en.lyrics.metadata.modifiedPrefix);
  assert.doesNotMatch(panelSource, /hasLineTimeOverride/);
  assert.doesNotMatch(draftSource, /hasLineTimeOverride/);
});
