# Implement — 5mdld 制卡高亮与笔记类型发现

## 1. 准备

- [ ] `task.py current` 确认活动任务为 `.trellis/tasks/11-11-anki-5mdld-correctness`。
- [ ] 阅读 `research/anki-5mdld-template-highlight.md`、`research/current-anki-implementation.md`、`.agents/skills/project-verify/references/desktop-anki.md`。
- [ ] 确认真实 Anki 已导入当前 5mdld 卡组（note type `eggrolls-JLPT10k-v3.5`）；E2E 前征得用户同意。

## 2. 实现清单

- [ ] 扩展 `apps/desktop/src/shared/types/anki.ts`：`AnkiLyricLine.tokens?`、`AnkiModalTarget.pos?`、`AnkiSubmitResult.warnings?`。
- [ ] `ankiHandlers.ts` 形状校验接受 tokens（surface/base 必填，reading/pos 可选）。
- [ ] `AnkiCardDialog.vue` 把 `/api/lyrics-metadata` 的 tokens 带进 payload。
- [ ] `useWordDetailPopup.ts` 传 `selectedToken.pos`。
- [ ] `packages/jp-nlp` 新增 `buildAnkiSentenceReading` + 导出 + 单测。
- [ ] `ankiService.ts`：
  - [ ] 删除 `EGGROLLS_NOTE_TYPE` 默认、`EGGROLLS_FIELDS/CSS/FRONT/BACK`、`ensureNoteTypeExists`、`createModel` 调用。
  - [ ] 实现 `discoverEggrollsModel`（字段模式 + 名称/版本排序 + 缓存 + override 校验）。
  - [ ] `addNewNote` 写 `SentFurigana1`、`VocabPoS`；warnings。
  - [ ] `appendToExistingNote` 同步写 `SentFuriganaN`。
  - [ ] 去重使用实际 modelName。
- [ ] `useAnki.ts` / 弹窗展示 warnings。
- [ ] 设置页文案/默认值：不再把 `eggrolls-JLPT10k-v3` 当默认；空 = 自动发现；过期值提示。
- [ ] 测试补齐（见 design §8）。

## 3. 验证

```bash
pnpm typecheck
pnpm test
pnpm check:architecture
pnpm --filter @okashi/desktop build
```

真实 Anki 手动 E2E（用户同意）：
1. 临时牌组（如 `okashi-anki-e2e`），使用真实 5mdld note type。
2. 新建一张卡：`notesInfo` 检查 `SentFurigana1` 含 `[` `]` 与 `<b>`；背面目标词变色。
3. 同词追加：检查下一个槽位的 `SentKanjiN`/`SentFuriganaN`/`SentDefSCN`/`SentAudioN`。
4. 未命中目标词的例句：出卡 + warning。
5. 缺失模型/错误设置：明确报错，无 `createModel`。
6. 清理：删除笔记、媒体、临时牌组；记录证据到任务目录。

## 4. Review Gate

- [ ] 真实 Anki 背面高亮通过；`SentFurigana1` 数据正确。
- [ ] 缺失模型不造伪模板；错误文案可行动。
- [ ] 追加不破坏已有槽位；音频不变量不变。
- [ ] 所有门禁通过；无 `// arch-gate:allow-*` 新增豁免。

## 5. 回滚

- 单独 commit；回滚 = revert 本任务 commit。
- 不回退到 `createModel` 伪模板；缺失模型保持报错。
