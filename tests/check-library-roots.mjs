/**
 * 回归检查：曲库目录归属判定（`libraryRoots.ts`，design.md §4 的六条规则）。
 *
 * 用法：
 *   pnpm check:library-roots
 *   node node_modules/tsx/dist/cli.mjs --test "tests/check-library-roots.mjs"
 *
 * 环境无关：全部输入都是**纯字符串**，不碰真实磁盘、不需要运行中的应用，也不依赖
 * 某个盘符存在。`normalizeRoot` 里的 `path.resolve` 会给相对输入补上 cwd —— 但两侧
 * 补的是同一个前缀，命中判定不受影响（这也正是本文件能在任何平台跑的原因）。
 *
 * 为什么这些断言值得单独存在：这六条规则里只有"根下直存"和"无归属"在界面上肉眼可见，
 * 其余四条（大小写、目录边界、最长前缀、重复根）错了都**不会报错**，只会安静地把歌
 * 挂到错的节点或让同一首歌被计入两次。文件夹视图是**只读派生**的，没有数据库约束兜底，
 * 所以把规则钉进断言，是让它们不必靠人肉回归来守。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { dedupeRoots, normalizeRoot, resolveLibraryRoot } from '../apps/desktop/src/main/services/libraryRoots.ts';

const MUSIC = 'F:\\Music';
const JP = 'F:\\Music\\jp';

test('根下直存 → relativeDir 为空串，rootPath 是配置里的原始拼写', () => {
  const match = resolveLibraryRoot('F:\\Music\\A - B.flac', [MUSIC]);
  assert.deepEqual(match, { rootPath: MUSIC, relativeDir: '' });
});

test('子目录 → relativeDir 用正斜杠，与盘上分隔符无关', () => {
  assert.equal(resolveLibraryRoot('F:\\Music\\jp\\AAA\\a.flac', [MUSIC])?.relativeDir, 'jp/AAA');
  // 混用分隔符（配置手写、DB 里少量历史值）不得改变归属结果
  assert.equal(resolveLibraryRoot('F:/Music/jp\\AAA/a.flac', [MUSIC])?.relativeDir, 'jp/AAA');
});

test('大小写不敏感（Windows；POSIX 下大小写区分是预期行为）', () => {
  const match = resolveLibraryRoot('f:\\music\\jp\\a.flac', [MUSIC]);
  if (process.platform === 'win32') {
    assert.equal(match?.rootPath, MUSIC, '命中后仍返回配置里的原始拼写');
    assert.equal(match?.relativeDir, 'jp');
  } else {
    assert.equal(match, null, 'POSIX 文件系统区分大小写，不做折叠');
  }
});

test('目录边界：F:\\Music 不得吞掉 F:\\Music2', () => {
  assert.equal(resolveLibraryRoot('F:\\Music2\\a.flac', [MUSIC]), null);
  assert.equal(resolveLibraryRoot('F:\\Music-extra\\a.flac', [MUSIC]), null);
  // 仅大小写/后缀不同也不得命中
  assert.equal(resolveLibraryRoot('F:\\Music2\\jp\\a.flac', [MUSIC]), null);
});

test('嵌套根取最长前缀（同一首歌只计入一个节点）', () => {
  const match = resolveLibraryRoot('F:\\Music\\jp\\AAA\\a.flac', [MUSIC, JP]);
  assert.equal(match?.rootPath, JP);
  assert.equal(match?.relativeDir, 'AAA');
  // 与根顺序无关：后声明的更长根同样胜出
  const reversed = resolveLibraryRoot('F:\\Music\\jp\\AAA\\a.flac', [JP, MUSIC]);
  assert.equal(reversed?.rootPath, JP);
  assert.equal(reversed?.relativeDir, 'AAA');
  // 落在外层根自己那一层的歌仍归外层根
  assert.equal(resolveLibraryRoot('F:\\Music\\a.flac', [MUSIC, JP])?.rootPath, MUSIC);
});

test('尾分隔符不影响命中（normalizeRoot 去掉尾部 / 与 \\）', () => {
  assert.equal(normalizeRoot(MUSIC), normalizeRoot(`${MUSIC}\\`));
  assert.equal(normalizeRoot(MUSIC), normalizeRoot(`${MUSIC}/`));
  assert.equal(resolveLibraryRoot('F:\\Music\\jp\\a.flac', [`${JP}\\`])?.rootPath, `${JP}\\`);
});

test('重复根去重：保留首次拼写，roots 里只出现一次', () => {
  assert.deepEqual(dedupeRoots([MUSIC, `${MUSIC}\\`, 'F:/Music', JP, JP]), [MUSIC, JP]);
  assert.deepEqual(dedupeRoots([]), []);
  // 空白项 / 非字符串不得混进结果（配置损坏时的兜底）
  assert.deepEqual(dedupeRoots(['', '   ', null, undefined, MUSIC]), [MUSIC]);
});

test('无归属返回 null（改配置后尚未重建的过渡态）', () => {
  assert.equal(resolveLibraryRoot('E:\\Other\\a.flac', [MUSIC]), null);
  // ⚠️ 父目录不算命中：`F:\MusicX` 与 `F:\Music` 无关，`F:\` 更不是
  assert.equal(resolveLibraryRoot('F:\\a.flac', [MUSIC]), null);
  assert.equal(resolveLibraryRoot('', [MUSIC]), null);
  assert.equal(resolveLibraryRoot('F:\\Music\\a.flac', []), null);
});

test('去重后的根与逐条归属同源：同一份 roots 得到稳定的节点身份', () => {
  const roots = dedupeRoots([MUSIC, `${MUSIC}\\`]);
  const a = resolveLibraryRoot('F:\\Music\\jp\\a.flac', roots);
  const b = resolveLibraryRoot('F:\\Music\\jp\\b.flac', roots);
  assert.equal(a?.rootPath, b?.rootPath);
  assert.equal(a?.relativeDir, b?.relativeDir);
});
