# C skill 验证记录

日期：2026-11-11
位置：`F:\make-skills\skills\anki-note-type-profile`（make-skills 仓库，未提交）

## 创建方式

- 第一次实施子代理的工具集没有 `Skill` 函数，只读取并遵循了 skill-creator 的 SKILL.md。
- 按用户硬性要求，另派一个 `general-purpose` 子代理；它**实际调用了 `Skill(skill-creator)`**，按其规范复核并收口：
  - 补齐 `evals/evals.json` 的 `expectations`；
  - 修正 `append` / `duplicate` 规则与 CSS warning code 的文档矛盾；
  - 修复测试里的恒真断言、硬编码路径与 pass 计数；
  - 增加离线 mock AnkiConnect 的端到端采集测试（验证只用 9 个只读 action，`--no-samples` 不调用 findNotes/notesInfo）。
- 主代理复核实际文件与命令结果，未只依赖子代理总结。

## 产物

- `SKILL.md`：触发条件、前置、输入、六步工作流、证据复核、输出契约、只读安全、真实 Anki 手动验证。
- `scripts/collect.mjs`：只读快照，硬白名单 9 个 action。
- `scripts/analyze.mjs`：角色/槽位/过滤器/CSS 推断，输出 profile/analysis/evidence；未解决角色不猜。
- `scripts/validate.mjs`：结构校验 + schema 对比。
- `scripts/test.mjs`：fixture → analyze → validate → golden；含 mock 端到端。
- `assets/ankiProfile.schema.json`：与 SakuraUta 的应用 schema 字节一致。
- `assets/examples/{5mdld,contrast,edge}`：三组 fixture/golden。
- `references/{inference-rules,manual-verification}.md`。
- `evals/evals.json`。

## 自测结果

- `node scripts/test.mjs` → `PASS 115 checks across 3 fixtures (no live Anki required)`，exit 0（重复运行稳定）。
- `node scripts/validate.mjs assets/examples/5mdld/expected.profile.json --compare F:/SakuraUta/apps/desktop/src/shared/ankiProfile.schema.json` → `ok: true`，schema `match`。
- 在 SakuraUta 侧用真实 `validateAnkiProfile()` 校验三组 golden：5mdld / contrast / edge 均 ACCEPTED。
- `npm run format:md` / `npm run check:md`（make-skills）→ 全部通过。
- schema SHA-256：`f067dfe9b22485b1c47895c4d8ceab498fe88dd92489ded8a55ac95ecd078f85`，与 `F:\SakuraUta\apps\desktop\src\shared\ankiProfile.schema.json` 一致。
- 真实 Anki 只读采集（`collect --no-samples`）：自动选中 36 字段 5mdld 模型；`actionsUsed` 仅 9 个只读 action；未读取样例笔记内容；未写 Anki。

## 已知限制

- `{{cloze:}}` 模型不支持；`{{text:}}` 会剥 HTML，skill 只给 warning 并把高亮降为 none。
- 裸 `Kanji` / `Front` 等无法推断的字段保持 unresolved，需要 `--map` 或人工补充；不硬猜。
- `.apkg` 解析不在本期；只读 AnkiConnect 为主。
