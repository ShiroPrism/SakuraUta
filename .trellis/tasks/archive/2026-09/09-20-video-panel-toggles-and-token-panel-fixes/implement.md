# implement.md：执行计划

> 需求 `prd.md`，设计 `design.md`。**未过 review gate 前不得开工**。

## 阶段 0 · 开工前确认（一次性）

1. `python ./.trellis/scripts/task.py current` 确认活动任务。
2. `git status --porcelain` 干净（工作区可能缺受控文件而报干净 —— 核对 ` D` 条目，需要时 `git restore --source=HEAD --worktree -- .`）。
3. 记下当前 `change-log` 最高版本 = **0.31.0** → 本次写 **0.32.0**。

---

## 阶段 1 · 纯函数层（`packages/jp-nlp`）—— 回滚点 B

**为什么先做这里**：包间运行时解析走 **dist**（`MEMORY.md` 硬约束），下游要拿到新导出必须先 `pnpm build`。先落这一层可以让后面所有服务端改动一次编译过。

- [ ] 1.1 `packages/jp-nlp/src/romaji.ts` 新增 `buildPerTokenRomajiText(tokens: DisplayToken[]): string | undefined`，按 `design.md` D4 的伪码实现；补 JSDoc（写明**与 `formatKanaAsSpacedRomaji` 是两条刻意不同的口径，ADR-0033**）。
- [ ] 1.2 `packages/jp-nlp/src/index.ts` 导出该函数（挨着 `formatKanaAsSpacedRomaji` / `buildRomajiText`）。
- [ ] 1.3 给 `formatKanaAsSpacedRomaji` 补一句注释：服务**滚动歌词**的逐假名单位口径（ADR-0033），不要顺手改它。
- [ ] 1.4 **直测**（tsx 跑纯函数，不进 Electron）：

  ```bash
  node node_modules/tsx/dist/cli.mjs -e "
  import { buildPerTokenRomajiText } from './packages/jp-nlp/src/romaji.ts';
  ..."
  ```
  - `[{surface:'心配',reading:'シンパイ'},{surface:'し',reading:'シ'},{surface:'て',reading:'テ'}]` → `'shinpai shi te'`
  - `[{surface:'がっこう',reading:'ガッコウ'}]` → `'gakkou'`
  - `[{surface:'ー',reading:'ー'}]`、`[{surface:'、',reading:'、'}]` → `undefined`（全部被跳过）
  - `[{surface:'hello'}]` → `'hello'`（无 reading 的拉丁词保留）
  - `[{surface:'食べる'}]`（无 reading）→ 不为 `undefined`（词形兜底仍能转出）
- [ ] 1.5 `pnpm build` → 断言 `packages/jp-nlp/dist/romaji.js` 里有新函数、`dist/index.js` 有导出。

**验证命令**：`pnpm build` + 1.4 的直测输出。
**回滚点 B**：`git checkout -- packages/jp-nlp/`（回滚后需重跑 `pnpm build`）。

---

## 阶段 2 · 服务端两处（`apps/desktop/src/main`）—— 回滚点 C

- [ ] 2.1 `services/fileResolver.ts` 新增并导出 `pickTranslationTextAtTime(entries, time, tolerance = 0.05)`（放 `buildLyricsEntries` 附近，JSDoc 写明它只做查表、分组口径归 `buildLyricsEntries`）。
- [ ] 2.2 `services/songLibraryService.ts` 的 `handleLineTokens`：
  - ⚠️ **实施时修正**：判媒体类型**不**在 SQL 里加 `media_kind` 列，而是复用 `fileResolver.resolveSongMediaKind(dbPath, songId)`（本次从私有改为导出）。理由见 `design.md` D5：`media_kind` 是后加列，仓内约定"每次读都过列存在性守卫"，直查列会让旧库缺列的兜底漏一处、并让 `/api/line-tokens` 在旧库上抛错；复用还保证与 `readLyricsMetadataFile` 内部的判别器同源。
  - 视频分支 → `readLyricsMetadataFile(currentDbPath, songId)` + `pickTranslationTextAtTime(...)`；
  - 音频分支 → 维持 `translationRow?.raw_text`；
