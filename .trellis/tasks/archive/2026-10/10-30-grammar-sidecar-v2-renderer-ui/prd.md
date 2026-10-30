# 歌词语法 Sidecar v2 复用呈现与块级提示

## Goal

在 renderer 正确展开 v2 canonical entity/occurrence，按 block 合成 meaning，显示低强调块级共享行提示，
不改变现有总览/详情、当前行、试听、跟随、焦点和响应式契约。

## Dependencies

- 父任务：`.trellis/tasks/10-30-lyrics-grammar-repetition-reuse`
- 前置：`.trellis/tasks/10-30-grammar-sidecar-v2-app-contract`
- 只消费 core 已验证的 `GrammarAnalysisV2`，不得在 renderer 重做 schema 或 repetition 发现。

## Requirements

- 每个 block 只消费属于该 block 的 phrase/meaning-unit occurrences。
- occurrence override 优先级高于 canonical 字段，但不得修改原 analysis。
- block meaning 由 ordered parts 与 `textBefore` 合成。
- 总览元信息追加 `共用 N 行`；详情头显示“与第 N 段共用 M 行”或“与其他 K 段共用 M 行”。
- `M` 是当前块全部 repetition occurrence 覆盖的 source line 去重数；`K` 是所有重复组中其他块的去重数。
  两个 occurrence 时显示对方段号；三个及以上时显示“与其他 K 段”。
- 只在 block 层级提示；phrase/note/relation 不增加“复用”徽标。
- 既有 preview ownership、active line、overlap、metadata、focus/scroll、responsive layout 不变。

## Acceptance Criteria

- [ ] `ときめきエモーション` v2 fixture 中第 4/8 段显示同一共享语法内容，第 8 段尾部为独立分析。
- [ ] meaning 合成顺序、标点和 override 解析有纯函数测试。
- [ ] 块级共享行数与基准段顺序正确；元数据不参与编号或 repetition 提示。
- [ ] 无逐项“复用”标签，无 v-html，无新增第二份缓存/状态。
- [ ] `pnpm check:renderer`、typecheck、build 通过。
- [ ] 实机在 1920×1030 与 900×700、亮暗主题下完成总览/详情/当前行/试听/布局验收。

## Out of Scope

- 生成器与 core/main 逻辑。
- v1 呈现或迁移。
- 新面板、新路由或第二套 Sidecar 状态。
