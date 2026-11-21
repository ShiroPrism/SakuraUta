# 实施清单

## 0. 准备

- [ ] 阅读 `research/projection-divergence.md`、`prd.md`、`design.md`。
- [ ] 在 `F:\make-skills` 确认工作区干净；`lyrics-translator` 不作为改动目标。
- [ ] 创建分支 `codex/lyrics-grammar-content-anchoring`（如需）。

## 1. 标题行投影 parity

- [ ] `packages/lyric-parser/src/lrc.ts` 增加 `ParseLrcOptions { includeTitleLines?: boolean }`；`parseLrcWithStats` / `parseLrc` 透传。
- [ ] `apps/desktop/src/main/services/grammarSidecar.ts` 读取 LRC 时启用 `includeTitleLines: true`。
- [ ] `apps/desktop/src/main/services/lyricsTimelineFileEditor.ts` 的 before/after 投影启用。
- [ ] `tests/check-lyrics-grammar.mjs` 的语法投影 helper 启用；显示行 helper 保持默认。
- [ ] `packages/lyric-parser/tests/parse.test.ts` 增加“timed 标题行默认排除 / 语法模式保留”的断言。

验证：

```bash
pnpm --filter @okashi/lyric-parser test
pnpm check:lyrics-grammar
```

## 2. Core 重锚与状态

- [ ] `packages/core/src/lyrics-grammar.ts`：
  - 增加 `GrammarAlignment`。
  - `GrammarSidecarResult.ready` 增加 `alignment`；`stale` 改 `unmatched`。
  - 增加 `GrammarValidationOptions` 与 `allowUncoveredLines`。
  - 增加 `reanchorGrammarAnalysisAgainstProjection`。
  - `validateGrammarAnalysisAgainstProjection` 透传 validation options。
  - 删除块内时间单调校验；`retimeGrammarAnalysisForTimelineEdit` 删除 `block-non-monotonic`。
- [ ] `packages/core/src/index.ts` 导出新类型/函数。
- [ ] `packages/core/tests/lyrics-grammar-contract.test.ts` 增加：
  - 时间戳-only -> retimed，行 ID/引用/块时间更新。
  - 额外当前行 -> retimed。
  - 缺失行 -> partial；无块 -> unmatched。
  - 文本改动不硬贴。
  - 非单调块 -> ready/retimed；retime 不再拒绝。

验证：

```bash
pnpm --filter @okashi/core test
```

## 3. Main 读取与时间轴写回

- [ ] `apps/desktop/src/main/services/grammarSidecar.ts`：
  - 精确路径失败后调用重锚。
  - `GrammarSidecarDocumentReadResult` 增加 alignment/unmatched。
  - `readGrammarSidecar` 透传 alignment。
  - `retimeGrammarSidecarForTimelineEdit` 只对完整覆盖写回；partial 返回 `skipped: 'partial'`。
- [ ] `apps/desktop/tests/grammar-sidecar.test.mjs`：
  - 标题行 sidecar -> ready/exact。
  - 时间戳-only -> ready/retimed，文件字节不变。
  - 社区 songId/basename 不同但正文一致 -> ready/retimed。
  - 缺失行 -> partial/unmatched。
- [ ] `apps/desktop/tests/lyrics-timeline-file-editor.test.mjs`：
  - 非单调块的编辑 -> retimed。
  - 读时重锚路径不破坏撤销。

验证：

```bash
node node_modules/tsx/dist/cli.mjs --test "apps/desktop/tests/grammar-sidecar.test.mjs"
node node_modules/tsx/dist/cli.mjs --test "apps/desktop/tests/lyrics-timeline-file-editor.test.mjs"
```

## 4. Renderer 状态与文案

- [ ] `apps/desktop/src/renderer/utils/grammarPanel.ts`：`stale` -> `unmatched`；entry visibility；status message；alignment 文案 helper。
- [ ] `apps/desktop/src/renderer/components/GrammarSidecarPanel.vue`：unmatched 分支；retimed/partial 提示；不显示 hash。
- [ ] `apps/desktop/src/renderer/components/NowPlayingOverlay.vue` / `useGrammarSidecar.ts`：类型随 union 更新。
- [ ] `apps/desktop/tests/grammar-panel.test.mjs`、`grammar-panel-view.test.mjs`：更新五态与文案断言。