- [ ] 2.3 同文件：`handleLineTokens` 的 `romajiText` 改调 `buildPerTokenRomajiText(displayTokens)`（去掉多余的 `await`）；`import` 从 `formatKanaAsSpacedRomaji` 换成新函数（注意 `buildRomajiTextWithFallback` 仍要用 `formatKanaAsSpacedRomaji`，**不能**一并删 import）。
- [ ] 2.4 给 `buildRomajiTextWithFallback` 补注释：只服务 `/api/song-lines`（滚动歌词的罗马音行）。
- [ ] 2.5 **直测**（沿用 `outputs/verify-ac2.mts` 的手法，`initializeServices()` 后直接调生产函数）：
  - `handleLineTokens(<video songId>, 31.34)` → `translationText === '都已经中午了啊…'`（与 `resource/[SweetSub&VCB-Studio]…chs.ass` 的 `Text - CN` 该行逐字一致）；
  - 同一响应里 `romajiText` 形如 `mou hiru ka …`（按分词分段），且**不含** `、` 之类的标点；
  - `handleSongLines(<audio songId>)` 的 `romajiText` **仍为逐假名单位**（与改动前比对，逐字一致）；
  - `handleLineTokens(<audio songId>, t)` 的 `translationText` 与改动前**逐字一致**（音频零变化）。

**验证命令**：`pnpm build` → `pnpm typecheck` → `node node_modules/tsx/dist/cli.mjs outputs/verify-*.mts`。
**回滚点 C**：`git checkout -- apps/desktop/src/main/services/songLibraryService.ts apps/desktop/src/main/services/fileResolver.ts`。

---

## 阶段 3 · 渲染层状态与绑定 —— 回滚点 D

- [ ] 3.1 `composables/useLyricsDisplay.ts`：加 `showSubtitleTranslation = ref(true)` / `toggleSubtitleTranslation()`、`showTokenSentenceBox = ref(true)` / `toggleTokenSentenceBox()`；加入 return。⚠️ `toggleSubtitleTranslation` **不写**互斥分支。
- [ ] 3.2 `composables/useUiPreferences.ts` 五处同步（`design.md` D1）：`StoredUiSettings` / `Options` / `persist` / `restore`（用 `!== false` 的默认 true 写法）/ `watch` 数组。
- [ ] 3.3 `types/ui.ts` 的 `VideoPanelBinding` 加 `showTranslation: boolean` + `toggleTranslation: () => void`。
- [ ] 3.4 `App.vue` **两处**：① `nowPlayingVideoPanel` computed（`:890-909`）加 `showTranslation` / `toggleTranslation`；② 模板上给 `NowPlayingOverlay` 加 `:show-subtitle-translation` / `:toggle-subtitle-translation` 与 `:show-token-sentence-box` / `:toggle-token-sentence-box` 四个绑定。
- [ ] 3.5 `components/NowPlayingOverlay.vue`：Props 加 4 个字段；`VideoPlaybackPanel v-bind="videoPanel"` 走 `videoPanel` 对象（无需改模板）；给 `TokenizationPanel` 加 `:show-sentence-box` / `:toggle-sentence-box`。
- [ ] 3.6 `composables/useViewBindings.ts` 的 `buildHitVideoPanelBinding()`（`:146-172`）：补 `showTranslation: lyrics.showSubtitleTranslation.value` + `toggleTranslation: lyrics.toggleSubtitleTranslation`。⚠️ 它是 `VideoPanelBinding` 的**第二份投影**（`App.vue` 的 `nowPlayingVideoPanel` 是第一份），**漏这里就是 AC4 直接挂掉**。
- [ ] 3.7 `pnpm build` → `pnpm typecheck`（此时 `.vue` 的 props 不匹配**不会**被 typecheck 拦住，靠下一步实机）。

**验证命令**：`pnpm build` → `pnpm --filter @okashi/desktop build` → `pnpm typecheck`。

---

## 阶段 4 · 组件模板 —— 回滚点 A（禁选）/ D（开关）

