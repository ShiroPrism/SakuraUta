/**
 * VVM 角色映射（README 生成物）单测。
 *
 * 只验证「生成物结构 + 表外回退 + 去重顺序」；角色名本身是官方资源的
 * best-effort 标签，不参与模型三态判定，也不承诺跨资源版本稳定。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { VVM_CHARACTER_MAP, VVM_CHARACTER_MAP_SOURCE, vvmCharactersForFile, vvmStylesForFile } from '../src/index.js';

test('vvm-character-map：生成物带来源元数据，锚点文件非空', () => {
  assert.equal(typeof VVM_CHARACTER_MAP_SOURCE.readmeUrl, 'string');
  assert.ok(VVM_CHARACTER_MAP_SOURCE.readmeUrl.includes('voicevox_vvm'));
  assert.equal(typeof VVM_CHARACTER_MAP_SOURCE.fetchedAt, 'string');
  assert.ok(VVM_CHARACTER_MAP_SOURCE.fetchedAt.length > 0);

  assert.ok(VVM_CHARACTER_MAP['0.vvm']?.length, '0.vvm 必须有映射');
  assert.ok(VVM_CHARACTER_MAP['s0.vvm']?.length, 's0.vvm（歌唱）必须有映射');
  assert.ok(VVM_CHARACTER_MAP['n0.vvm']?.length, 'n0.vvm（Nemo）必须有映射');
});

test('vvmCharactersForFile：多角色文件按首次出现顺序去重', () => {
  const characters = vvmCharactersForFile('0.vvm');
  assert.deepEqual(characters, ['四国めたん', 'ずんだもん', '春日部つむぎ', '雨晴はう']);
  assert.equal(new Set(characters).size, characters.length, '角色名必须去重');
});

test('vvmCharactersForFile：歌唱 / Nemo / 共享角色文件', () => {
  assert.equal(vvmCharactersForFile('s0.vvm').length, 30, 's0.vvm 覆盖 30 个歌唱角色');
  assert.ok(vvmCharactersForFile('n0.vvm').includes('女声1'));
  assert.deepEqual(vvmCharactersForFile('22.vvm'), ['あんこもん']);
  assert.deepEqual(vvmCharactersForFile('23.vvm'), ['あんこもん']);
});

test('vvmCharactersForFile：表外文件返回空（不读本地、不猜角色）', () => {
  assert.deepEqual(vvmCharactersForFile('third-party.vvm'), []);
  assert.deepEqual(vvmStylesForFile('third-party.vvm'), []);
});
