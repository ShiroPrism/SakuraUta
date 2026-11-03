/**
 * 语音合成设置页展示口径的回归断言（角色视角改版）。
 *
 * 判定本体在 `src/renderer/utils/ttsModelDisplay.ts`：纯函数，不读磁盘/不连网络。
 * 覆盖：缺失筛选、已装计数（installed + 清单外）、角色标签回退、摘要四态、空态。
 *
 * 运行：`pnpm check:renderer`。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  diagnosticsCharacterLabel,
  installedModelCount,
  missingModelHint,
  missingModelLabel,
  missingModels,
  modelStateBadgeClass,
  modelStateLabel,
  modelsEmptyStateText,
  roleSummaryText
} from '../src/renderer/utils/ttsModelDisplay.ts';

const model = (patch) => ({
  sizeBytes: 1000,
  sha256: null,
  installedSha256: null,
  characters: [],
  ...patch
});

const installed = model({ name: '0.vvm', state: 'installed', characters: ['四国めたん', 'ずんだもん'] });
const unknownLocal = model({ name: '22.vvm', state: 'unknown_local', characters: ['あんこもん'] });
const missing = model({ name: '25.vvm', state: 'missing', characters: ['新キャラ'] });
const missingUnmapped = model({ name: 'third-party.vvm', state: 'missing' });

test('missingModels：只挑 missing（清单外不算缺失）', () => {
  const result = missingModels([installed, unknownLocal, missing, missingUnmapped]);
  assert.deepEqual(
    result.map((item) => item.name),
    ['25.vvm', 'third-party.vvm']
  );
});

test('installedModelCount：installed + 清单外都算已装', () => {
  assert.equal(installedModelCount([installed, unknownLocal, missing, missingUnmapped]), 2);
  assert.equal(installedModelCount([]), 0);
});

test('缺失标签：角色名优先，表外回退「官方模型包」且给次级提示', () => {
  assert.equal(missingModelLabel(missing), '新キャラ');
  assert.equal(missingModelLabel(missingUnmapped), '官方模型包');
  assert.equal(missingModelHint(missing), null);
  assert.equal(missingModelHint(missingUnmapped), '安装并重启后角色出现在上方');
});

test('缺省 characters（旧 main / 局部响应）：按空数组兜底，不抛错', () => {
  const legacy = { name: 'legacy.vvm', state: 'missing' };
  assert.equal(missingModelLabel(legacy), '官方模型包');
  assert.equal(diagnosticsCharacterLabel(legacy), '未知角色');
  assert.equal(missingModelHint(legacy), '安装并重启后角色出现在上方');
});

test('诊断标签：表外回退「未知角色」，不伪装成文件名', () => {
  assert.equal(diagnosticsCharacterLabel(installed), '四国めたん / ずんだもん');
  assert.equal(diagnosticsCharacterLabel(missingUnmapped), '未知角色');
});

test('状态标签与徽标：三态映射', () => {
  assert.equal(modelStateLabel('installed'), '已安装');
  assert.equal(modelStateLabel('missing'), '缺失');
  assert.equal(modelStateLabel('unknown_local'), '清单外');
  assert.match(modelStateBadgeClass('installed'), /brand-subtle/);
  assert.match(modelStateBadgeClass('unknown_local'), /surface-3/);
});

test('摘要：未安装 / 检测中 / 离线 / 在线四态', () => {
  assert.equal(
    roleSummaryText({ modelCount: 0, voiceCount: null, engineState: 'not_installed' }),
    '未检测到引擎，无法管理模型。'
  );
  assert.equal(
    roleSummaryText({ modelCount: 0, voiceCount: null, engineState: null }),
    '已安装 0 个模型 · 角色数检测中…'
  );
  assert.equal(
    roleSummaryText({ modelCount: 26, voiceCount: null, engineState: 'offline' }),
    '已安装 26 个模型 · 角色数 —（引擎未运行）'
  );
  assert.equal(
    roleSummaryText({ modelCount: 26, voiceCount: 43, engineState: 'online' }),
    '已安装 26 个模型 · 43 个角色可用'
  );
});

test('空态文案：有/无清单 tag', () => {
  assert.equal(modelsEmptyStateText('0.16.0'), '官方清单内的模型已全部安装（0.16.0）。');
  assert.equal(modelsEmptyStateText(null), '官方清单内的模型已全部安装。');
});