- [ ] 4.1 **R2 禁选**：`LyricsDisplayPanel.vue:22` 滚动容器加 `select-none`；`VideoPlaybackPanel.vue:66` 滚动容器加 `select-none`。⚠️ **不要**给视频字幕容器加 `@contextmenu.prevent`。→ **回滚点 A**
- [ ] 4.2 **R1 视频翻译开关**：`VideoPlaybackPanel.vue` 根加 `relative`；`interface Props` 加两个字段（与 `types/ui.ts` 成对）；末尾加浮层按钮块（渲染条件 `!isLoading && !error && !videoError && entries.length > 0`）；译文 span 改 `v-if="showTranslation && entry.translationText"`。
- [ ] 4.3 **R1 注释留痕**：改写 `VideoPlaybackPanel.vue:8-15` 头注释第 2 点 —— 从"不做工具栏"改为"不做注音/罗马音与多选/复制；只保留一枚译文开关"，并指向 ADR-0033。
- [ ] 4.4 **R5 分词面板控件**：`TokenizationPanel.vue` 在状态分支链**之前**插入居中工具条（`flex flex-none items-center justify-center pb-2` + 一枚 pill「原句」带 `title`）；`interface Props` 加 `showSentenceBox` / `toggleSentenceBox`；「当前行卡片」（`:21-37`）加 `v-if="showSentenceBox"`。
  ⚠️ **本步已被阶段 6 取代**（pill → 居中文本控件、`v-if` → 保持挂载 + 折叠动效）。照阶段 6 执行，4.4 只保留"控件在状态分支链之外"与两个 props 这两条不变的部分。
- [ ] 4.5 `pnpm build` → `pnpm --filter @okashi/desktop build` → `pnpm typecheck`。
- [ ] 4.6 **实机验收 AC1–AC11**（见下）。⚠️ 沙箱内 Electron 起不来 → 请用户在交互式终端跑 `pnpm dev:desktop`，我接 CDP 9222 接管；验证视频时**必须去掉 `--disable-gpu`**。

**回滚点 A**：`git checkout -- .../LyricsDisplayPanel.vue` 的两行 class（或只 revert 4.1 那一行）。

---

## 阶段 5 · 文档（与代码同一次提交）

- [ ] 5.1 新建 `docs/adr/0033-per-token-romaji-and-subtitle-translation-display.md`（三条决策 + 代价 + 交叉引用 ADR-0018/0029/0032）。
- [ ] 5.2 `docs/adr/0029-subtitle-ingestion-policy.md` §4 下补注记（**不改原文**）。
- [ ] 5.3 `CONTEXT.md` 新增「字幕列表（Subtitle List）」「滚动歌词（Scrolling Lyrics）」两个术语（放「歌词与播放」/「媒体与字幕」小节，含 `_Avoid_`）。
- [ ] 5.4 `docs/glossary.md` 重写 Romaji 一条（两种口径 + 各自的服务面）。
- [ ] 5.5 新建 `change-log/0.32.0.md`：五条改动 + 结论先行 + 改动清单（按层）+ **升级注意**（罗马音分段口径变化 / 译文开关默认值 / 无需重建索引）。
- [ ] 5.6 `AGENTS.md` 的「验证要求」加一条：改**句级罗马音口径**时至少回归「分词面板按分词、滚动歌词按假名单位」两条口径各自不变形。

---

---

## 阶段 6 · 控件改造与开合动效（追加，取代 4.4 的形态）

见 `design.md` D6 + D9；契约修订见 `DESIGN.md` §6 例外 2。

- [ ] 6.1 **移除 pill**，改为**居中文本控件**：
  - 工具条改为 `flex flex-none items-center justify-center pb-2`；
  - 控件：`<button type="button">`，`inline-flex items-center gap-1`，`text-xs` + `text-[var(--ok-text-secondary)]`，`transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)]`，hover `hover:text-[var(--ok-brand-text)]`；**无边框、无底色、无圆角底**；
  - 文案：`{{ showSentenceBox ? '隐藏原句' : '查看原句' }}`；
  - 左侧 `ChevronDown`（`@lucide/vue`，`h-3.5 w-3.5`），`:class="showSentenceBox ? 'rotate-180' : 'rotate-0'"`，`transition-transform duration-[var(--ok-motion-base)] ease-[var(--ok-ease)]`，`aria-hidden="true"`；
  - 可访问性：`aria-expanded="showSentenceBox"` + `aria-controls="ok-token-sentence-card"`；**去掉 `title`**（文案已自述动作）；
  - 键盘焦点可见：`focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--ok-brand-muted)]`（用既有 token，别新增）。
    ⚠️ **实施时改用仓库既有写法**：`focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ok-brand)]` —— 与 `DESIGN.md` §7 输入/按钮的「2px `--ok-brand` 焦点环」及仓内另 3 处按钮一致（`BottomPlayerBar` / `SongListPanel` ×2）。上面的 ring-1 + `--ok-brand-muted` 是初稿写错的值。
