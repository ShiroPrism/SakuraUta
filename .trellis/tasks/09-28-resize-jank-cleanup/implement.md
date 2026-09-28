# 执行计划 — 残余抖动收口 + 最小尺寸取证

> `[GATE]` = 必须停下看证据再继续。每阶段有验证命令与回滚点。

## 阶段 0 · 前置

- [ ] 确认实机通道：`node scripts/cdp-eval.mjs --list`；不通则请用户在交互式终端跑 `pnpm dev:desktop`（沙箱内不起 Electron）。playwright_electron MCP 的可用性在阶段 6 验证。
- [ ] 基线记录：`grep -rn "transition-all" apps/desktop/src` ⇒ 应恰好 2 处（`ui/button/index.ts:7`、`ui/accordion/AccordionTrigger.vue:21`）。

**回滚点 R0**：无改动。

## 阶段 1 · R2/R4：transition-all 收窄 + 文档收口（先做低风险的）

- [ ] `ui/button/index.ts:7`：`transition-all` → `transition-[color,background-color,border-color,box-shadow]`
- [ ] `ui/accordion/AccordionTrigger.vue:21`：`transition-all` → `transition-colors`；`:29` chevron `duration-200` → `duration-[var(--ok-motion-base)]`
- [ ] `DESIGN.md §6` 例外 1 扩写（track height+margin-top、thumb width+height）+ 登记 `TokenizerDictionaryPanel` 进度 width 为例外 1 使用点
- [ ] `grep -rn "transition-all" apps/desktop/src` ⇒ 空（AC1）

**验证**：`pnpm lint`；实机看 Button hover/press 与手风琴 trigger hover 视觉无变化。
**回滚点 R1**：`git checkout --` 三个文件。

## 阶段 2 · R3：AccordionContent 入契约

- [ ] `App.vue` 全局 style 加 accordion-content 覆写：`animation-duration: var(--ok-motion-base)` + reduced-motion `animation: none`（选择器按实际 DOM 核对 `data-slot`）
- [ ] `DESIGN.md §6` 新增**例外 5（手风琴内容开合）**，与例外 2 分开写、判据独立

**验证**：实机五十音页展开/收起：动画时长 ≈200ms；系统开「减少动态效果」后无动画（DevTools `Emulation.setEmulatedMedia` reduced-motion 亦可）。
**回滚点 R2**：单文件撤除。

## 阶段 3 · R1：四条链路合帧（逐条改、逐条验，不许一把梭）

顺序（风险从低到高）：
1. [ ] `useLyricsTimeline.ts:384`：resize → rAF 合帧调 `recalculateLyricEdgeSpacers`（内部先读后写已成立，只加调度层；卸载时 cancel）
2. [ ] `VideoPlaybackPanel.vue:454-460`：RO → rAF 合帧；`centerRow` 的 nextTick 保留
3. [ ] `SongListPanel.vue:375-381`：RO → rAF 合帧 + 「值未变不写」
4. [ ] `SearchInputHistoryPanel.vue:147-191,211-217`：重写为「一次测量、纯计算、一次写」+ rAF 合帧 ⚠️ 算法形态改变，[GATE] 等价性实测（改前先记录若干窗口宽度下的 `collapsedVisibleCount` 终值作对照）

**验证（每条改完即跑）**：
```bash
pnpm lint && pnpm --filter @okashi/desktop build
```
- [ ] `[GATE]` 实机（阶段 6 通道）逐条走 AC3 ①–④：歌词 spacer/首屏定位、视频行居中、歌曲列表虚拟窗口、历史面板条数。
**回滚点 R3**：四个文件各自独立 `git checkout --`。

## 阶段 4 · R5：probe-35 扩展 + 对拍

- [ ] `scripts/probe-35-window-resize.mjs` 增加 `#/gojuuon` 全页扫描断言（transition-all / 视口驱动宽度过渡 = 0）
- [ ] `pnpm probe:window-resize` 全绿
- [ ] `[GATE]` 对拍：临时把 `AccordionTrigger` 的 `transition-all` 放回 → 新断言变红 → 撤除（AC6）

**回滚点 R4**：探针是单文件改动。

## 阶段 5 · R6/R7：probe-36 最小尺寸

- [ ] 新建 `scripts/probe-36-min-window-size.mjs`（按 `research/min-size-inherited.md` §3；`dontSetVisibleSize:true` 不可省；空库容忍）；根 `package.json` 加 `probe:min-window-size`
- [ ] `pnpm probe:min-window-size` 跑全量扫描
- [ ] `[GATE]` 结果分流：
  - 全绿 ⇒ 在任务目录写「未复现」记录，本子范围收口，**不改任何布局**；
  - 判红 ⇒ 定位机制 M1–M5 + 文件行号；视觉降级手段**先向用户请示**，纯 bug（M5 类）可直接修；修后复跑转绿（AC8）。
- [ ] 假阳性三查（AC9）

**回滚点 R5**：探针新增文件删除即可；若有布局修复，独立 commit。

## 阶段 6 · 实机走查（用户指定 playwright_electron MCP）

- [ ] 连接 MCP（或 CDP 9222 备用），窗口置前台（遮挡时不产帧，缓动不推进——不要据此下结论）
- [ ] AC4：连续变宽/变窄，`AccordionTrigger` rect.width 与父容器同帧（差 ≤1px）；展开/收起动画在、走 token
- [ ] AC3 ①–④ 全项 + 控制台零错误（AC7）
- [ ] 侧栏收起/展开、最大化/还原、全屏进出各过一遍：0.35.0 行为零回归

## 阶段 7 · 收口

- [ ] `pnpm probe:window-resize`、`pnpm probe:min-window-size`、`pnpm lint`、`pnpm --filter @okashi/desktop build` 全绿
- [ ] 写 `change-log/0.35.1.md`（或 `0.36.0.md`，按 prd Notes 的版本判据）：结论先行 / 修法 / 验证表 / 影响面与回滚
- [ ] `DESIGN.md` 失效陈述扫描（例外 1 扩写、例外 5 新增后通读 §6）
- [ ] 交 `trellis-check` 子代理复核
- [ ] 提醒：**不需要** `pnpm dev:cli -- rebuild`（不碰索引/分词/schema）

## 完成判据

- [ ] AC1–AC9 全部有结论（通过 / 按证据否决并写明 / 登记待用户裁定）
- [ ] 无新增常驻 timer / 轮询；rAF 均成对 cancel
- [ ] `grep transition-all` = 空；`DESIGN.md §6` 无未登记布局过渡
