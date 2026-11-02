# 考古：reka-ui 组件复用规则是否曾存在并被删除

> 调查时间：2026-11-02。结论优先，证据在后。

## 结论

**「优先复用 reka-ui 组件」这条规则从未在 AGENTS.md / spec 中存在过。** 对全部 refs（含 `refs/agents/*`、`refs/codex/*`）、239 个不可达 commit 的 blob 级扫描，以及对被 gitignore 的 agent 目录（`.workbuddy/memory`、`.agents`、`.codex`、`.trae`、`.qoder`、`.github/skills`）的检索，均未发现 `reka-ui` / `radix-vue` / 「优先复用」/「自定义样式」/「不要自己写」相关的 agent 或前端规则。

现存的是另一条更弱的规则，且**一直活着**：

- `apps/desktop/AGENTS.md:53`：`UI 组件优先使用现有 \`shadcn-vue\` 组件；仅在没有合适组件或确有定制需求时自行实现。`
- 引入 commit：`685839e`（2026-08-28，whitehair-failure，docs: 0.11.0 变更日志——设计系统克制化 + 播放栏补全 + 播放队列面板）；commit body 写明「apps/desktop/AGENTS.md：补充 shadcn-vue 组件优先规则」。
- `change-log/0.11.0.md:50` 有记录；此后到 HEAD 逐字未变，只是被周边编辑挪过位置。

## 真正消失的是什么

1. `DESIGN.md` 的 `## 7. 组件规范` 被 `03a0697`（2026-10-28 22:06，「docs(impeccable): migrate product and design schemas」）整节删除——这是**刻意的结构迁移**（-560 / +354 行），不是规则意外丢失。该节里唯一的 UI 库规则是「聚焦保持 2px --ok-brand 焦点环（shadcn 原语）」，与 reka-ui 无关。
2. `DESIGN.md` 中唯一与 reka-ui 直接相关的准则行（`--reka-accordion-content-height` 测量值）随五十音页面删除（`7a856c8`，0.52.0，ADR-0048）一起移除，accordion 组件目录同时删除。
3. 现存最新的 reka-ui 说明是 `DESIGN.md:143`（`b7dda54`，2026-11-02，0.60.0）：「Dialog / Modal. 复用 `components/ui/dialog`（reka-ui 封装）」。

## 当前代码事实

- `apps/desktop/package.json:45`：`"reka-ui": "^2.10.3"`（直接运行时依赖）。
- 23 个文件从 `reka-ui` 导入，全部位于 `apps/desktop/src/renderer/components/ui/`：badge、button、dialog（9 个文件）、scroll-area（2）、select（5）、separator、tabs（4）。
- `apps/desktop/components.json` 是 shadcn-vue 配置（`"style": "new-york"`），配套 `class-variance-authority` / `clsx` / `tailwind-merge`。
- `components/ui/` 共 34 个 `.vue`，覆盖 10 类原语；领域组件为手写 + Tailwind。
- 没有 `radix-vue`、Headless UI、Vuetify、Element、PrimeVue 等第二 UI 库。
- `reka-ui` 在三份 AGENTS.md、`.trellis/spec/**`、`.github/**` 中**零提及**。

## 对本次任务的含义

- 不存在「恢复丢失原文」的动作；正确做法是**补强并契约化**：明确 `components/ui/*` 是 shadcn-vue → reka-ui 封装，交互控件先复用/组合现有原语、用 Tailwind/CVA 扩展样式，无合适原语再自建。
- 用户记忆中的「规则消失」更可能对应 `DESIGN.md §7 组件规范` 被 impeccable 迁移重写，而非某条 AGENTS 规则被删。
- 是否从历史恢复 `DESIGN.md §7` 的旧内容需要用户决策：它是被刻意重写的，直接恢复会与现行 impeccable schema 冲突。
