#!/usr/bin/env node
/**
 * 架构边界门禁（ADR-0038 / Trellis C0）
 *
 * 八条断言（前四条各对应一次已确认的架构问题，见 `docs/architecture-audit-2026-09-29.md`；
 * 第五条来自收口批次 `09-30-search-recall-single`，见 ADR-0039；
 * 后两条来自外部歌单导入批次 `10-03-music-import`，见 ADR-0041；
 * 第八条来自 Agent 流程优化批次 `11-02-agent-workflow-optimization`，见 ADR-0053）：
 *
 * | 门禁 id | 断言 | 收敛批次 |
 * | --- | --- | --- |
 * | `no-child-process` | `apps/desktop/src/main` 内不得启动子进程 / 调 pnpm CLI | C1 `09-29-index-in-worker` |
 * | `single-db-entry` | 索引库连接只能从 `main/services/indexDb.ts` 打开 | C2 `09-29-single-db-entry` |
 * | `ipc-native-surface-only` | `window.okashi` 只承载原生面白名单（pick* / reveal* / window* / on*），业务一律走 HTTP | C3 `09-29-one-business-channel` / 收口批次启用（原名 `no-ipc-business-search`，0.38.0 改名：它早已不只管 search，而 id 会出现在 `arch-gate:allow-<id>` 豁免注释里，名不副实会误导。`change-log/0.37.0.md` 仍用旧名，该文件是冻结的历史记录、不改） |
 * | `handler-no-db` | `main/handlers` 不得直接访问数据库 | C4 `09-29-handler-sink-task-state` |
 * | `single-recall-orchestration` | 召回候选编排只在 `@okashi/nlp` 的 `buildSearchCandidates`（desktop main 与 `packages/cli/src` 都不得重写；启发式，见 ADR-0039） | 收口批次 `09-30-search-recall-single`（审计 A-03） |
 * | `import-provider-single-implementation` | `@meting/core` 只在 `packages/music-import/src/providers/meting.ts` 引用 | `10-03-music-import`（ADR-0041） |
 * | `renderer-no-external-music-domains` | renderer 不直连外部音乐平台域名（业务只经 `/api/import/*`） | `10-03-music-import`（ADR-0041） |
 * | `ui-stack-single` | 只允许一套 UI 组件库与图标库（shadcn-vue / reka-ui + @lucide/vue） | `11-02-agent-workflow-optimization`（ADR-0053） |
 *
 * ## 豁免机制（可见的债，不是静默放过）
 *
 * 在文件内任意一行写 `// arch-gate:allow-<门禁 id> <理由>` 即整文件豁免该门禁，
 * **理由不能为空**（空理由视为未豁免，仍然失败）。命中豁免时脚本打印
 * `WARN allow[<id>] <file> — <理由>`，批次完成后应逐条删除这些豁免并收网。
 *
 * ## 运行
 *
 * ```bash
 * pnpm check:architecture                 # 默认扫仓库根
 * node --test tests/check-architecture.mjs  # 含夹具自检（环境无关）
 * node --test tests/check-architecture.mjs -- --root <dir>   # 指定根（探针/演练用）
 * ```
 *
 * 夹具用例全部用 `os.tmpdir()` 下的自造目录，默认参数下即可通过，不依赖任何真实用户路径。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = path.resolve(HERE, '..');

const SCAN_EXTENSIONS = new Set(['.ts', '.mts', '.mjs', '.vue']);
const SKIP_DIRS = new Set(['node_modules', 'dist', 'out', '.deploy-app', '.git', 'release']);

/** 门禁定义：id / 人类可读标题 / 扫描范围（仓库相对路径）/ 命中模式 / 免检白名单。 */
export const GATES = [
  {
    id: 'no-child-process',
    title: 'main 不启动子进程（索引族经 worker_thread 执行）',
    scopes: ['apps/desktop/src/main'],
    patterns: [
      { regex: /child_process/, hint: '不得引入 node:child_process' },
      {
        regex: /\b(?:spawn|fork|execFile|execFileSync|execSync)\s*\(/,
        hint: '不得启动子进程（C1 起索引走 worker_thread）'
      },
      { regex: /pnpm\s+--filter/, hint: '不得以 pnpm 调用 @okashi/cli' }
    ],
    // Anki 音频切片需要调用系统 ffmpeg（替代 fluent-ffmpeg）；唯一显式外部工具白名单（ADR-0038 / ADR-0039）。
    allowlist: ['apps/desktop/src/main/services/ffmpegSlicer.ts']
  },
  {
    id: 'single-db-entry',
    title: '索引库连接只从 services/indexDb.ts 打开',
    scopes: ['apps/desktop/src/main'],
    patterns: [{ regex: /new\s+Database\s*\(/, hint: '经 services/indexDb.ts 取连接（C2）' }],
    allowlist: ['apps/desktop/src/main/services/indexDb.ts']
  },
  {
    id: 'ipc-native-surface-only',
    title: 'window.okashi 只承载原生面（白名单：pick* / reveal* / window* / on*）',
    scopes: ['apps/desktop/src/renderer'],
    patterns: [
      {
        regex: /window\.okashi\s*\??\.(?!(?:pick|reveal|window|on)[A-Z])\w+/,
        hint: 'window.okashi 白名单外不得出现业务成员；业务一律走 renderer apiClient（ADR-0038 决策 3）'
      }
    ],
    allowlist: []
  },
  {
    id: 'handler-no-db',
    title: 'handlers 不直接访问数据库',
    scopes: ['apps/desktop/src/main/handlers'],
    patterns: [
      { regex: /better-sqlite3/, hint: 'handler 只做 transport，数据库经 service/usecase（C4）' },
      {
        regex: /services\/indexDb(?:\.js|\.ts)?['"]/,
        hint: 'handler 不得直接导入 services/indexDb；数据库访问经 service/usecase（ADR-0038 决策 4）'
      },
      {
        regex: /\bopenIndex(?:Read|ReadOnce|Write)\b/,
        hint: 'handler 不得调用 openIndexRead / openIndexReadOnce / openIndexWrite（ADR-0038 决策 4）'
      },
      {
        regex: /\.prepare\s*\(/,
        hint: 'handler 不得直接拼装 SQL（.prepare()），数据库逻辑下沉至 service/usecase（ADR-0038 决策 4）'
      }
    ],
    allowlist: []
  },
  {
    id: 'single-recall-orchestration',
    title: '召回编排只有一份实现（nlp buildSearchCandidates，ADR-0039）',
    // 首次把 packages/cli/src 纳入门禁扫描（审计 A-03：CLI 曾是召回编排的第二实现）。
    scopes: ['apps/desktop/src/main', 'packages/cli/src'],
    patterns: [
      {
        // 启发式：防「在 desktop / CLI 里重新调变体原语拼一套编排」这一具体复发现象
        // （局限见 ADR-0039：不能证明语义唯一）。刻意**不含** analyzeForSearch ——
        // 它是共享原语入口，两边合法调用；重复的是分层编排。import 清单与
        // slice(0, SEARCH_CANDIDATE_BUDGET) 等合法消费形态不命中（后缀要求 = 或 (）。
        regex:
          /(expandKanaVariants|expandReadingCandidates|expandKanjiVariants|expandJapaneseVerbForms|SEARCH_CANDIDATE_BUDGET)\s*[=(]/,
        hint: '候选编排只在 @okashi/nlp 的 buildSearchCandidates；调用方只传 SEARCH_CANDIDATE_PRESETS、自行 slice 预算（golden：pnpm check:search-recall）'
      }
    ],
    allowlist: []
  },
  {
    id: 'import-provider-single-implementation',
    title: '@meting/core 只在 packages/music-import/src/providers/meting.ts 引用（ADR-0041）',
    scopes: ['packages', 'apps/desktop/src'],
    patterns: [
      {
        // 取**导入语句形态**：`declare module '@meting/core'`（src/meting.d.ts 的本地声明）不得误命中，
        // 故要求前面有 `from` 或 `require(` —— 裸 /@meting\/core/ 会把 d.ts 也扫进来。
        regex: /from\s*['"]@meting\/core|require\(\s*['"]@meting\/core/,
        hint: '@meting/core 唯一引用点是 packages/music-import/src/providers/meting.ts；其它模块经 @okashi/music-import 使用'
      }
    ],
    allowlist: ['packages/music-import/src/providers/meting.ts']
  },
  {
    id: 'renderer-no-external-music-domains',
    title: 'renderer 不直连外部音乐平台域名（业务只经 /api/import/*）',
    scopes: ['apps/desktop/src/renderer'],
    patterns: [
      {
        regex: /music\.163\.com|lrclib\.net|y\.qq\.com|kuwo\.cn|kugou\.com/,
        hint: '外部音乐平台域名只在 main / packages 侧访问；renderer 经 apiClient 打 /api/import/*（ADR-0041）'
      }
    ],
    allowlist: []
  }
];

const EXEMPTION_RE = /arch-gate:allow-([a-z-]+)\s*(.*)$/;

/** UI 库唯一性（ADR-0053）：只允许 shadcn-vue / reka-ui + @lucide/vue。 */
const BANNED_UI_LIBS = [
  'element-plus',
  'element-ui',
  'vuetify',
  'naive-ui',
  'ant-design-vue',
  'primevue',
  '@headlessui/vue',
  'radix-vue',
  'quasar',
  'bootstrap-vue',
  '@mantine/core',
  '@mantine/hooks',
  '@chakra-ui/vue',
  '@arco-design/web-vue',
  'tdesign-vue-next',
  '@vant/vue'
];
const BANNED_UI_PREFIXES = ['@radix-ui/'];

const BANNED_ICON_LIBS = [
  '@heroicons/vue',
  '@tabler/icons-vue',
  '@fortawesome/fontawesome-svg-core',
  '@fortawesome/free-solid-svg-icons',
  '@fortawesome/free-regular-svg-icons',
  '@fortawesome/free-brands-svg-icons',
  'lucide-vue-next',
  'lucide-vue',
  'vue-feather-icons',
  'feather-icons',
  '@iconify/vue',
  '@mdi/js',
  '@mdi/vue'
];

function isCommentLine(line) {
  const trimmed = line.trim();
  return trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*') || trimmed.startsWith('<!--');
}

async function walkFiles(dir, collected = []) {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) {
        continue;
      }
      await walkFiles(path.join(dir, entry.name), collected);
      continue;
    }
    if (!entry.isFile()) {
      continue;
    }
    if (SCAN_EXTENSIONS.has(path.extname(entry.name))) {
      collected.push(path.join(dir, entry.name));
    }
  }
  return collected;
}

/**
 * 扫描单个门禁。返回 `{ violations, exemptions }`。
 * - violations：未豁免的命中，`{ file, line, text, hint }`
 * - exemptions：命中但整文件已豁免，`{ file, reason, hits }`
 */
export async function scanGate(gate, root) {
  const violations = [];
  const exemptions = [];

  for (const scope of gate.scopes) {
    const scopeDir = path.join(root, scope);
    if (!existsSync(scopeDir)) {
      continue;
    }

    for (const filePath of await walkFiles(scopeDir)) {
      const relPath = path.relative(root, filePath).split(path.sep).join('/');
      if (gate.allowlist.includes(relPath)) {
        continue;
      }

      const lines = (await readFile(filePath, 'utf8')).split(/\r?\n/);

      let exemptionReason = null;
      for (const line of lines) {
        const match = EXEMPTION_RE.exec(line);
        if (!match || match[1] !== gate.id) {
          continue;
        }
        const reason = match[2].trim();
        if (reason.length === 0) {
          // 无理由的豁免不算豁免 —— 强制留下"为什么"。
          continue;
        }
        exemptionReason = reason;
        break;
      }

      const hits = [];
      lines.forEach((line, index) => {
        if (isCommentLine(line) || EXEMPTION_RE.test(line)) {
          return;
        }
        for (const pattern of gate.patterns) {
          if (pattern.regex.test(line)) {
            hits.push({ file: relPath, line: index + 1, text: line.trim(), hint: pattern.hint });
            break;
          }
        }
      });

      if (hits.length === 0) {
        continue;
      }
      if (exemptionReason) {
        exemptions.push({ file: relPath, reason: exemptionReason, hits: hits.length });
        continue;
      }
      violations.push(...hits);
    }
  }

  return { gate: gate.id, violations, exemptions };
}

async function readPackageManifest(dir) {
  const file = path.join(dir, 'package.json');
  if (!existsSync(file)) {
    return null;
  }
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch {
    return { __parseError: true };
  }
}

/** 依赖清单门禁：UI 库 / 图标库唯一性（ADR-0053）。 */
export async function scanUiStack(root) {
  const manifests = [];
  const rootManifest = await readPackageManifest(root);
  if (rootManifest) {
    manifests.push({ file: 'package.json', manifest: rootManifest });
  }
  for (const group of ['apps', 'packages']) {
    const groupDir = path.join(root, group);
    if (!existsSync(groupDir)) {
      continue;
    }
    for (const entry of await readdir(groupDir, { withFileTypes: true })) {
      if (!entry.isDirectory() || SKIP_DIRS.has(entry.name)) {
        continue;
      }
      const manifest = await readPackageManifest(path.join(groupDir, entry.name));
      if (manifest) {
        manifests.push({ file: `${group}/${entry.name}/package.json`, manifest });
      }
    }
  }

  const violations = [];
  for (const { file, manifest } of manifests) {
    if (manifest.__parseError) {
      violations.push({ file, line: 1, text: 'package.json 无法解析', hint: '修复 JSON 后再跑门禁' });
      continue;
    }
    const deps = {
      ...manifest.dependencies,
      ...manifest.devDependencies,
      ...manifest.peerDependencies,
      ...manifest.optionalDependencies
    };
    for (const [dependency, version] of Object.entries(deps)) {
      const bannedUi =
        BANNED_UI_LIBS.includes(dependency) || BANNED_UI_PREFIXES.some((prefix) => dependency.startsWith(prefix));
      const bannedIcon = BANNED_ICON_LIBS.includes(dependency);
      if (!bannedUi && !bannedIcon) {
        continue;
      }
      violations.push({
        file,
        line: 1,
        text: `${dependency}@${version}`,
        hint: bannedUi
          ? 'UI 库唯一：只用 shadcn-vue / reka-ui；见 .trellis/spec/frontend/ui-component-contract.md'
          : '图标库唯一：只用 @lucide/vue；见 .trellis/spec/frontend/ui-component-contract.md'
      });
    }
  }

  return { gate: 'ui-stack-single', violations, exemptions: [] };
}

export async function scanAllGates(root) {
  const results = [];
  for (const gate of GATES) {
    results.push(await scanGate(gate, root));
  }
  results.push(await scanUiStack(root));
  return results;
}

function formatViolations(result) {
  return result.violations.map((v) => `  ${v.file}:${v.line}  期望：${v.hint}\n    命中：${v.text}`).join('\n');
}

function parseRootArg() {
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--root' && argv[i + 1]) {
      return path.resolve(argv[i + 1]);
    }
    if (argv[i].startsWith('--root=')) {
      return path.resolve(argv[i].slice('--root='.length));
    }
  }
  return null;
}

const CLI_ROOT = parseRootArg() ?? DEFAULT_ROOT;

async function makeFixtureRoot(files) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'arch-gate-'));
  for (const [relPath, content] of Object.entries(files)) {
    const target = path.join(root, relPath);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, content, 'utf8');
  }
  return root;
}