- [ ] 6.2 **卡片改为保持挂载 + 折叠包裹**（删掉 `v-if="showSentenceBox"`）：
  ```
  <div class="ok-sentence-collapse" :class="{ 'is-collapsed': !showSentenceBox }" :aria-hidden="!showSentenceBox">
    <div class="ok-sentence-collapse-inner">
      <div id="ok-token-sentence-card" class="mb-5 rounded-[10px] …">…</div>
    </div>
  </div>
  ```
- [ ] 6.3 **scoped 样式**（按 `design.md` D9 的 CSS；加注释说明这是 `DESIGN.md` §6 例外 2 的唯一使用点）：
  ```css
  .ok-sentence-collapse {
    display: grid;
    grid-template-rows: 1fr;
    transition: grid-template-rows var(--ok-motion-base) var(--ok-ease);
  }
  .ok-sentence-collapse.is-collapsed { grid-template-rows: 0fr; }
  .ok-sentence-collapse-inner { min-height: 0; overflow: hidden; }
  ```
  ⚠️ **不要**写内联 `transition-duration`（会绕过 reduced-motion 的 token 覆写）；**不要**用 `v-show`/`max-height`。
- [ ] 6.4 **不新增**设计 token；淡入与位移若需要，走 `enter-from` / `leave-to` 风格的 class（`opacity: 0` + `translateY(-4px)`），**不做** scale / blur / 阴影。
- [ ] 6.5 `pnpm --filter @okashi/desktop build` + `pnpm typecheck` + `pnpm exec eslint apps/desktop/src` 全绿。
- [ ] 6.6 **实机验收 AC10 / AC10b**（含 reduced-motion 路径：系统开启「减少动态效果」后无过渡但文案与箭头仍翻转）。沙箱起不了 Electron → 交给用户交互式终端实例。

**回滚点 E**：6.1–6.4 全在 `TokenizationPanel.vue` 一个文件内，单独 revert 即回到 pill + `v-if`（阶段 4 的形态）。

---

## 阶段 7 · 文档缺陷清理与契约修订

- [ ] 7.1 `DESIGN.md` §6 加例外 2（可折叠内容块的开合，四条边界）—— 与 6.x 同批提交，**不可拆**（代码先上、契约后补 = 静默违反）。
- [ ] 7.2 `docs/adr/0033-*` 决策 4 扩写（控件形制 + 动效 + 契约修订的理由与边界），备选方案表补 5 条被否的动效做法。
- [ ] 7.3 `.trellis/spec/guides/cross-layer-thinking-guide.md` **去重**：删除重复的 `Cross-Platform Template Consistency` / `Generated Runtime Template Upgrade Consistency` / `Mode-Detection Probe Checklist` 各一份；把错位在 `Versioned Documentation Boundary` 里的 Codex-inline 实例**移回**它所属的 `Generated Runtime Template Upgrade Consistency`（第一份缺这个实例、第二份有）。**合并而非盲删**。→ 已完成：**327 → 299 行**（净减 28 行，+48 / −76），`Codex inline` 实例由 2 处收敛为 1 处；质检另修回一处被删的空行（缺空行会让 `…root release tree.` + `---` 被 CommonMark 判成 setext 标题）。
- [ ] 7.4 `change-log/0.32.0.md` 补记控件改造、动效与 §6 契约修订。

---

## 阶段 8 · 修字幕列表「手动滚动后跟随永久失效」（实机 bug）

见 `prd.md` R6 / `design.md` D10。**只动 `apps/desktop/src/renderer/components/VideoPlaybackPanel.vue` 一个文件。**