验证：

```bash
pnpm check:renderer
```

## 5. 生成器/验证器一致性

- [ ] `F:\make-skills\skills\lyrics-grammar-sidecar\scripts\v2lib.py`：删除块时间单调检查；保留 sourceOrder 检查。
- [ ] `F:\make-skills\skills\lyrics-grammar-sidecar\scripts\selftest.py`：增加非单调块时间的接受用例；更新受影响断言。
- [ ] 运行 `python skills\lyrics-grammar-sidecar\scripts\selftest.py`。

## 6. Skill 文档与 grammar-only

- [ ] `lyrics-grammar-sidecar/SKILL.md`：
  - Required Inputs 改为“任意来源的已验收双语 LRC”。
  - 说明生产 JSON 自包含、按正文锚定、时间戳可不同。
  - 说明标题行属于语法投影、不属于显示歌词。
- [ ] `lyrics-grammar-sidecar/references/draft-contract.md`：同步标题行与分发说明。
- [ ] `sakurauta-lyrics-workflow/SKILL.md`：
  - 增加 Grammar-only 模式。
  - 已有双语 LRC 可跳过翻译；无双语 LRC 时停止。
  - 明确 translation manifest/hash 只做审计。
- [ ] `F:\make-skills\README.md` 同步。
- [ ] `git diff --exit-code -- skills/lyrics-translator`。

## 7. 文档

- [ ] 新增 `docs/adr/0073-lyrics-grammar-content-anchoring.md`。
- [ ] 更新 `docs/adr/0069-lyrics-source-timeline-editing.md`：决策 5 标注部分被 ADR-0073 取代；块内时间倒序不再拒绝。
- [ ] 更新 `CONTEXT.md`：新增“语法分析锚点”“语法分析重锚”“语法分析对齐”；更新 Sidecar/时间轴同步/行身份。
- [ ] 更新 `docs/glossary.md`：投影 hash、retiming、Sidecar 条目。
- [ ] 更新 `.trellis/spec/frontend/lyrics-grammar-sidecar-contract.md`：
  - 标题行 projection 口径。
  - `ready + alignment` / `unmatched`。
  - 重锚规则、partial 规则、读时只内存。
  - 非单调块与未覆盖行。
  - 测试矩阵。
- [ ] 新增 `change-log/0.80.6.md`；root 与 `apps/desktop/package.json` 版本升 0.80.6。

## 8. 全量验证

```bash
pnpm typecheck
pnpm test
pnpm check:lyrics-grammar
pnpm check:renderer
pnpm check:architecture
pnpm --filter @okashi/desktop build
```

真实 Electron 回归（临时夹具 + 真实曲库样本）：

- Agitato：现有 JSON 返回 ready/exact，段落解析可进入。
- 时间戳-only 修改：段落解析保持可用，显示“已按当前歌词自动对齐时间轴”。
- 正文删一行：只显示可对齐块，显示 partial 文案；歌词/播放不受影响。
- 无匹配：unmatched 文案；歌词/播放不受影响。
- 时间轴保存：非单调块仍写回；partial 只保存 LRC，不写 JSON。

## 9. 风险点 / 回滚

- 高风险文件：`packages/core/src/lyrics-grammar.ts`、`apps/desktop/src/main/services/grammarSidecar.ts`、`apps/desktop/src/renderer/utils/grammarPanel.ts`。
- 每次修改 Core 后先跑 core tests，再跑 desktop 读取测试；避免把 partial 逻辑扩散到精确路径。
- 如果重锚导致现有精确 fixture 失败，先修匹配/重建逻辑，不要放宽 golden。
- 如果 Python 与 TS 对非单调块仍不一致，先统一 Python，再跑 `validate_all.py` 与 App 写回测试。
