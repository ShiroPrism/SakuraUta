/**
 * 媒体库单一保存动作 + 分词词典页底部索引重建入口（ADR-0068）。
 *
 * 只做组件源码契约断言：不渲染 SFC（项目测试不搭 Vue 宿主渲染器），
 * 钉住单一状态行、待重建横幅的上下文动作与旧入口的移除。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zhCN from '../src/renderer/i18n/locales/zh-CN.ts';
import en from '../src/renderer/i18n/locales/en.ts';

import { setUiLocale } from '../src/renderer/i18n/index.ts';
import { resolveLibrarySaveStatus } from '../src/renderer/utils/librarySaveStatus.ts';

setUiLocale('zh-CN');

const here = path.dirname(fileURLToPath(import.meta.url));
const renderer = path.join(here, '..', 'src', 'renderer');
const read = (...parts) => fs.readFileSync(path.join(renderer, ...parts), 'utf8');

const librarySection = read('components', 'settings', 'SettingsLibrarySection.vue');
const saveBar = read('components', 'LibrarySaveBar.vue');
const dictionarySection = read('components', 'settings', 'SettingsDictionarySection.vue');
const panel = read('components', 'TokenizerDictionaryPanel.vue');
const dictionaryComposable = read('composables', 'useTokenizerDictionaries.ts');
const settingsView = read('views', 'SettingsView.vue');
const saveStatus = read('utils', 'librarySaveStatus.ts');
const libraryIndexer = fs.readFileSync(path.join(here, '..', 'src', 'main', 'services', 'libraryIndexer.ts'), 'utf8');

test('媒体库只有一个「保存并索引」，没有第二个重建入口', () => {
  assert.equal((librarySection.match(/<LibrarySaveBar\b/g) ?? []).length, 1);
  assert.match(saveBar, /common\.librarySave\.buttonSave/);
  assert.match(saveBar, /common\.librarySave\.buttonIndexing/);
  assert.match(saveBar, /isButtonBusy/);
  assert.match(saveBar, /isAutoApplyPending/);
  assert.match(saveBar, /:disabled="isButtonBusy"/);
  assert.equal(zhCN.common.librarySave.buttonIndexing, '索引中…');
  assert.equal(en.common.librarySave.buttonIndexing, 'Indexing…');
  assert.doesNotMatch(librarySection, /保存并重建/);
  assert.doesNotMatch(librarySection, /重建整个曲库索引/);
  assert.doesNotMatch(saveBar, /保存并重建/);
  assert.match(saveBar, /common\.librarySave\.buttonRebuilding/);
  assert.match(saveStatus, /common\.librarySave\.indexingStatus/);
  assert.match(saveStatus, /common\.librarySave\.pendingStatus/);
  assert.match(saveBar, /resolveLibrarySaveStatus/);
  assert.match(librarySection, /:index-deferred-reason="indexDeferredReason"/);
  assert.equal(zhCN.common.librarySave.buttonSave, '保存并索引');
  assert.equal(en.common.librarySave.buttonSave, 'Save & Index');
});

test('保存条只渲染一条状态文案，索引错误单独成行', () => {
  assert.equal((saveBar.match(/\{\{ statusText \}\}/g) ?? []).length, 1);
  assert.equal((saveBar.match(/<p\b/g) ?? []).length, 3, '库索引标题 + 唯一状态行 + 错误行');
  assert.doesNotMatch(saveBar, /statusText !== notice/);
  assert.doesNotMatch(saveBar, /text-xs text-\[var\(--ok-text-secondary\)\]/);
  assert.match(saveBar, /v-if="lastIndexError"/);
});

test('索引重建收口为词典卡底部的低强调 footer 行', () => {
  assert.doesNotMatch(panel, /isMaintenanceOpen|aria-expanded|ChevronDown|tokenizer-index-maintenance/);
  assert.doesNotMatch(panel, /索引维护/);
  assert.match(panel, /border-t border-\[var\(--ok-divider\)\][^"]*pt-3/);
  assert.match(panel, /t\('dictionary\.tokenizer\.footerHint'\)/);
  assert.match(zhCN.dictionary.tokenizer.footerHint, /词典切换、索引规则升级或索引异常修复时，可重建整个曲库索引/);
  const footer = panel.slice(panel.indexOf('border-t border-[var(--ok-divider)]'));
  assert.match(footer, /variant="secondary"[\s\S]*?t\('dictionary\.tokenizer\.rebuildAllButton'\)/);
  assert.doesNotMatch(footer, /variant="ghost"/);
});

test('待重建横幅拥有唯一上下文动作，footer 不重复按钮', () => {
  assert.match(
    panel,
    /v-if="pendingSwitches\.length > 0"[\s\S]*?t\('dictionary\.tokenizer\.applyAndRebuild'\)[\s\S]*?<\/Button>/
  );
  assert.match(panel, /v-if="pendingSwitches\.length === 0"[\s\S]*?t\('dictionary\.tokenizer\.rebuildAllButton'\)/);
  assert.match(panel, /t\('dictionary\.tokenizer\.pendingFooterHint'\)/);
  assert.equal(
    (panel.match(/@click="isRebuildConfirmOpen = true"/g) ?? []).length,
    2,
    '横幅与 footer 各有一个条件动作，任一时刻只显示一个'
  );
  assert.match(panel, /t\('dictionary\.tokenizer\.confirmApplyAndRebuild'\)/);
  assert.match(panel, /t\('dictionary\.tokenizer\.confirmStartRebuild'\)/);
  assert.equal(zhCN.dictionary.tokenizer.pendingFooterHint, '请先完成上方待生效词典重建');
  assert.equal(zhCN.dictionary.tokenizer.applyAndRebuild, '应用词典并重建索引');
  assert.equal(zhCN.dictionary.tokenizer.rebuildAllButton, '重建整个曲库索引');
  assert.equal(en.dictionary.tokenizer.applyAndRebuild, 'Apply & Rebuild Index');
  assert.equal(en.dictionary.tokenizer.rebuildAllButton, 'Rebuild Full Library Index');
  assert.match(panel, /maintenanceBusy/);
});

test('旧「到音乐库 / 索引维护」提示已删除，词典切换指向待重建横幅内的动作', () => {
  assert.doesNotMatch(panel, /到「音乐库」执行一次重建/);
  assert.doesNotMatch(dictionaryComposable, /「音乐库」执行一次重建/);
  assert.doesNotMatch(dictionaryComposable, /「索引维护」/);
  assert.match(dictionaryComposable, /dictionary\.tokenizer\.selectNoticeRebuild/);
  assert.equal(zhCN.dictionary.tokenizer.selectNoticeRebuild, '已切换，重建索引后生效。');
  assert.doesNotMatch(panel, /下方「索引维护」/);
  assert.match(panel, /dictionary\.tokenizer\.pendingSwitchLine[\s\S]*?dictionary\.tokenizer\.applyAndRebuild/);
  assert.match(zhCN.dictionary.tokenizer.pendingSwitchLine, /重建后生效。/);
});

test('设置页把索引状态与重建动作透传到词典分区', () => {
  assert.match(settingsView, /:is-rebuilding="isRebuilding"/);
  assert.match(settingsView, /:is-indexing="isIndexing"/);
  assert.match(settingsView, /:is-enriching="isEnriching"/);
  assert.match(settingsView, /:index-deferred-reason="indexDeferredReason"/);
  assert.match(settingsView, /:on-rebuild-library-index="onRebuildLibraryIndex"/);
  assert.match(dictionarySection, /:is-rebuilding="isRebuilding"/);
  assert.match(dictionarySection, /:is-indexing="isIndexing"/);
  assert.match(dictionarySection, /:is-enriching="isEnriching"/);
  assert.match(dictionarySection, /:on-rebuild-library-index="onRebuildLibraryIndex"/);
});

test('保存条状态优先级：重建 > 保存 > 索引 > 词典延迟 notice > 等待自动索引 > notice > 摘要', () => {
  const base = {
    summary: '2 个音频目录',
    isRebuilding: false,
    isIndexing: false,
    indexPending: false,
    indexDeferredReason: '',
    isApplying: false,
    notice: '已保存，正在索引…'
  };
  assert.match(resolveLibrarySaveStatus({ ...base, isRebuilding: true }), /后台重建/);
  assert.match(resolveLibrarySaveStatus({ ...base, isApplying: true }), /正在保存目录/);
  assert.match(resolveLibrarySaveStatus({ ...base, isIndexing: true }), /正在索引/);
  assert.equal(resolveLibrarySaveStatus({ ...base, indexPending: true }), '已保存，等待当前任务结束后自动索引…');
  assert.equal(
    resolveLibrarySaveStatus({
      ...base,
      indexPending: true,
      indexDeferredReason: 'dictionary-rebuild-required',
      notice: '路径已保存；词典待重建，重建完成后会自动索引新目录。'
    }),
    '路径已保存；词典待重建，重建完成后会自动索引新目录。'
  );
  assert.equal(resolveLibrarySaveStatus(base), '已保存，正在索引…');
  assert.equal(resolveLibrarySaveStatus({ ...base, notice: '' }), '2 个音频目录');
});

test('索引中禁用词典选用与删除，避免绕过索引族的词典守卫', () => {
  assert.match(panel, /:disabled="maintenanceBusy"/);
  assert.match(panel, /item\.downloading \|\| rebuilding \|\| isRebuilding \|\| isIndexing/);
  assert.match(panel, /t\('dictionary\.tokenizer\.indexingBusy'\)/);
  assert.match(zhCN.dictionary.tokenizer.indexingBusy, /正在索引，完成后可操作词典/);
});

test('词典守卫先于索引置位，重建失败不消费目录保存留下的 pending', () => {
  assert.match(
    libraryIndexer,
    /if \(await hasPendingDictionaryRebuild\(\)\)[\s\S]*?autoIndexPending = true;[\s\S]*?indexDeferredReason = 'dictionary-rebuild-required';[\s\S]*?return;[\s\S]*?autoIndexInProgress = true;/
  );
  assert.match(
    libraryIndexer,
    /finally \{\s*rebuildInProgress = false;\s*if \(rebuildSucceeded\) \{[\s\S]*?if \(autoIndexPending\) \{[\s\S]*?scheduleAutoIndex\('rebuild-finished'\)/
  );
  assert.doesNotMatch(
    libraryIndexer,
    /finally \{\s*rebuildInProgress = false;\s*if \(autoIndexPending\)/,
    '重建失败 / 取消时不得消费 pending'
  );
});

test('增量索引结束后再启动后台富化链，首次启用内置词典即可按词搜索', () => {
  const trigger = libraryIndexer.slice(
    libraryIndexer.indexOf('async function triggerAutoIndexNow'),
    libraryIndexer.indexOf('/**', libraryIndexer.indexOf('async function triggerAutoIndexNow'))
  );
  const clearBusy = trigger.indexOf('autoIndexInProgress = false');
  const schedule = trigger.indexOf('scheduleBackgroundPhase(backgroundDirs)');
  assert.ok(clearBusy >= 0 && schedule > clearBusy);
  assert.doesNotMatch(
    trigger.slice(0, clearBusy),
    /scheduleBackgroundPhase\(\{/,
    '索引仍标记运行时启动后台链会被忙碌判断直接丢弃'
  );
});