- [ ] 8.1 新增常量 `MANUAL_SCROLL_SETTLE_MS = 850`（注释写明"对齐滚动歌词面板的稳定窗"）。
- [ ] 8.2 `isFollowingSuppressed`（`ref`，无时限）→ **`let hasManualScrollIntent` + `let manualScrollIntentTimer`**（与 `useLyricsTimeline` 同形）；`centerRow` 的早退条件改名跟上。
- [ ] 8.3 新增 `scheduleFollowResume()`：清旧计时器 → 850ms 后清标记，且**仅当 `props.follow && (props.isPlaying || 窗口内当前行变过)`** 时 `centerRow(activeIndex.value, 'smooth')`。第三个条件需要新增 `manualScrollIntentIndexAtArm`（在 `markManualScroll` 的**干净态→武装**那一次记基线，续期不刷新）；理由见质检发现的"暂停 + 窗内 seek"漏网。
- [ ] 8.4 `markManualScroll()`：置标记 + `cancelSmoothScroll(scrollerRef.value)`（打断在飞的动画，否则它会跟用户的手打架）+ `scheduleFollowResume()`。`cancelSmoothScroll` 从 `../utils/smoothScroll.js` **导入复用**。
- [ ] 8.5 新增 `onScrollerScroll()`：**只**在 `hasManualScrollIntent` 为真时续期（`return` 掉程序化滚动，否则回中会自己续期、形成回不去的死锁）。模板滚动容器加 `@scroll.passive="onScrollerScroll"`。
- [ ] 8.6 `onRowClick` 与 `watch(songId)`：改为「清计时器 + 清标记」；`onBeforeUnmount` 清计时器。
- [ ] 8.7 **不要**改 `useLyricsTimeline`、`LyricsMetadataPanel`、`centerRowInScroller`（`centerRowInScroller` 仍是唯一居中实现）。
- [ ] 8.8 门禁：`pnpm --filter @okashi/desktop build` + `pnpm typecheck` + `pnpm exec eslint apps/desktop/src` + `prettier --check` 该文件。
- [ ] 8.9 **实机回归 AC13 / AC14 / AC15**（用户已报的 bug：滚开后必须自动回中且不是"只能恢复一次"；暂停不拽人；搜索页不追播；点行/换条目立即恢复）。

**回滚点 F**：全在 `VideoPlaybackPanel.vue` 一个文件内，单独 revert 即回到"永久抑制"的旧行为。

---

## 评审门（review gate）

| 门 | 判定 |
| --- | --- |
| G1（开工前） | `prd.md` + `design.md` + `implement.md` 经用户过目；`task.py validate` 通过；再 `task.py start` |
| G2（阶段 2 后） | 4 条直测断言全过；音频 `translationText` / `romajiText` 与改动前逐字一致（零回归证据） |
| G3（阶段 4 后） | AC1–AC11 实机全过；`.vue` 改动**必须**实机（门禁不检查 `.vue` 类型） |
| G4（收尾） | AC12 门禁全绿 + 文档 5.1–5.6 落齐 + 提交 |

## 验收清单（抄自 prd，实机逐条打勾）

- [ ] AC1 视频面板右下角「翻译」pill，默认显示译文，点击后 span 从 DOM 消失
- [ ] AC2 与音频翻译开关互不联动（含"音频开罗马音不会关掉视频译文"）
- [ ] AC3 开关状态刷新后保留；清空 localStorage 后默认显示
- [ ] AC4 搜索页右栏同一面板也有这枚开关且状态一致
- [ ] AC5 两个面板内拖选/双击/Ctrl+A 无选区，Ctrl+C 内容不变
- [ ] AC6 歌词元信息页签仍可选中复制，3 个复制按钮照旧
- [ ] AC7 分词面板句级罗马音 `shinpai shi te`，无标点，汇总串仍在
- [ ] AC8 滚动歌词罗马音行仍为逐假名单位
- [ ] AC9 视频条目分词面板显示译文，与字幕面板同一行逐字相同（≥3 行，含合并行）；音频零变化
- [ ] AC10 分词面板工具条可显隐卡片；隐藏后 token 网格可用；空/加载态工具条仍在；状态保留；默认显示
- [ ] AC11 零回归：视频定位/居中跟随、底栏、四路互斥、队列纪律、右键菜单、分词调试页
- [ ] AC12 `pnpm build` / `desktop build` / `typecheck` / `test` 全绿
