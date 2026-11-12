# Implement — Anki 笔记类型 profile 引擎与导入导出

> 2026-11-11 收口：删除用户侧导入/导出；设置页为牌组/笔记类型/映射策略 Select；自定义映射实时生成；外部 JSON Schema 与 make-skills skill 已取消。下文导入/导出/schema 步骤作废。

## 1. 准备

- [ ] A 已完成并通过真实 Anki 高亮验证。
- [ ] `task.py current` 确认活动任务为本任务。
- [ ] 阅读父任务 `design.md`、本任务 `design.md`、`research/ankiconnect-model-profile-apis.md`、`.agents/skills/project-verify/references/desktop-anki.md`、`.trellis/spec/frontend/ui-component-contract.md`。

## 2. 实现清单

### Schema / 内置 profile

- [ ] `apps/desktop/src/shared/types/ankiProfile.ts`：类型 + `validateAnkiProfile`。
- [ ] `apps/desktop/src/shared/ankiProfile.schema.json`：与 TS 同源的单测。
- [ ] `apps/desktop/src/main/services/ankiProfiles/builtin/eggrolls-jlpt10k-v3.json`。
- [ ] `ankiProfileService`：registry / match / validate / roles→fields。

### 写入引擎

- [ ] `ankiService` 改为消费 profile；删除 5mdld 专用字段常量。
- [ ] 支持 `anki-furigana` / `html-ruby` / `bold` / `none` 高亮策略。
- [ ] 重复策略 append/skip/allow；5mdld 默认 append，通用默认 skip。
- [ ] 额外标签、可选 sync、warnings。

### API / UI

- [ ] `GET /api/anki/catalog`、`POST /api/anki/profile/validate`。
- [ ] `POST /api/anki/cards` 接受 profile + tokens；每次提交前重新校验。
- [ ] 抽出 `AnkiSettingsPanel.vue`：profile 下拉/导入/导出/删除、牌组/笔记类型下拉、字段映射、校验摘要、额外标签、同步 toggle。
- [ ] localStorage：profiles、activeProfileId、fieldOverrides、extraTags、syncAfterAdd；旧默认迁移。
- [ ] 弹窗不加配置；warnings 展示。

### 文档/测试

- [ ] ADR（下一编号）。
- [ ] `CONTEXT.md` 术语。
- [ ] `change-log` 新版本文件。
- [ ] 测试见 design §10。

## 3. 验证

```bash
pnpm typecheck
pnpm test
pnpm check:architecture
pnpm --filter @okashi/desktop build
```

真实 Anki：
1. 5mdld 回归：新建/追加/高亮与 A 一致。
2. 临时自定义 note type（例如 `Okashi-E2E`，字段 `Word/Sentence/Translation/SentenceAudio`）：导入/创建 profile，写入一张卡，检查字段与 `<b>`/音频。
3. 字段重命名：validation warning，提交不静默写错。
4. 导入非法 JSON / 未知 schemaVersion：明确报错。
5. 导出当前映射 → 重新导入 → 配置等价。
6. 清理临时牌组/笔记/媒体/note type（用户同意）。

UI 验证：
- 设置页在 Anki 在线/离线两种状态；
- 切换 profile/模型/字段；导入/导出；
- 校验警告可见；不折叠、不弹二次确认；
- 弹窗仍只有选行/试听/提交。

## 4. Review Gate

- [ ] 5mdld 行为不回归。
- [ ] 通用 profile 能写入且 `<b>`/音频在模板中可见（或明确 warning）。
- [ ] 漂移/非法 profile 不静默写错。
- [ ] 无 `createModel`/`updateModel*` 调用。
- [ ] 无第二份 schema/字段常量；jsonl/ADR/术语/change-log 完成。
- [ ] 全仓门禁通过；无新增架构豁免。

## 5. 回滚

- 单独 commit；回滚 = revert 本任务 commit，保留 A。
- profile schema 公开文件若撤回，同步移除文档/ADR 引用。
