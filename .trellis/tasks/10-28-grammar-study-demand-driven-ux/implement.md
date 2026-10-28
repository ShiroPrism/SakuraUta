# 实施计划：段落总览与详情页

## 前置

- [x] 确认本轮替换上一轮连续块流 + 下拉模型，不回滚其他用户改动。
- [x] 重读 `research/paragraph-reader-layout-review.md`、`DESIGN.md`、sidecar contract 和 frontend guidelines。
- [x] 不新增 API / schema / main / preload / core / 路由 / store。

## 1. 投影

- [x] 保留 `partitionGrammarBlocks`、ordinal、overlap、metadata 与 preview range。
- [x] 增加总览行需要的纯展示辅助（首选歌词预览、行数、语法点数）时保持无第二份 truth。
- [x] 删除只服务完整块连续列表/下拉的 API 或静态假设。
- [x] 更新 `grammar-panel.test.mjs` 的纯函数覆盖。

## 2. 总览

- [x] 重构 `GrammarBlockListPanel.vue`：
  - metadata row + learning rows。
  - 单 button 行、紧凑两行内容、右侧 chevron。
  - active 高亮只作用于 row。
  - auto-follow / 1500ms / reduced-motion 保持。
  - emit `select-block`。
- [x] 所有行使用 `min-w-0`、`w-full`、`max-w-full`，列表只允许纵向滚动。
- [x] 歌曲信息不再下拉；每个元数据块都可进入详情的低权重行。

## 3. 详情

- [x] 新建 `GrammarBlockDetailPanel.vue`：
  - fixed header + 单一滚动 body。
  - back、标题、时间、状态、听本段。
  - 原文 / 整段意思并排阅读区；container query 窄宽切换。
  - labels/register、语法结构、语法说明、补充信息直接显示。
  - 所有文本完整换行；无下拉。
- [x] 删除 `GrammarBlockSection.vue`。
- [x] 重构 `GrammarSidecarPanel.vue`：
  - overview/detail 状态机。
  - selectedBlockId（metadata 也允许）。
  - 列表 `v-show` 保留滚动，detail `v-if`。
  - 进入/返回焦点管理。
  - song/analysis/status 重置。
  - 试听所有权只在 detail。
- [x] 通过 `shadowRequestedSegmentStart` + `shadowPlaybackTime` + 共享行解析实现逐行同步：
  - requested 在 metadata 探测前发布，立即显示首句；
  - timeupdate 的 playback time 优先，解析为当前歌词行；
  - 左栏分词、右栏原文 marker 与 phrase active 使用同一行时间口径；
  - cleanup / 失败清除 playback/requested，但已钉住的最后一行保留到整曲播放/切歌。
- [x] 详情按 `activeLearningBlockIds` 自动换段：重叠保持当前块，否则首个 active 学习块；
  滚回顶部但不抢焦点，header 使用 polite live region。

## 4. 文案与视觉

- [x] 页签保持「段落解析」。
- [x] 删除所有语法详情 disclosure 文案和样式。
- [x] active 行不产生大面积粉色区域；当前句 cue 不推动歌词起始边缘。
- [x] 详情阅读区不使用卡片套卡片或内层滚动。
- [x] 给 fixed labels / section headings / phrase kind 增加明确的 token 颜色层级，正文说明降一级。
- [x] header 动态状态放入固定槽，固定「听本段」按钮宽度；歌词行增加始终占位的固定尾部状态列。
- [x] 更新 `change-log/0.57.0.md`。

## 5. 文档与契约

- [x] 更新 sidecar contract 为 overview/detail。
- [x] 更新 `CONTEXT.md` 中「段落解析」定义（若需要）。
- [x] 更新 `research/market-language-learning-ux.md` 的最终交互形态。
- [x] 更新 `implement.jsonl` / `check.jsonl` 引入本轮布局评估。

## 6. 验证

- [x] `pnpm check:renderer`
- [x] `pnpm typecheck`
- [x] `pnpm check:architecture`
- [x] `pnpm --filter @okashi/desktop build`
- [x] `pnpm check:lyrics-grammar`
- [x] `pnpm --filter @okashi/core test`
- [x] `pnpm check:playback-interlude`
- [x] `pnpm check:app-shell`
- [x] `pnpm check:theme-tokens`
- [x] ESLint / Prettier / `git diff --check`
- [x] Impeccable layout detector
- [x] Electron 1920×1030 / 900×700 / 亮暗 / 长文本几何验证
- [x] 键盘返回/进入/试听、播放变化不换块、返回保留位置
- [x] 点击「听本段」后左右两侧逐行同步的静态/单元/Electron 验证
- [x] 固定标题、语法类型与正文的颜色层级截图与静态 token 断言
- [x] 当前段/试听状态与当前句 cue 的零位移几何验证
- [x] 详情跨块自动切换、同块/重叠不切换、焦点不抢的纯函数与 Electron 验证

