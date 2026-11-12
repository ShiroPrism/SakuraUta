# Anki 自定义字段模板与重复策略

## Goal

为自定义 Anki 映射提供受控标记的字段内容模板，让用户能把语义数据按自己的笔记类型组合进任意字段；支持从内置 5mdld 映射复制出一份可编辑副本（不修改内置映射），并在设置页暴露重复处理策略（跳过 / 追加 / 允许，默认跳过）。

## Source Requirements

1. 受控标记模板
   - profile 新增可选 `templates: Record<字段名, 模板字符串>`；字段名必须与实时模型一致。
   - 模板只识别固定标记：`{word}`、`{reading}`、`{sentence}`、`{sentenceFurigana}`、`{translation}`、`{audio}`、`{pos}`、`{source}`、`{tags}`。
   - 不做 Handlebars / 正则 DSL / 条件分支 / 循环；除标记外按字面文本写入。
   - `{sentence}` 是纯文本例句；`{sentenceFurigana}` 是按 profile 的 `highlight` 渲染后的例句（日语为注音 + 目标词高亮）。
   - `{audio}` 是 `[sound:实际文件名]`；无音频时为空串。`{pos}` / `{source}` / `{tags}` 无数据时为空串。
   - 模板优先于角色默认内容；没有模板的字段仍走现有角色默认行为，保证内置 5mdld 和旧自定义映射不变。
2. 多槽语义
   - 仍用 `roles.sentence` / `sentenceReading` / `sentenceTranslation` / `sentenceAudio` 的字段数组定义槽位顺序。
   - 新建卡片只写当前槽（默认第 1 槽）的例句字段；其它槽位字段写空。
   - 追加例句只写目标空槽关联的字段（角色字段 + 模板字段），不碰词条、extras 和其它槽位。
   - 不属于任何例句角色的模板字段只在新建时写入，不参与追加。
3. 从内置映射复制
   - 设置页提供“复制为自定义映射”；复制 5mdld 内置映射后，角色字段自动生成等价模板（`{word}` / `{reading}` / `{sentence}` / `{sentenceFurigana}` / `{translation}` / `{audio}` / `{pos}`）。
   - 复制后的写入结果必须与复制前一致；内置 profile 本身不可编辑、不被覆盖。
   - 从实时模型自动生成的通用草稿也生成同样的默认可编辑模板。
4. 字段清单
   - 设置页按选中笔记类型的**全部真实字段**提供逐字段内容模板；字段顺序跟随实时 `modelFieldNames`，空值表示不写入或回退角色默认。
   - 设置页只保留字段摘要（字段数 / 已填写模板数 / 例句槽字段数 / 已填写字段 chips）与「编辑字段与内容」入口；完整字段表放在弹窗中，带筛选、固定表头和内部滚动，避免长字段列表拉长设置页。
   - 固定角色列表不再作为 UI 主结构；没有对应字段的角色不得以空行出现，也不再有独立的“其它字段”区。
   - 用途徽标说明字段的写入范围：语义角色/槽位、程序自动写入（词性/时间戳/留空）、或「仅新建 / 未使用」。
   - 同词比对字段在“写入策略”中从真实字段列表单独选择。
5. 重复策略 UI
   - 设置页新增“重复处理”选择：跳过已有（默认）/ 追加到已有笔记 / 允许重复。
   - 修改重复策略与修改字段映射一样，生成/更新自定义映射；内置映射不被就地修改。
   - 选择“追加”时，若 profile 没有 `append` 或槽位数不一致，自动按 `roles.sentence` 槽数补齐。
   - 去重字段仍取 `duplicate.matchField`，缺省用 `roles.word` 的字段。
5. 校验
   - 纯校验拒绝未知标记、未闭合/多余花括号、非字符串模板。
   - 实时校验对模板里不在模型中的字段给出 warning，不写入未知字段。
   - 模板使用 `{sentenceFurigana}` 但未配置高亮时给出提示（仍可写入注音/纯文本）。
   - 应用仍然不修改 Anki 模板 / CSS / 字段结构，不调用 `createModel`。

## Constraints

- profile 仍是应用内部 TS 契约：不恢复 JSON 导入/导出、不恢复外部 JSON Schema、不恢复 make-skills skill。
- 标记集合固定且受控；不执行任意表达式、不访问网络、不读文件。
- `packages/*` 与共享契约保持浏览器安全；模板渲染是纯函数。
- 既有不变量不变：HTTP-first、`storeMediaFile` 实际文件名、切片/电平所听即得、媒体写入失败回滚。
- 预发布阶段不做兼容层；旧自定义 profile 没有 `templates` 时直接走角色默认路径。

## Acceptance Criteria

- [ ] 纯校验：合法标记通过；未知标记（如 `{word2}`）、`{{word}}`、未闭合 `{` 被拒绝；`templates` 非对象/非字符串值被拒绝。
- [ ] 渲染：多个标记、重复标记、空值、字面文本与日语注音内容原样输出；未知标记不会被静默替换。
- [ ] 新建：模板字段按当前槽写入；其它槽位为空；非槽模板字段只写一次；没有模板的角色字段保持原行为。
- [ ] 追加：目标槽的角色字段与模板字段一起更新；词条、extras、其它槽位不变；槽满时仍明确报错。
- [ ] 复制 5mdld：自定义副本与内置 profile 在相同输入下产出相同字段（逐字段深比较），内置 profile 对象未被修改。
- [ ] 设置页：按选中笔记类型的全部真实字段逐行展示；不出现固定角色空行或“其它字段”区；每个字段可编辑模板，用途徽标准确区分角色/槽位、自动字段、仅新建/未使用。
- [ ] 设置页：可选择重复策略，默认跳过；选择追加会补齐 `append.slots`；同词比对字段可从真实字段中选择；改动只影响自定义映射。
- [ ] 5mdld 内置映射仍为 `append`，复制后仍为 `append`；通用草稿默认 `skip`。
- [ ] `pnpm typecheck`、`pnpm test`、`pnpm check:architecture`、`pnpm --filter @okashi/desktop build` 通过。
- [ ] 真实 Anki E2E：复制 5mdld 后出卡与内置一致；修改一个模板字段后写入值按模板变化；skip/append/allow 三种策略行为符合预期；测试笔记与媒体已清理。

## Non-goals

- 任意 Handlebars / JS / 正则模板；条件、循环、函数调用。
- 可视化模板编辑器或拖拽字段。
- 写入图片 / 音调 / 频率等当前没有数据的标记。
- 修改 Anki 模板 / CSS / 字段结构，或从 profile 创建笔记类型。
- 恢复 JSON 导入/导出、外部 Schema、profile 生成 skill。
- 为多语言运行时分词/注音提供新能力。

## Notes

- 用户 2026-11-12 确认采纳三项推荐：受控 markers 字段模板；内置映射允许复制为自定义模板但不就地编辑；自定义映射在 UI 暴露 append/skip/allow，默认 skip。
- 相关背景：`docs/adr/0060-anki-note-type-profiles.md`、`.trellis/tasks/11-11-anki-profile-engine/design.md`、`packages/jp-nlp/src/anki-furigana.ts`。
