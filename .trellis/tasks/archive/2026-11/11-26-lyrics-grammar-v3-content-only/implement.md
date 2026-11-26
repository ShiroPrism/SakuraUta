# Execution Plan: Lyrics Grammar Sidecar v3

## Dependency Order

1. **Child 1: `11-26-make-skills-grammar-v3`（先执行）**
   - 必须在 `SakuraUta` 改造之前完成并自测通过，产出稳定的 `schema/v3/`、`golden-vectors.json`、v3 夹具与无时间轴脚本链。
2. **Child 2: `11-26-sakurauta-grammar-v3`（后执行）**
   - 消费 Child 1 锁定的 Schema v3 与黄金向量，同步升级 `@okashi/core`、main 服务、timeline editor（移除写回）、renderer、测试夹具与契约文档。
3. **Parent Final Integration & Archive（收尾）**
   - 在两子任务均完成并归档后，运行跨仓联调门禁并验证真实曲目迁移与桌面端实机表现。

## Cross-Repo Validation Commands

在 Child 1 与 Child 2 都完成后，于 `f:\SakuraUta` 与 `f:\make-skills` 执行：

```powershell
# 1. make-skills 自测与 Markdown 格式门禁
cd f:\make-skills
python -X utf8 skills\lyrics-grammar-sidecar\scripts\selftest.py
npm run check:md

# 2. SakuraUta 全量门禁与跨仓黄金向量对齐
cd f:\SakuraUta
pnpm check:lyrics-grammar --generator-dir F:/make-skills/skills/lyrics-grammar-sidecar
pnpm --filter @okashi/core test
pnpm check:renderer
pnpm typecheck
pnpm test
pnpm check:architecture
pnpm --filter @okashi/desktop build
```

## Rollback Points

- **Checkpoint 1（Child 1 开始前）**：在 `make-skills` 生成旧版 skill 快照（`lyrics-grammar-sidecar-workspace/skill-snapshot/`），保证可随时对比与回滚。
- **Checkpoint 2（Child 1 完成后）**：`make-skills` 独立通过 `selftest.py` 与 `npm run check:md`；此时 `SakuraUta` 代码尚未变更。
- **Checkpoint 3（Child 2 完成后）**：两仓黄金向量校验与全量构建通过后再归档子任务与父任务。
