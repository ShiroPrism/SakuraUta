# Anki 制卡

> 来源：`apps/desktop/AGENTS.md`（2026-11-02 迁出）。本文件是该域验证的事实源；后续变更同步更新本文件与 change-log，勿回写 AGENTS 正文。
- 改 Anki 链路（`ankiHandlers.ts` / `ankiService.ts` / `useAnki.ts` / `AnkiCardModal.vue`）：领域结果一律 **200 + `AnkiSubmitResult`**（成功 / append / AnkiConnect 不可达 / 数据库未就绪都是 `status` 分支），只有 400（body 非法）/ 500（未预期）非 200；`apps/desktop/tests/anki-handler.test.mjs` 钉住形状（`pnpm check:renderer` 收集）。不做端到端测试是**决定**（需真实 Anki + AnkiConnect，环境相关；ADR-0039 决策 2/4）。