function gateById(id) {
  const gate = GATES.find((item) => item.id === id);
  assert.ok(gate, `未定义的门禁 id: ${id}`);
  return gate;
}

// ---------------------------------------------------------------------------
// 夹具自检：证明检测器真的会失败 / 真的认豁免（默认参数即可跑，环境无关）
// ---------------------------------------------------------------------------

test('夹具：no-child-process 能检出 spawn 与 pnpm CLI 调用', async () => {
  const root = await makeFixtureRoot({
    'apps/desktop/src/main/services/x.ts': [
      "import { spawn } from 'node:child_process';",
      "spawn('pnpm', ['--filter', '@okashi/cli', 'start', 'index']);"
    ].join('\n')
  });
  try {
    const result = await scanGate(gateById('no-child-process'), root);
    assert.ok(result.violations.length >= 2, `应命中至少 2 处，实际 ${result.violations.length}`);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('夹具：no-child-process 放行 ffmpegSlicer.ts 白名单，拦截其它 execFile', async () => {
  const root = await makeFixtureRoot({
    'apps/desktop/src/main/services/ffmpegSlicer.ts': [
      "import { execFile } from 'node:child_process';",
      "execFile('ffmpeg', ['-version']);"
    ].join('\n'),
    'apps/desktop/src/main/services/other.ts': [
      "import { execFile } from 'node:child_process';",
      "execFile('ffmpeg', ['-version']);"
    ].join('\n')
  });
  try {
    const result = await scanGate(gateById('no-child-process'), root);
    assert.equal(result.violations.length, 2, '只应命中 other.ts（child_process 与 execFile 各一处）');
    assert.ok(result.violations.every((v) => v.file === 'apps/desktop/src/main/services/other.ts'));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('夹具：注释里的历史说明不算违规（workspaceConfig / dictionaryAssets 的现状）', async () => {
  const root = await makeFixtureRoot({
    'apps/desktop/src/main/services/y.ts': [
      "// 历史实现：path.join(current, 'pnpm-workspace.yaml')",
      '// 与 `pnpm fetch:dicts` 共用一份实现'
    ].join('\n')
  });
  try {
    const result = await scanGate(gateById('no-child-process'), root);
    assert.equal(result.violations.length, 0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('夹具：带理由的豁免生效并记为 warning', async () => {
  const root = await makeFixtureRoot({
    'apps/desktop/src/main/services/z.ts': [
      '// arch-gate:allow-no-child-process 由 C1 收敛：索引族改为 worker_thread 后删除',
      "import { spawn } from 'node:child_process';"
    ].join('\n')
  });
  try {
    const result = await scanGate(gateById('no-child-process'), root);
    assert.equal(result.violations.length, 0);
    assert.equal(result.exemptions.length, 1);
    assert.match(result.exemptions[0].reason, /C1/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('夹具：空理由的豁免不生效（强制写清为什么）', async () => {
  const root = await makeFixtureRoot({
    'apps/desktop/src/main/services/w.ts': [
      '// arch-gate:allow-no-child-process',
      "import { spawn } from 'node:child_process';"
    ].join('\n')
  });
  try {
    const result = await scanGate(gateById('no-child-process'), root);
    assert.ok(result.violations.length > 0, '空理由应视为未豁免');
    assert.equal(result.exemptions.length, 0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('夹具：single-db-entry 只放行 indexDb.ts（白名单）', async () => {
  const root = await makeFixtureRoot({
    'apps/desktop/src/main/services/indexDb.ts': 'const db = new Database(dbPath);',
    'apps/desktop/src/main/services/other.ts': 'const db = new Database(dbPath);',
    'apps/desktop/src/main/services/doc.ts': ' * `new Database(path)` 读写并 ADD COLUMN'
  });
  try {
    const result = await scanGate(gateById('single-db-entry'), root);
    assert.equal(result.violations.length, 1, '只应命中 other.ts（白名单与注释行都不算）');
    assert.equal(result.violations[0].file, 'apps/desktop/src/main/services/other.ts');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('夹具：handler-no-db 检出动态 import better-sqlite3', async () => {
  const root = await makeFixtureRoot({
    'apps/desktop/src/main/handlers/h.ts': "const Database = (await import('better-sqlite3')).default;"
  });
  try {
    const result = await scanGate(gateById('handler-no-db'), root);
    assert.equal(result.violations.length, 1);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('夹具：handler-no-db 检出 services/indexDb、openIndexReadOnce 与 .prepare()，放行干净 transport', async () => {
  const root = await makeFixtureRoot({
    'apps/desktop/src/main/handlers/bad.ts': [
      "import { openIndexReadOnce } from '../services/indexDb.js';",
      'export function handleBad(dbPath: string) {',
      '  const db = openIndexReadOnce(dbPath);',
      "  return db.prepare('SELECT 1').get();",
      '}'
    ].join('\n'),
    'apps/desktop/src/main/handlers/good.ts': [
      "import { readSongList } from '../services/songLibraryService.js';",
      'export function handleGood() {',
      '  return readSongList();',
      '}'
    ].join('\n')
  });
  try {
    const result = await scanGate(gateById('handler-no-db'), root);
    assert.equal(result.violations.length, 3, '应命中 import indexDb、openIndexReadOnce 调用与 .prepare() 三行');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('夹具：ipc-native-surface-only 白名单外成员一律命中（原生面不受影响）', async () => {
  const root = await makeFixtureRoot({
    'apps/desktop/src/renderer/composables/a.ts': [
      'if (window.okashi?.search) {',
      'const payload = await window.okashi.wordStats({});',
      'await window.okashi?.ankiSubmitCard(payload);',
      'await window.okashi.pickLibraryDirectory();',
      'await window.okashi.revealFileInFolder("/fixtures/a.lrc");',
      'await window.okashi.windowToggleFullscreen();',
      'window.okashi?.onLibraryUpdated?.(() => {});'
    ].join('\n')
  });
  try {
    const result = await scanGate(gateById('ipc-native-surface-only'), root);
    assert.equal(result.violations.length, 3, 'search / wordStats / ankiSubmitCard 各一处，白名单成员不计');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('夹具：single-recall-orchestration 检出调用方重写编排，放行合法消费形态', async () => {
  const root = await makeFixtureRoot({
    'apps/desktop/src/main/services/s.ts': [
      // 合法：import 清单、slice 参数、builder 调用、注释里的历史说明都不命中
      "import { buildSearchCandidates, SEARCH_CANDIDATE_BUDGET, SEARCH_CANDIDATE_PRESETS } from '@okashi/nlp';",
      'const finalCandidates = candidates.slice(0, SEARCH_CANDIDATE_BUDGET);',
      'const built = await buildSearchCandidates(word, analyzer, SEARCH_CANDIDATE_PRESETS.desktop);',
      '// 历史实现：for (const variant of expandKanjiVariants(term)) 内联在此',
      // 违规：本地预算字面量 + 重新拼编排
      'const SEARCH_CANDIDATE_BUDGET = 32;',
      'for (const variant of expandKanaVariants(term)) { add(variant); }',
      'const variants = expandKanjiVariants(term);'
    ].join('\n'),
    // 首次覆盖 packages/cli/src：CLI 里重排原语同样命中
    'packages/cli/src/c.ts': 'for (const variant of expandJapaneseVerbForms(token.base)) { addCandidate(variant); }'
  });
  try {
    const result = await scanGate(gateById('single-recall-orchestration'), root);
    assert.equal(result.violations.length, 4, '预算字面量定义 + 三处原语调用各命中一次');
    const files = result.violations.map((v) => `${v.file}:${v.line}`);
    assert.deepEqual(files, [
      'apps/desktop/src/main/services/s.ts:5',
      'apps/desktop/src/main/services/s.ts:6',
      'apps/desktop/src/main/services/s.ts:7',
      'packages/cli/src/c.ts:1'
    ]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('夹具：import-provider-single-implementation 只放行 providers/meting.ts，不误伤 declare module', async () => {
  const root = await makeFixtureRoot({
    // 白名单：唯一合法引用点，即使命中也不违规
    'packages/music-import/src/providers/meting.ts': "import Meting from '@meting/core';",
    // 本地类型声明：`declare module '@meting/core'` 不含 from/require(，不得命中
    'packages/music-import/src/meting.d.ts': "declare module '@meting/core' {\n  export default class Meting {}\n}",
    // 违规：desktop main 直接 require
    'apps/desktop/src/main/services/x.ts': "const Meting = require('@meting/core');",
    // 违规：其它包直接 import
    'packages/other/src/y.ts': "import Meting from '@meting/core';"
  });
  try {
    const result = await scanGate(gateById('import-provider-single-implementation'), root);
    assert.equal(result.violations.length, 2, '白名单文件与 declare module 形态都不计');
    const files = result.violations.map((v) => v.file).sort();
    assert.deepEqual(files, ['apps/desktop/src/main/services/x.ts', 'packages/other/src/y.ts']);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('夹具：renderer-no-external-music-domains 检出平台域名，注释说明不算', async () => {
  const root = await makeFixtureRoot({
    'apps/desktop/src/renderer/views/a.vue': '<script setup>const u = "https://music.163.com/playlist?id=1";</script>',
    'apps/desktop/src/renderer/utils/b.ts': 'const lrclib = "https://lrclib.net/api/search";',
    'apps/desktop/src/renderer/composables/c.ts': '// 历史：曾直连 y.qq.com / kuwo.cn，现统一走 /api/import/*'
  });
  try {
    const result = await scanGate(gateById('renderer-no-external-music-domains'), root);
    assert.equal(result.violations.length, 2, '注释行不计，两处真实引用各命中一次');
    const files = result.violations.map((v) => v.file).sort();
    assert.deepEqual(files, ['apps/desktop/src/renderer/utils/b.ts', 'apps/desktop/src/renderer/views/a.vue']);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('夹具：ui-stack-single 检出第二 UI 库与第二图标库', async () => {
  const root = await makeFixtureRoot({
    'package.json': JSON.stringify({ dependencies: { 'reka-ui': '^2.10.3' } }),
    'apps/desktop/package.json': JSON.stringify({
      dependencies: { 'element-plus': '^2.0.0', '@lucide/vue': '^1.0.0', 'lucide-vue-next': '^1.0.0' }
    }),
    'packages/core/package.json': JSON.stringify({ devDependencies: { '@heroicons/vue': '^2.0.0' } })
  });
  try {
    const result = await scanUiStack(root);
    assert.equal(result.violations.length, 3, 'element-plus / lucide-vue-next / @heroicons/vue 各一处');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// 仓库扫描：全部门禁在真实仓库上的结果（豁免以 WARN 呈现）
// ---------------------------------------------------------------------------

test('仓库扫描：全部门禁无未豁免命中', async () => {
  const results = await scanAllGates(CLI_ROOT);
  for (const result of results) {
    for (const exemption of result.exemptions) {
      console.log(`WARN allow[${result.gate}] ${exemption.file}（${exemption.hits} 处）— ${exemption.reason}`);
    }
    console.log(
      `[arch-gate] ${result.gate}: violations=${result.violations.length} exemptions=${result.exemptions.length}`
    );
  }

  const failing = results.filter((result) => result.violations.length > 0);
  assert.equal(
    failing.length,
    0,
    `架构门禁失败（${failing.length} 条）：\n${failing.map((result) => `${result.gate}\n${formatViolations(result)}`).join('\n')}`
  );
});
