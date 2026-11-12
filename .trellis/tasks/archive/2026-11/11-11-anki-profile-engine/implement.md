# Implement — Anki 制卡正确性与笔记类型 profile 引擎

## 0. 规划与评审（本文件所在阶段）

- [ ] 用户评审 `prd.md` / `design.md` / `implement.md` 与三个子任务产物。
- [ ] 评审通过后，按 A → B → C 启动对应子任务；父任务不直接实现。
- [ ] 每个子任务启动前：`task.py current` 确认活动任务；子代理提示词第一行必须是 `Active task: <task path>`。

## 1. Task A — 5mdld 正确性（`11-11-anki-5mdld-correctness`）

实现顺序：
1. 扩展 `AnkiLyricLine` 传 tokens；`AnkiModalTarget` 传 `pos`（可选）。
2. 在 `@okashi/jp-nlp` 新增 Anki 注音/目标词标记纯函数 + 单测。
3. `ankiService`：字段模式发现笔记类型；删除 `createModel`/简化模板常量；缺失时明确报错。
4. `addNewNote`：写 `SentFuriganaN`、`VocabPoS`（有则写）；新词缺释义返回 warning。
5. `appendToExistingNote`：同步更新 `SentFuriganaN`。
6. `AnkiSubmitResult` 增加 `warnings?: string[]`；弹窗/提示展示。
7. 真实 Anki E2E（用户同意、临时牌组、清理）+ 单测/构建。

验证：
- `pnpm typecheck`
- `pnpm test`
- `pnpm check:architecture`
- `pnpm --filter @okashi/desktop build`
- 真实 Anki：新建/追加各一次，`notesInfo` 检查 `SentFuriganaN` 含 `[...]` 与 `<b>`；背面目标词按卡组 CSS 变色；清理笔记/媒体/临时牌组。
- 证据写回子任务 `check.md`/research（按项目规则）。

Gate：A 未通过真实 Anki 高亮与缺失模型报错验证，不进入 B。

## 2. Task B — Profile 引擎（`11-11-anki-profile-engine-core`）

实现顺序：
1. `shared/types/ankiProfile.ts` + `shared/ankiProfile.schema.json` + validator 单测。
2. 内置 `eggrolls-jlpt10k-v3.json`；registry 加载。
3. `ankiProfileService`：match / validate / roles→fields / duplicate 策略。
4. `ankiService`：使用 profile 写卡；保留 A 的 discovery 与音频不变量；移除 5mdld 专用字段常量。
5. `ankiHandlers`：新增 catalog/validate 路由；`POST /api/anki/cards` 接受 profile + tokens。
6. 设置页：Anki 区 profile 下拉、牌组/笔记类型下拉、字段映射、校验摘要、导入/导出、额外标签、同步 toggle。
7. localStorage 迁移：旧默认 `eggrolls-JLPT10k-v3` 不再作为默认；过期值走自动发现/提示。
8. 测试：validator、match、字段漂移 warning、5mdld golden、通用 profile fixture、导入导出 round-trip。
9. ADR + `CONTEXT.md` 术语 + change-log。

验证：
- `pnpm typecheck` / `pnpm test` / `pnpm check:architecture`
- `pnpm --filter @okashi/desktop build`
- 真实 Anki：5mdld 回归 + 一个临时自定义笔记类型（不同字段）写入；导入/导出 round-trip；字段重命名后 warning；确认无 `createModel`/`updateModel*` 调用。
- 设置页 UI 实测：切换 profile/模型、导入非法 JSON、字段漂移提示、导出文件内容。

Gate：B 未通过“5mdld 行为不回归 + 通用 profile 能写入 + 漂移不静默写错”，不进入 C。

## 3. Task C — make-skills skill（`11-11-anki-profile-skill`）

**硬性要求：必须新建子代理；子代理第一步必须调用 `Skill(skill-creator)`，按 skill-creator 的规范创建 skill。不得手写 skill 结构。**

