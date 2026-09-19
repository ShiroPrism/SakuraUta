/** 用 ESLint Node API 跑改动文件，避免 CLI 在本环境被沙箱拦截。用法：node outputs/run-lint-batch-a.mjs */
import { ESLint } from 'eslint';

const files = [
  'packages/core/src/index.ts',
  'packages/core/test/media-kind-contract.test.ts',
  'packages/indexer/src/scanner.ts',
  'packages/indexer/src/index.ts'
];

const eslint = new ESLint();
const results = await eslint.lintFiles(files);
let total = 0;
for (const r of results) {
  if (r.messages.length === 0) continue;
  console.log('FILE', r.filePath);
  for (const m of r.messages) {
    total += 1;
    console.log(`  ${m.line}:${m.column} ${m.severity === 2 ? 'error' : 'warn'} ${m.ruleId ?? ''} | ${m.message}`);
  }
}
console.log(total === 0 ? '✅ ESLint: 0 problems' : `❌ ESLint: ${total} problems`);
process.exit(total === 0 ? 0 : 1);
