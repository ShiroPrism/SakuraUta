import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WORD_STATS_EN_INITIALS, WORD_STATS_JA_INITIALS, WORD_STATS_KO_INITIALS } from '@okashi/core';
import {
  buildEnInitialGrid,
  buildJaInitialGrid,
  buildKoInitialGrid
} from '../src/renderer/utils/wordStatsInitialGrid.ts';

test('日语首字弹窗从 core 常量派生，46 音一个不多一个不少', () => {
  const grid = buildJaInitialGrid();
  const values = grid.flat().filter((value) => value !== null);
  assert.deepEqual(values, [...WORD_STATS_JA_INITIALS]);
  assert.equal(new Set(values).size, 46);
  assert.equal(grid.length, 10);
  assert.ok(
    grid.every((row) => row.length === 5),
    '固定 5 列'
  );
});

test('英语首字弹窗从 core 常量派生，A-Z 无重复', () => {
  const grid = buildEnInitialGrid();
  const values = grid.flat().filter((value) => value !== null);
  assert.deepEqual(values, [...WORD_STATS_EN_INITIALS]);
  assert.equal(new Set(values).size, 26);
  assert.equal(grid.length, 5);
  assert.deepEqual(
    grid.map((row) => row.length),
    [6, 6, 6, 6, 2],
    '固定 6 列，末行只有 Y/Z'
  );
});

test('韩语首字弹窗从 core 常量派生，14 个基本辅音无重复', () => {
  const grid = buildKoInitialGrid();
  const values = grid.flat().filter((value) => value !== null);
  assert.deepEqual(values, [...WORD_STATS_KO_INITIALS]);
  assert.equal(new Set(values).size, 14);
  assert.deepEqual(
    grid.map((row) => row.length),
    [5, 5, 4]
  );
});