## 7. 收尾

- [x] 派发 `trellis-check`
- [x] 执行 `trellis-update-spec`
- [x] 检查 diff 仅属于本任务
- [ ] 提交一个独立 commit

## 验证记录

- `pnpm check:renderer`：257 tests / 256 pass，1 个既有 Windows symlink skip。
- `pnpm typecheck`：通过；`pnpm --filter @okashi/desktop build`：通过。
- `pnpm check:architecture`：11/11；`check:lyrics-grammar`：13/13；core：46/46。
- `pnpm check:playback-interlude`：18/18；`check:app-shell -- --cdp`：15/15；theme tokens：4/4。
- ESLint、Prettier、`git diff --check`：通过。
- Impeccable layout detector：`[]`。
- 1920×1030：右栏 706.4px；行 685.6×68px；active 只染所在行；list/detail 无横向滚动。
- 900×700：右栏 388.4px；行 367.6×68px；详情单列；无横向溢出。
- 宽详情两列 346.3px / 283.3px，顶部差 0；窄详情单列 335.6px，source → meaning。
- 500 字符无空格 token 注入 overview/source/meaning/phrase/relation：全部 `overflow-wrap:anywhere`，无横向溢出。
- 返回恢复 `scrollTop=30.4` 并聚焦原行；详情打开第 4 段后播放到第 5 段仍停留第 4 段。
- 试听 pending/success/failure/retry/stop、返回/切页签取消均通过，主音频失败路径不受影响。
- 当前句 cue 位于歌词尾槽，所有歌词行 text 起点一致；metadata 详情无数号与时间/试听。
- Follow-up 定向测试：`grammar-panel` 28/28、`tokenization-sync` 8/8、`shadow-reading` 9/9，共 45/45。
- `pnpm check:renderer`：257 tests / 256 pass，1 个既有 Windows symlink skip；
  `check:app-shell` 静态 5/5、`-- --cdp` 15/15（七页导航有内容、控制台零 error）。
- Electron 逐行同步：第 4 段试听依次跨过 4 个歌词边界，左栏与右栏 `aria-current` 同时从
  「ときめきエモーション」推进到「いつかあなたの隣で」「きらめく星のように」「追いかけるだけの」；
  拦截并挂起 metadata 时也能先在「准备试听」阶段显示首句。
- 状态槽零位移：当前段→试听中时 heading top `140.6875`、header 高度 `64`、
  状态槽 left `1315.2` / width `76`、听本段按钮 width `88` 全部不变。
- 当前句 cue 零位移：同一详情前 4 行歌词 text left 均为 `823.2`，当前行与普通行一致。
- 详情自动跟随：CDP 从第 7 段详情把播放头拨到 13.4s，详情自动切到第 2 段，
  `scrollTop=0`；切换后焦点仍停在按钮，不抢键盘焦点。另有纯函数覆盖“选中块仍 active
  时保持、重叠块不切换、metadata 不作为目标”。
- 行高稳定性根因：当前行此前动态 `font-medium` 且 cue 格继承 28px 行高，使当前行
  height 从 28 撑到 32；现固定 400 字重、`items-center` 与 16px cue 行盒。跨行切换前后
  前 4 行 top `230.09 / 264.09 / 298.09 / 332.09` 与 height `28` 全部不变。
- Electron 宽布局（1536×824 页面 / 1920×1030 物理）：详情宽 706.4px，两列 346.3px + 283.3px，
  顶边差 0，`scrollWidth == clientWidth`。
- Electron 窄布局（900×700）：详情宽 388.4px，阅读区 335.6px 单列，meaning 位于 source 下方，
  详情滚动区 `scrollWidth == clientWidth == 368`。
- 亮色层级：五个固定标题 `rgb(199,30,96)`；phrase chip 32×20、alpha 0.08；标题 / chip / 主文 /
  解释对比度 5.55 / 4.96 / 17.72 / 7.73:1。
- 暗色层级：五个固定标题 `rgb(240,106,156)`；phrase chip 32×20、alpha 0.12；标题 / chip / 主文 /
  解释对比度 6.11 / 5.51 / 16.12 / 6.91:1；亮暗宽窄截图均目视确认层级无反转。

## 风险文件

- `GrammarSidecarPanel.vue`
- `GrammarBlockListPanel.vue`
- `GrammarBlockDetailPanel.vue`
- `GrammarBlockSection.vue`（删除）
- `grammarPanel.ts`
- `grammar-panel.test.mjs`
- `NowPlayingOverlay.vue`
- `change-log/0.57.0.md`
