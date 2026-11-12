# Implement — Anki 自定义字段模板与重复策略

## 顺序清单

### 1. 共享契约与纯函数

- [ ] `ankiProfile.ts`：新增 `ANKI_TEMPLATE_MARKERS` / `AnkiTemplateMarker` / `templates` 字段。
- [ ] `TOP_LEVEL_KEYS` 加入 `templates`；`validateAnkiProfile` 校验对象形状与每个模板。
- [ ] 新增 `validateAnkiTemplate` / `renderAnkiTemplate` / `defaultTemplateForRole` / `materializeProfileTemplates`。
- [ ] `defaultTemplateForRole` 的 `sentence` 分支必须复刻现有 effectiveTarget（sentence + 纯文本语法 → `{sentenceFurigana}`，否则 `{sentence}`）。
- [ ] 扩展 `apps/desktop/tests/anki-profile.test.mjs`：合法/未知标记、`{{word}}`、未闭合花括号、非字符串模板、渲染多标记/空值、物化等价。

### 2. 组字段与校验

- [ ] `ankiProfileService.ts`：新增 `fieldSlotIndex`；按 design §3 重写 `buildFields` 的字段赋值。
- [ ] `pickSlotFields` 纳入模板字段；模板字段不属于角色时只在新建写。
- [ ] 高亮警告按 design §3.4 判断，避免纯文本模板误报。
- [ ] `validateProfileAgainstModel`：模板字段缺失/不可见/`{sentenceFurigana}` 无高亮/重复槽位 warning。
- [ ] 扩展 `apps/desktop/tests/anki-note-type.test.mjs` 或新增 `anki-profile-templates.test.mjs`：槽位、追加、默认回退、复制等价。

### 3. `{source}` 透传

- [ ] `shared/types/anki.ts`：`AnkiCardPayload.sourceTitle?: string`。
- [ ] `AnkiFieldData.sourceTitle`；`toFieldData` 透传。
- [ ] `ankiHandlers.ts`：`sourceTitle` 可选字符串，否则 400。
- [ ] `AnkiCardDialog.vue` props + payload；`App.vue` 仅在当前媒体匹配时传 `playerTitle`。
- [ ] `useAnki.ts` 的 `toPlainAnkiPayload` 带上 `sourceTitle`。
- [ ] handler 测试覆盖合法/非法。

### 4. 设置控制器

- [ ] `useAnkiProfileSettings.ts`：导出/暴露 `templates`、`templateEntries`、`templateFieldOptions`、`duplicatePolicy`、`duplicateMatchField`。
- [ ] 实现 `copyActiveToCustom(overwrite?)`、`setDuplicatePolicy`、`addTemplateField`、`updateTemplate`、`removeTemplate`。
- [ ] `updateRole` 清理旧模板、为新字段补默认模板。
- [ ] `draftProfileFromModel` 调用 `materializeProfileTemplates`。
- [ ] `selectProfile('custom')` 复制内置时同样物化模板。
- [ ] `apps/desktop/tests/anki-profile-settings.test.mjs`：草稿物化、模板增删改、重复策略补 `append.slots`。

### 5. 设置 UI

- [ ] `AnkiSettingsPanel.vue`：
  - 修正 `../../composables/...` 与 `@shared/types/ankiProfile.js` 导入。
  - 映射策略行加入“重复处理”Select 与去重字段提示。
  - 内置映射显示“复制为自定义映射”（已有 custom 时禁用并说明）。
  - 自定义映射显示“字段内容模板”网格、添加字段 Select、删除按钮、标记说明。
- [ ] `pnpm --filter @okashi/desktop build`，启动桌面端检查布局与交互。

### 6. 文档

- [ ] `docs/adr/0060-anki-note-type-profiles.md` 增加“受控字段模板”决策与标记表。
- [ ] `change-log/0.68.0.md` 追加模板与重复策略条目。
- [ ] `.agents/skills/project-verify/references/desktop-anki.md` 增加验证点（复制等价、模板、三种重复策略）。
- [ ] `CONTEXT.md` 如有“字段映射/profile”定义，补一句模板优先于角色默认。

### 7. 门禁与真实 Anki

- [ ] `pnpm typecheck`
- [ ] `pnpm test`（含桌面测试；当前基线 424 tests / 1 skip）
- [ ] `pnpm check:architecture`
- [ ] `pnpm --filter @okashi/desktop build`
- [ ] 真实 Anki E2E（需用户本机 Anki 运行）：
  - 内置 5mdld 出卡；
  - 复制为自定义后出卡，逐字段与内置一致；
  - 修改 `SentKanji1` 模板加前缀，确认写入变化；
  - skip：同词第二次返回 skipped；
  - append：第二次写下一个空槽；
  - allow：第二次新建重复笔记；
  - 清理笔记、媒体、临时牌组。

## 验证命令

```bash
pnpm typecheck
pnpm test
pnpm check:architecture
pnpm --filter @okashi/desktop build
```

桌面测试可单独跑：

```bash
pnpm --filter @okashi/desktop test:renderer
```

真实 Anki E2E：

```bash
node apps/desktop/tests/manual-anki-e2e.mjs
```

## Review Gate

1. 共享契约测试全绿后，再改组字段；避免 UI 先依赖未定契约。
2. 组字段测试（复制前后逐字段相等）通过后，再改设置控制器。
3. UI 构建通过后，才跑真实 Anki E2E。
4. E2E 产生的笔记/媒体必须清理；未清理不得报告完成。

## 回滚点

- 每个阶段单独 commit 可选；最小回滚单元是“共享契约 + service”“UI/controller”“文档”。
- 回滚后旧自定义 profile 仍可用；新 profile 的 `templates` 会被旧 validator 拒绝（预发布阶段接受）。
- 不涉及数据迁移、不删除用户文件、不修改 Anki 模板/CSS。
