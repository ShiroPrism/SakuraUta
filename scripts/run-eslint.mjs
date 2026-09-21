/**
 * 用 ESLint 的 **Node API** 跑指定文件。
 *
 * 为什么不直接用 `npx eslint <files>`：在本机沙箱里 CLI 会触发 wsl.exe 的程序黑名单拦截
 * （退出码 1、stdout 中文乱码），拿到的结果不可信。Node API 不受影响。
 *
 * 用法：
 *   node scripts/run-eslint.mjs                                  # 默认跑 git 已改动的文件
 *   node scripts/run-eslint.mjs packages/core/src/index.ts ...   # 指定文件
 */

import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { ESLint } from 'eslint';

function changedFiles() {
  const out = execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' });
  return out
    .split('\n')
    .filter((line) => !line.startsWith(' D') && !line.startsWith('D ')) // 已删除的路径交给 lint 会报 NoFilesFound
    .map((line) => line.slice(3).trim())
    .filter((file) => /\.(ts|vue|mjs|mts)$/.test(file) && existsSync(file));
}

const files = process.argv.slice(2).length > 0 ? process.argv.slice(2) : changedFiles();

if (files.length === 0) {
  console.log('没有待检查的文件');
  process.exit(0);
}

const eslint = new ESLint();
const results = await eslint.lintFiles(files);
let total = 0;
for (const result of results) {
  if (result.messages.length === 0) {
    continue;
  }
  console.log('FILE', result.filePath);
  for (const message of result.messages) {
    total += 1;
    const level = message.severity === 2 ? 'error' : 'warn';
    console.log(`  ${message.line}:${message.column} ${level} ${message.ruleId ?? ''} | ${message.message}`);
  }
}
console.log(total === 0 ? `✅ ESLint: 0 problems（${files.length} 个文件）` : `❌ ESLint: ${total} problems`);
process.exit(total === 0 ? 0 : 1);
