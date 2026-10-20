# 移除五十音页面功能

## Goal

把桌面端的「五十音」页面整体移除：它对本项目是**非必要的多余功能**——维护成本（一条只为它存在的独立播放链路、全仓唯一的 accordion 组件族、专属测试与多处必须同步的文档约束）远高于它提供的价值，且它的能力（按读音浏览词表）与「歌词统计」共享同一份数据（`/api/word-stats`），只是换了一个浏览轴。

本次移除同时收敛它带出来的架构面：**第二个影子播放实例**（`useGojuuonLinePlayback`）与插曲机制的**第四条 lane**（四路 → 三路）。删页面不删这条链路等于留下一整条死代码 + 让多份文档对一个不存在的页面继续做解释。

## Background

已确认事实（证据见 `research/survey-remove-gojuuon.md`，含逐处 file:line）：

- **页面本体**：`views/GojuuonView.vue`、`components/gojuuon/*`（`KanaTile` / `GojuuonWordPanel` / `GojuuonWordItem`）、`data/gojuuon.ts`、`shared/types/gojuuon.ts`、`composables/useGojuuon.ts`，加路由项 / 侧栏项 / `ViewId` / `PAGE_TITLES` / 绑定表 case。
- **播放链路**：`composables/useGojuuonLinePlayback.ts` 是 `useShadowReading` 的**第二个实例**（本仓仅此两处实例化），同时是 `usePlaybackInterlude` 的第四条 lane（`id: 'gojuuon'`）。它的 `pauseGojuuonLine` / `resumeGojuuonLine` 只有组合根在用（ADR-0034 已知债 3 已记录）。
- **零后端影响**：该页只消费 `/api/word-stats`、`/api/search`、`/api/song-lines`、`/api/audio-file`，四个端点全部另有消费者。**不碰 schema、不改 HTTP 契约、不需重建索引。**
- **零偏好影响**：无任何 localStorage 键与该页相关。
- **陈旧导航自愈**：`router.ts` 的 `isKnownViewPath` 用 `SIDEBAR_ITEMS` 当白名单，存储里的 `{hash:'/gojuuon'}` 与旧格式 `{currentView:'gojuuon'}` 都会被拒 → 不种 URL → `/` → `/search`；未知 hash 兜底同样落 `/search`。**不需要迁移代码。**
- **孤儿资源**：`components/ui/accordion/*` 全仓唯一使用点就是五十音词卡；`DESIGN.md §6 例外 5` 与 `App.vue` 的 `[data-slot='accordion-content']` 覆写（含 reduced-motion 分支）都指向它。
- **文档化不变量**：`.trellis/spec/frontend/index.md` 与 ADR-0026/0034/0040 均以「四路 / 三路音频 / 两路影子」表述；`apps/desktop/AGENTS.md` 有整条「五十音取数面」条款。
- **实机探针**：`scripts/probe-34/35/36` 三处引用该页（其中 probe-35 的 AC6 整块就是「`#/gojuuon` 全页过渡扫描」，靠它点开手风琴来扫全页过渡）。

## Requirements

