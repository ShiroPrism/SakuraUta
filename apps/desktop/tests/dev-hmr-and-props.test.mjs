import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const renderer = path.join(here, '..', 'src', 'renderer');
const mainSource = fs.readFileSync(path.join(renderer, 'main.ts'), 'utf8');
const appSource = fs.readFileSync(path.join(renderer, 'App.vue'), 'utf8');

test('renderer 入口：挂载前清理旧 app，并在 HMR dispose 时卸载当前 app', () => {
  assert.match(mainSource, /__vue_app__/, '必须读取挂载容器上的旧 app');
  assert.match(mainSource, /existingApp\.unmount\(\)/, '必须卸载旧 app');
  assert.match(mainSource, /import\.meta\.hot/, '必须只在 HMR 下注册清理');
  assert.match(mainSource, /import\.meta\.hot\.dispose/, '必须注册 HMR dispose');
  assert.match(mainSource, /app\.unmount\(\)/, 'dispose 必须卸载当前 app');
});

test('tokenizationPinnedLineTime 以顶层 ref 传给 NowPlayingOverlay', () => {
  assert.match(
    appSource,
    /const tokenizationPinnedLineTime = tokenizationSync\.metadataPinnedTokenLineTime;/,
    '嵌套 ref 必须先提到顶层'
  );
  assert.match(appSource, /:tokenization-pinned-line-time="tokenizationPinnedLineTime"/, '模板必须绑定顶层 ref');
  assert.doesNotMatch(
    appSource,
    /:tokenization-pinned-line-time="tokenizationSync\.metadataPinnedTokenLineTime"/,
    '不得直接绑定嵌套 ref'
  );
});

test('App.vue 根组件 HMR 走受控整页刷新，避免根实例状态分叉', () => {
  assert.match(appSource, /import\.meta\.hot\.accept\(/, '根组件必须注册 HMR accept');
  assert.match(appSource, /window\.location\.reload\(\)/, '根组件更新必须整页刷新');
});