子代理提示词模板（必须包含）：
```text
Active task: .trellis/tasks/11-11-anki-profile-skill

你是本任务的实施子代理。第一步必须调用 Skill(skill-creator)，阅读并遵循其规范，
在 F:\make-skills 新建 Anki note type profile 生成 skill；不要手写 skill 结构。
...
```

实现顺序：
1. 确认 B 的 schema/validator 已稳定（记录 commit/文件路径）。
2. 新建 `trellis-implement` 子代理（或 general-purpose，若前者不可用），提示词含上面模板；子代理只改 `F:\make-skills` 的新 skill 目录，不改 SakuraUta；不 commit。
3. 子代理在 skill-creator 指导下创建：
   - `SKILL.md`：触发条件、输入、只读 AnkiConnect 步骤、角色推断、证据/置信度、输出 schema、禁止写入。
   - 确定性脚本：读取 `version`、`deckNames`、`modelNames`、`modelFieldNames`、`modelFieldsOnTemplates`、`modelTemplates`、`modelStyling`、`findNotes`/`notesInfo`；输出 draft profile + evidence。
   - schema 副本/版本校验：以 SakuraUta 的 `ankiProfile.schema.json` 为准；独立使用时校验副本版本。
   - golden fixtures：5mdld + 一个字段不同的对比模型；CI 不依赖真实 Anki。
4. 主代理复核实际文件与 diff；运行 skill 的确定性脚本/golden 测试；用应用 validator 校验产出 profile。
5. make-skills 格式检查：`npm run format:md`、`npm run check:md`。
6. 记录证据；不把 skill 作为应用运行时依赖；不改应用代码。

Gate：C 未通过“skill-creator 实际被调用 + golden 通过 + 应用 validator 接受产出 + make-skills 格式检查”，不归档。

## 4. 集成评审（父任务）

- [ ] A/B/C 子任务均完成并归档；父任务检查跨子任务验收。
- [ ] 全仓门禁：`pnpm typecheck`、`pnpm test`、`pnpm check:architecture`、`pnpm --filter @okashi/desktop build`。
- [ ] 真实 Anki E2E 证据：5mdld 新建/追加/高亮 + 清理；通用笔记类型写入；导入/导出。
- [ ] 文档：ADR、`CONTEXT.md` 术语、`change-log/` 新版本文件（行为变化）。
- [ ] 评估是否需要更新 `.agents/skills/project-verify/references/desktop-anki.md`（Anki 域契约新增 profile/校验/导入导出）。
- [ ] 确认没有 `createModel` 伪模板、没有修改用户模板/CSS、没有 XML、没有运行时 LLM。

## 5. 子代理派遣纪律

- 每个 dispatch 提示词第一行：`Active task: <task.py current 的路径>`。
- A/B 用 `trellis-implement`；C 用新建 `trellis-implement`（或 general-purpose）并强制 `Skill(skill-creator)`。
- 子代理不 commit；主代理复核实际 diff，不信任口头总结。
- 文件集不重叠：A（jp-nlp + ankiService + dialog/types）、B（profile schema/service/handlers/settings）、C（F:\make-skills only）。
- 大改拆分批次，避免回合上限；每批完成后主代理跑针对性检查。

## 6. 回滚点

- A：单独 commit；回滚 = revert A。删除 `createModel` 后，缺失模型走报错，不回退伪模板。
- B：单独 commit；回滚 = revert B，保留 A 的 5mdld 修复。B 的 schema 公开文件如需撤回，同步移除文档引用。
- C：独立仓库/独立 commit；回滚 = 删除 skill 目录，不影响应用。

## 7. 验证命令索引

```bash
pnpm typecheck
pnpm test
pnpm check:architecture
pnpm --filter @okashi/desktop build
# make-skills
cd F:/make-skills && npm run format:md && npm run check:md
```

真实 Anki E2E 前置：用户明确同意；使用临时牌组；记录 `notesInfo` 前后字段；结束后删除笔记、媒体、临时牌组。规则见 `.agents/skills/project-verify/references/desktop-anki.md`。