- **R1 页面移除**：删除五十音页面本体（View / 组件 / 静态数据 / 类型 / composable）及其入口（侧栏项、路由、`ViewId`、`PAGE_TITLES`、`useViewBindings` 的 case 与 context 字段）。
- **R2 播放链路移除**：删除 `useGojuuonLinePlayback`，并清除它在组合根的三处接线（两处 `stopOtherPlayback`、一处插曲 lane）；插曲 lane 收敛为三路（`audio` / `shadow` / `video`）。
- **R3 不引入替代实现**：不为被删的浏览能力新增页面、参数或 HTTP 端点。将来若要恢复「按读音浏览」，落点是「歌词统计」上的一个浏览模式，不是恢复整页（本次不做）。
- **R4 孤儿资源清理**：删除 `components/ui/accordion/*`（删除后全仓零引用），删除 `DESIGN.md §6 例外 5` 与 `App.vue` 的两处 `[data-slot='accordion-content']` 覆写。`tw-animate-css` **依赖保留**（dialog / select / dropdown 仍用 `animate-in` 等）。
- **R5 门禁脚本同步**：`tests/check-app-shell.mjs`、`tests/check-prototype-pages-removed.mjs`、`tests/check-playback-interlude.mjs`、`tests/check-packaged-desktop.mjs`（版本字面量）、`apps/desktop/tests/corpus-revision.test.mts` 全部同步；删除 `apps/desktop/tests/gojuuon-audio-only.test.mjs`。
- **R6 死符号登记**：把五十音符号登记进 `check-prototype-pages-removed.mjs` 的 `DEAD_SYMBOLS`（沿用该文件的 `sym(...)` 片段化约定与「自证对拍」纪律），使同类页面不能悄悄长回来。
- **R7 派生缓存覆盖面不缩小**：`corpus-revision.test.mts` 的场景 7（原「五十音单词全集按版本作废」）改写为 `useTokenization`（`tokensCache` 按版本清空），保住「多个派生消费者各自订阅 `onCorpusChanged`」这条覆盖面。
- **R8 实机探针同步**：`probe-35` 删除整块 AC6（gojuuon 专属）；`probe-36` 的 `ROUTES` 去掉 `/gojuuon`；`probe-34` 的 `EXPECTED_SIDEBAR` 更新为移除后的真值，并把 `#/gojuuon` 加进它的陈旧导航夹具（让「陈旧 hash 自愈」这条被断言覆盖）。
- **R9 文档一致性**：改 `CONTEXT.md`、`docs/glossary.md`、`DESIGN.md`、`apps/desktop/AGENTS.md`、`.trellis/spec/frontend/{index,hook-guidelines,directory-structure}.md`；冻结历史（`change-log/*`、`.trellis/tasks/archive/**`、`docs/architecture-audit-2026-09-29.md`）**不动**。
- **R10 决策留痕**：新增 ADR-0048 记录本次移除（含「lane 四 → 三」这一已文档化不变量的变化）；按本仓「冻结正文、只追加修订注记」纪律，在 ADR-0026 / 0034 / 0040 各追加一段注记。
- **R11 版本与 change-log**：root 与 `apps/desktop/package.json` 同步到 `0.52.0`，新增 `change-log/0.52.0.md`（ADR-0047 的单一来源纪律）。
- **R12 不做的事**：不改最小窗口尺寸（900×700 的历史理由之一是五十音左栏 420px，本次不调，见 Out of Scope）；不改 `packages/*`；不迁移旧 localStorage；不新增 ADR 之外的抽象。

## Acceptance Criteria

- [ ] **AC1 侧栏/路由/类型三方同源且恰为 7 项**：`SIDEBAR_ITEMS` 的 id 与 label 序列为 `search,library,folders,playlists,word-stats,tokenize,settings` / `搜词,歌曲,文件夹,在线歌单,歌词统计,分词,设置`；路由 name 集合与 `ViewId` 集合逐位相等。`pnpm check:app-shell` 与 `pnpm check:prototype-pages` 全绿。
- [ ] **AC2 五十音符号在「会执行的面」零命中**：`GojuuonView` / `GojuuonWord*` / `useGojuuon` / `useGojuuonLinePlayback` / `GOJUUON_GRID` / `Grid3x3` / 路由名与 `ViewId` 的 `'gojuuon'` 在 `apps/`、`packages/`、`tests/`、`scripts/` 零命中，且 **`scripts/probe-34` 的陈旧导航夹具是例外**（它必须真的发 `#/gojuuon` 才能证明自愈，故用 `['goju','uon'].join('')` 拼出、字面量不入源码）。
  ⚠️ **活跃文档改为「本次触及的文档零命中」**：`CONTEXT.md`、`DESIGN.md`、`docs/glossary.md`、`apps/desktop/AGENTS.md`、`.trellis/spec/frontend/*` 零命中；但**其余 ADR 的冻结正文保留历史提及**（0018 / 0021 / 0022 / 0023 / 0027 / 0029 / 0033 / 0036 / 0039 / 0042）—— 本仓纪律是「正文一字不改、只在必要时追加修订注记」，只有真正描述**不变量**的 0026 / 0034 / 0040 补了注记。把「活跃文档零命中」当判据会迫使改写历史正文，与纪律冲突。
