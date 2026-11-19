/**
 * 歌词时间轴编辑工具栏的结构回归。
 *
 * renderer 的 .vue 文件不会进入 tsc，交互绑定一旦被模板重构静默删掉，
 * typecheck / build 都抓不到。这里锁定用户可见契约：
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

const here = path.dirname(fileURLToPath(import.meta.url));
const source = fs
  .readFileSync(path.join(here, '..', 'src', 'renderer', 'components', 'LyricsMetadataPanel.vue'), 'utf8')
  .replace(/\r\n/g, '\n');

test('整体偏移输入是累计值步进器，快捷按钮不再绕过输入框', () => {
  assert.match(
    source,
    /v-model="globalOffsetInput"[\s\S]*?role="spinbutton"[\s\S]*?@keydown\.up\.prevent="stepGlobalOffset\(100\)"[\s\S]*?@keydown\.down\.prevent="stepGlobalOffset\(-100\)"/
  );
  assert.match(source, /@click="stepGlobalOffset\(delta\)"/);
  assert.match(
    source,
    /pendingGlobalDeltaMs\.value = nextGlobalMs;\n\s*globalOffsetInput\.value = formatOffsetSeconds\(nextGlobalMs\);/
  );
  assert.doesNotMatch(source, /applyGlobalOffsetInput|applyGlobalOffset\(/);
  assert.doesNotMatch(source, />\s*应用\s*</);
});

test('行时间步进器支持键盘与上下箭头 ±0.1 秒', () => {
  assert.match(source, /@keydown\.up\.prevent\.stop="stepLineTime\(entry, 100\)"/);
  assert.match(source, /@keydown\.down\.prevent\.stop="stepLineTime\(entry, -100\)"/);
  assert.match(source, /@click\.stop="stepLineTime\(entry, -100\)"/);
  assert.match(source, /@click\.stop="stepLineTime\(entry, 100\)"/);
  assert.match(source, /<ChevronUp class="h-3 w-3"/);
  assert.match(source, /<ChevronDown class="h-3 w-3"/);
  assert.match(
    source,
    /lineTimeInput\.value = formatTimelineMs\(Math\.min\(MAX_TIMELINE_MS, Math\.max\(0, current \+ deltaMs\)\)\)/
  );
});

test('编辑态默认紧凑，只有正在编辑的行展开并推动歌词', () => {
  assert.match(source, /class="flex-shrink-0"\n\s*:class="isEditingEntry\(entry\) \? 'w-\[104px\]' : 'w-\[72px\]'"/);
  assert.doesNotMatch(source, /isTimelineEditMode \? 'w-\[104px\]'/);
  assert.match(source, /v-model="lineTimeInput"[\s\S]*?font-mono text-xs/);
  assert.match(source, /class="inline-flex h-8 w-full[^"]*font-mono text-xs/);
});

test('草稿状态文案位于还原 / 保存按钮下方', () => {
  const saveAt = source.indexOf("{{ isSavingTimeline ? '保存中…' : '保存更改' }}");
  const statusAt = source.indexOf('timelineDraftSummary');
  assert.ok(saveAt > 0, '保存按钮应存在');
  assert.ok(statusAt > saveAt, '草稿摘要必须排在操作按钮之后');
  assert.match(source, /max-w-\[240px\] text-right text-\[11px\] leading-4/);
});

test('选中时间轴后输入框自动聚焦，失焦后关闭', () => {
  assert.match(source, /:ref="focusLineTimeInput"/);
  assert.match(
    source,
    /function focusLineTimeInput\(element: Element \| null\): void \{\n\s*if \(element instanceof HTMLInputElement\) \{\n\s*void nextTick\(\(\) => element\.focus\(\)\);\n\s*\}\n\}/
  );
  assert.match(source, /@blur="commitLineTimeOnBlur\(entry\)"/);
  assert.match(
    source,
    /function commitLineTimeOnBlur\(entry: LyricsMetadataEntry\): void \{\n\s*if \(!commitLineTimeEdit\(entry\)\) \{\n\s*cancelLineTimeEdit\(\);\n\s*\}\n\}/
  );
});

test('已修改时间轴只改字体颜色并保留 aria 线索', () => {
  assert.match(source, /:data-timeline-dirty="isEntryTimeDirty\(entry\) \? 'true' : undefined"/);
  assert.match(
    source,
    /isEntryTimeDirty\(entry\) \? 'text-\[var\(--ok-brand-text\)\]' : 'text-\[var\(--ok-text-muted\)\]'/
  );
  assert.match(
    source,
    /class="inline-flex h-8 w-\[104px\] items-stretch overflow-hidden rounded-md border border-\[var\(--ok-control-border\)\] bg-\[var\(--ok-control-bg\)\]/
  );
  assert.doesNotMatch(
    source,
    /border-\[var\(--ok-brand-muted\)\] bg-\[var\(--ok-brand-subtle\)\] text-\[var\(--ok-brand-text\)\]/
  );
  assert.match(source, /\$\{isEntryTimeDirty\(entry\) \? '已修改，' : ''\}编辑行时间/);
  assert.match(source, /\$\{isEntryTimeDirty\(entry\) \? '已修改，' : ''\}行时间（mm:ss\.xxx）/);
  assert.doesNotMatch(source, /hasLineTimeOverride/);
});
