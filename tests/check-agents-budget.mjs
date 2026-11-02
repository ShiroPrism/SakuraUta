#!/usr/bin/env node
/**
 * AGENTS.md 体积预算门禁（ADR-0053）
 *
 * 常驻上下文只放硬约束与路由；模块级验证清单在 `.agents/skills/project-verify/`。
 * 预算超限时把明细移到 skill / spec，不要删硬约束。
 *
 * 估算口径：CJK（含全角标点）×1.0 + ASCII 单词 ×1.3（与研究阶段一致，便于前后对比）。
 *
 * 运行：
 *   pnpm check:agents-budget          # 超预算退出 1
 *   node tests/check-agents-budget.mjs --report   # 只报告，不判失败
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');

export const BUDGETS = [
  { file: 'AGENTS.md', budget: 1500 },
  { file: 'apps/desktop/AGENTS.md', budget: 3000 },
  { file: 'packages/AGENTS.md', budget: 1000 }
];

const CJK_RE = /[\u3000-\u303f\u4e00-\u9fff\uff00-\uffef]/g;
const WORD_RE = /[A-Za-z0-9_][A-Za-z0-9_./:@-]*/g;

export function estimateTokens(text) {
  const cjk = (text.match(CJK_RE) ?? []).length;
  const words = (text.match(WORD_RE) ?? []).length;
  return { cjk, words, tokens: Math.round(cjk + words * 1.3) };
}

/** 按 H1–H3 切分，返回 { title, startLine, endLine, lines, tokens }。 */
export function splitSections(text) {
  const lines = text.split(/\r?\n/);
  const sections = [];
  let current = { title: '(intro)', startLine: 1, lines: [] };

  lines.forEach((line, index) => {
    const match = /^(#{1,3})\s+(.*)$/.exec(line);
    if (match) {
      current.endLine = index;
      sections.push(current);
      current = { title: match[2].trim(), startLine: index + 1, lines: [line] };
      return;
    }
    current.lines.push(line);
  });
  current.endLine = lines.length;
  sections.push(current);

  return sections
    .filter((section) => section.lines.some((line) => line.trim().length > 0))
    .map((section) => ({
      title: section.title,
      startLine: section.startLine,
      endLine: section.endLine,
      lines: section.endLine - section.startLine + 1,
      ...estimateTokens(section.lines.join('\n'))
    }));
}

async function readAgents(relativePath) {
  const absolute = path.join(ROOT, relativePath);
  const text = await readFile(absolute, 'utf8');
  return { text, ...estimateTokens(text) };
}

async function main() {
  const reportOnly = process.argv.includes('--report');
  let failing = 0;

  for (const { file, budget } of BUDGETS) {
    const measured = await readAgents(file);
    const status = measured.tokens <= budget ? 'OK' : 'OVER';
    if (status === 'OVER') {
      failing += 1;
    }
    console.log(
      `\n${status} ${file}  ${measured.tokens} / ${budget} token（CJK ${measured.cjk}，words ${measured.words}）`
    );
    for (const section of splitSections(measured.text)) {
      console.log(
        `  L${section.startLine}-${section.endLine}  ${section.tokens.toString().padStart(5)}  ${section.title}`
      );
    }
  }

  if (failing > 0) {
    if (reportOnly) {
      console.log(`\n[report] ${failing} 份 AGENTS.md 超预算（--report 模式不判失败）`);
      return;
    }
    console.error(
      `\n[agents-budget] ${failing} 份 AGENTS.md 超预算。把明细移到 .agents/skills/project-verify/ 或 .trellis/spec/；不要删硬约束。`
    );
    process.exitCode = 1;
    return;
  }

  console.log('\n[agents-budget] 全部在预算内。');
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  await main();
}