- [ ] **AC3 插曲 lane 恰为三路**：`pnpm check:playback-interlude` 全绿（夹具 `audio` / `shadow` / `video`）；「打开弹窗只暂停正在响的那一路、其余两路一个都不碰」断言在。
- [ ] **AC4 互斥语义无回归**：全局起播打断影子与视频；影子起播暂停全局并静默视频；视频起播暂停全局并静默影子（组合根三处 `stopOtherPlayback` 逐格显式，无「顺带覆盖」）。全仓文档中无「四路 / 两路影子 / 影子二」残留表述。
- [ ] **AC5 影子播放不回归**：`useShadowReading` 退为单实例后 `apps/desktop/tests/shadow-reading.test.mjs` 全绿（探测段 / 提交段次序、同 key 取消、句尾自停、音量注入语义不变）；其 `stopOtherPlayback` 选项保留（现仅用于静默视频）。
- [ ] **AC6 派生缓存覆盖面不缩小**：`pnpm check:corpus-revision` 全绿，且断言「`useTokenization` 的 `tokensCache` 在同曲库命中缓存、版本前进后必须重新请求」。
- [ ] **AC7 孤儿资源清理完成**：`components/ui/accordion/**` 已删且全仓零引用；`DESIGN.md` 无「例外 5」；`App.vue` 无 `[data-slot='accordion-content']` 覆写（含 reduced-motion 分支）；`tw-animate-css` 仍在 `apps/desktop/package.json` 依赖里。
- [ ] **AC8 文档一致**：`CONTEXT.md` 无「五十音与假名」节、无「开头匹配 / 包含匹配」；其产品描述、派生数据、单词、读音、插曲作用范围五处引用已改写；`docs/glossary.md` 的「派生缓存失效」条目不再点名 `useGojuuon`；`apps/desktop/AGENTS.md` 的「五十音取数面」整条已删、其余三处已改写；三份 spec 已改写。
- [ ] **AC9 决策留痕**：`docs/adr/0048-*.md` 存在（记录移除理由、lane 四 → 三、被删能力与「将来恢复的落点」）；ADR-0026 / 0034 / 0040 各有一段修订注记，且三份正文未被改写。
- [ ] **AC10 构建与门禁全绿**：`pnpm check:architecture` 全过、`pnpm typecheck` 全过、`pnpm check:renderer` 全过、`pnpm --filter @okashi/desktop build` 成功。
- [ ] **AC11 实机验收**：dev 实例上启动 / 搜索 / 点击命中播放 / 歌词联动正常；侧栏 7 项且无「五十音」；七个页面逐个切换控制台零 error（`pnpm check:app-shell -- --cdp`）；陈旧 `#/gojuuon` 与旧格式存储值都自愈到 `#/search`。
- [ ] **AC12 版本与 change-log**：root 与 `apps/desktop/package.json` 均为 `0.52.0`；`change-log/0.52.0.md` 存在并记录删除项与验证结果；`tests/check-packaged-desktop.mjs` 的期望版本同步为 `0.52.0`。

## Out of Scope

- 不新增任何替代浏览面（R3）。
- 不调整最小窗口尺寸 / 布局约束（原 `w-[420px]` 左栏随页一起消失，但 900×700 的下限本身不在本次决策范围）。
- 不改 `packages/*`、不改 schema、不触发重建索引。
- 不为旧 `#/gojuuon` 写迁移或重定向代码（白名单自愈已覆盖）。
- 不清理冻结历史里的引用（change-log / 任务归档 / 架构审计文档）。

## Key Decisions

1. **连播放链路一起删**（不是只删 UI）：保留即死代码，且会迫使文档继续解释一个不存在的页面。
2. **不写替代实现**：被删的是一个浏览轴，不是一份数据；数据仍在 `/api/word-stats`。
3. **写 ADR-0048**：难回退 + 未来读者会问「为什么删了日语学习页」+ 有真实取舍（学习功能 vs 维护面），三条判据都成立。
4. **顺手修复 `probe-34` 的既有陈旧断言**：它的 `EXPECTED_SIDEBAR` 自 0.40/0.41 起就已经与真值不符（缺「在线歌单」），本次一并纠正。
5. **不写 ADR-0021 修订注记**：该 ADR 的路由表早已随首页 / 导入 / 歌单详情移除而陈旧，历次移除均未补注记，本次沿用先例（避免只补一条制造「只有这条被特别标注」的错觉）。

## Open Questions

（无阻塞项。技术取舍见 `design.md`。）
