# Component Guidelines

## Component Model

- Renderer uses Vue SFC components organized by panel responsibilities.
- Keep components presentation-focused; place stateful or cross-panel behavior in composables.
- Prefer explicit props/events over hidden shared mutable state.
- All components use `<script setup lang="ts">` exclusively. No Options API.

## Code Examples

### Props and Emits

Components define a local `Props` interface and use typed `defineProps` / `defineEmits`:

```vue
<script setup lang="ts">
interface Props {
  currentPlayTime: number;
  isPlaying: boolean;
  playbackRate: number;
  volume: number;
}

const props = defineProps<Props>();

const emit = defineEmits<{
  seek: [event: Event];
  'toggle-play': [];
  'playback-rate-change': [value: number];
  'volume-change': [value: number];
}>();
</script>
```

- Event names use **kebab-case** (`'toggle-play'`, `'playback-rate-input'`).
- Payload types use tuple syntax: `[value: number]` or `[]` for no payload.
- Component file names are **PascalCase** with `Panel` / `Modal` / `Popup` suffix.

## Contract Boundaries

- Components must not import Node-only modules.
- Any bridge/API payload assumptions should be typed and kept consistent with `env.d.ts`.
- If UI needs new data fields from backend, update backend handler and renderer type contract together.
- **给 Panel 加 props 时，必须同时改它的 View 透传壳**：`SettingsLibrarySection` ← `SettingsView` ← `useViewBindings.ts` 是三层，
  只在绑定表和 Panel 两处加字段、漏掉中间那层 View 的 `defineProps` + 模板转发，Panel 收到的就是 `undefined`。
  后果不是"少一个功能"而是**整棵 RouterView 崩**（见 Common Mistakes 对应条目）。

## Styling

- Tailwind utility classes are the default styling approach.
- Reuse existing visual patterns before adding new one-off utility combinations.
- Avoid introducing a second global style layer or ad-hoc CSS architecture.
- `DESIGN.md` (repo root) is the visual source of truth. Colors, spacing, and motion must come from the `--ok-*` token set defined in `App.vue`; do not introduce parallel token names or hard-code hex values outside `App.vue`.
- **界面语言不得改变字体来源**：`globals.css` 的 `--ok-font-ui` 是唯一界面字体栈，`html` 固定消费它。不要把 `system-ui` 单独留给浏览器按 `lang` 选择 CJK 字族；Windows 上 `zh-CN → Microsoft YaHei UI`、`zh-TW → Microsoft JhengHei UI` 会造成整页字重跳变，并连带改变日文名回退。显式栈保持 `Microsoft YaHei UI` 在 `Microsoft JhengHei UI` 之前。
- No decorative gradients or background blobs. The only sanctioned non-flat visual element is the album-cover photo mode. CTA surfaces are solid.
- Motion uses the three-step palette (`--ok-motion-quick/base/slow`) and `--ok-ease`; avoid ad-hoc durations/easings.
- **文本可选性（`user-select`）的作用域落在"内容容器"，不落在"面板容器"**：要禁选就加在**滚动容器**上（`LyricsDisplayPanel` / `VideoPlaybackPanel` 的 `ok-scroll` 那一层），不要加在面板根 —— 面板里可能嵌着**本该可选**的东西：`LyricsMetadataPanel` 是 `LyricsDisplayPanel` 的**子组件**（自带 `select-text` + 三个复制按钮），视频字幕容器的**错误块**（报错文本要贴进 issue）也靠 `select-text` 反选回来。也不要做全局 `user-select: none` —— 「哪些面可选」是逐面的决定（ADR-0033 决策 3）。
- **面板内的工具栏/开关一律排在该面板"状态分支链"之外（恒在）**：`TokenizationPanel` 的顶部工具条必须先于 `v-if / v-else-if / v-else` 那串渲染 —— 它控制的内容一旦被收起、而面板又恰好进入空态/错误态，工具条若跟着消失就**再也点不回来**了。同理参考 `LyricsMetadataPanel` 的工具条位置。
- **每个承载文字的元素都必须自带颜色类，不得依赖继承**：文字色要么是 `--ok-*` token 的 `text-[var(--ok-…)]`，要么是 `components/ui/**` 内的 shadcn 语义名（`text-foreground` / `text-muted-foreground`）。缺了颜色类的元素会沿继承链落到 CSS 初始值**纯黑**：亮色下看着正常（黑压白），**暗色下直接不可读**（实测 `#000` @ `--ok-surface-1` = 1.19:1）。
  这条在 0.33.3 之前**是真空白**：`globals.css` 的 `@layer base` 只写了 `*`，漏掉了 shadcn 模板里的 `body { text-foreground }`，于是"漏写颜色类"没有任何拦截。现已补上 `body` 基准色（**不可删**，它是"暗色模式不出现纯黑字"的结构性保证），但**基准色是安全网、不是许可证** —— 新元素照旧要自己写颜色类。
  排查口径（**两种签名都要查**）：① **computed `color === rgb(0,0,0)`** ⇒ 漏了颜色类（本仓无纯黑 token）；
  ② **computed `color` 恰好等于 `--ok-base` 的颜色**（亮 `#FAFAFA` / 暗 `#111113`）⇒ 被
  `text-<某个与字号档位同名的颜色>` 涂成了页面底色（0.33.4）。
  逐路由扫法见 `change-log/0.33.3.md` / `0.33.4.md`，注意要排除祖先链上 `aria-hidden` / `opacity:0`
  的隐藏量尺条，否则会收到假阳性（`SearchInputHistoryPanel` 里就有一条 `aria-hidden` 的测量容器）。
- ⚠️ **自定义 `--color-X` 不得与 Tailwind 内置命名空间撞名**，最危险的是**字号档位名**
  （`xs / sm / base / lg / xl / 2xl … 9xl`）：Tailwind v4 的 `text-` 工具类**同时消费** `--text-*`（字号）
  与 `--color-*`（颜色）。0.33.4 的实机事故就是在 `@theme inline` 注册了 `--color-base`，于是
  `text-base` 生成成 `color: var(--ok-base)`（**字号版本根本不生成**）——「把字涂成页面底色」，
  亮色下几乎看不出、暗色下才显形。`pnpm check:theme-tokens` 静态守着这条（含档位清单从 Tailwind
  自身 `theme.css` 读取）。页面底色写 `bg-[var(--ok-base)]`，别走 `bg-base` 这类派生工具类。
- ⚠️ **判断一条类名是否安全，要看它"生成出来的规则"，不要按它"按常理应该是什么"去推断**：
  0.33.4 里正是按常理把 `text-base` 当成了字号、进而把一个正确的本地修复判成"空操作"并还原。
  查法：DevTools 的规则面板（记得**递归进 `@layer`**，顶层 `cssRules` 看不到工具类）或构建产物。

### KeepAlive Scroll and Shell-Coupled Layout

- **滚动恢复必须注册在 KeepAlive 直接缓存的根组件上**：滚动容器嵌在子组件时，`onActivated` / `onDeactivated` 可能不在滚动容器这一层可靠触发，切页后 `scrollTop` 会归零。跨顶层视图离开时用 `onBeforeRouteLeave` 在 DOM 隐藏前保存；返回时在 `onActivated` 恢复。参考 `views/SettingsView.vue` 与 `composables/useSettingsSectionScroll.ts`。
- **不要让 JS 计时器同步外壳动画与布局位移**：在同一 tick 挂过渡类并改变布局状态，会有概率被浏览器合并为一次样式重算，表现为先跳一下再回正。应让过渡属性常驻，并由同一次 CSS 状态更新驱动外壳与内容位移；只在视口可用空间确实足够时启用固定补偿（如设置页 `.settings-shell` 在 `@media (min-width: 1490px)` 下的 `padding-left` 主线程布局互补，避免 `@container` 临界翻转与 GPU `transform` 跨线程竞态）。参考 `App.vue` 的 `--ok-sidebar-collapse-shift` 与 `SettingsView.vue` 的 `.settings-shell`。

### 「用户手动滚动意图」标记的三条硬要求

自动跟随的滚动容器（歌词 / 字幕 / 元信息）都要回答"用户自己滚了，我还要不要把他拽回去"。仓里现有三处实现（`useLyricsTimeline`、`LyricsMetadataPanel`、`VideoPlaybackPanel`），踩过的坑都在这里：

1. ⚠️ **必须是带时限的标记，不能是永久布尔量**。`VideoPlaybackPanel` 曾用 `ref(false)`，只在「点行」「换条目」两处复位 —— 结果**滚过一次之后整个条目的跟随永久失效**（0.32.0 实机 bug）。正确形状：置位 + `setTimeout` 到点自动清（`useLyricsTimeline` 是 320ms 意图窗 + 850ms 稳定窗；`VideoPlaybackPanel` 用单一 850ms 窗）。
   ⚠️ **本条（以及下面第 3 条的 scroll 续期）有一个被文档化的例外**：`LyricsMetadataPanel` 至今仍是**无时限**的 `hasManualScrollIntent` —— 它只认三个真实输入事件，没有 `@scroll` 续期，且只在「定位目标身份」（`locatedTargetKey`：换命中 / 换歌）变化时复位。这是 R6.8 / design D10 的**刻意不动**（静态命中面，语义可辩），**不是**漏改，也不是可以照抄的样板：新写自动跟随容器请抄上面两条带时限的。除它以外，仓里不应再有永久性的抑制布尔量。
2. ⚠️ **置位时必须打断在飞的平滑滚动**（`cancelSmoothScroll(container)`）。否则那个动画每 16ms 改写一次 `scrollTop`，会一边被用户拖动一边往回拽。
3. ⚠️ **只认真实输入事件**（`wheel` / `pointerdown` / `touchstart`），程序化滚动不得置位；并且 `scroll` 事件只能**续期已有的手动意图**（`if (!hasManualScrollIntent) return;`）—— 否则回中自己触发的 `scroll` 会给自己续期，形成"回不去"的死锁。

**恢复跟随的条件按"面"决定**：跟随面（`follow: true`）回到当前行；**静态定位面**（搜索页右栏的 `follow: false`）不追播，但意图照样要过期，否则后续落位也会永久失效。暂停时不要把人拽回去（他正在读）—— **除非这期间当前行被 seek 挪走了**（底栏进度条 / 键盘）：那说明用户读到的已不是"当前行"，位置是陈旧的，得补一次回中。判据：武装时记下当前行，窗口结束时比对。

### 播放面板分词

- 单行分词跟随当前播放或试听的展示句，播放换句只更新歌词上下文。单句重播和整句朗读使用展示句的出处与语种。单行重播范围只由歌曲、展示行和句尾边界决定，跨栏动画切换活动页签时仍保留，直至退场子树卸载。单行和段落使用同一份词元流与词性映射，并共用译文、罗马音显隐状态。
- 单行和段落的释义请求由用户激活词元触发，复用 `useWordDetailPopup` 和插曲式暂停。弹窗关闭时清除触发词元高亮；切歌等上下文变更作废在途请求。制卡以点词时捕获的歌词句为出处，迟到结果不得覆盖当前释义。
- 罗马音开关使用 `gsap` 局部时间线。打开时先让词形上移、词性下移，再展开词元占位，最后淡入罗马音；展开过程中收回临时位移，禁止再用整行 FLIP 或 CSS 网格过渡叠加同一属性。关闭使用镜像时长，先完整淡出，再让词形、词性移动并同步收回空间。快速反向点击、换句和卸载必须终止旧时间线并清理内联宽高、透明度和 transform。
- **动态交互优先使用 `gsap`**：桌面端需要多元素协同、FLIP 几何位移或分阶段时序编排的动态交互优先采用 `gsap`（见 ADR-0081），并遵守三条底线：① 仅对视口内/局部可见元素做动画，且不得与同一节点上的 CSS `transition` 叠加驱动同一属性；② 快速反向点击、切歌、切页签与卸载必须 `kill()` 旧时间线并 `clearProps` 清理内联样式；③ `prefers-reduced-motion: reduce` 下跳过时间线直接落位。
- **滚动歌词译文/罗马音开关锚定居中**（`useLyricsSublineMotion.ts`）：打开时记录原文行坐标 → 切换 DOM 并同步补偿 `scrollTop` 保持 `active` 行居中（屏蔽本次程序化 `scroll` 事件）→ 用 `gsap` 让上下行从原坐标平滑移开腾出空间 → 译文/罗马音渐变淡入；关闭时镜像执行（先淡出副行 → 卸载 DOM 并同步锚定居中 → 上下行平滑合拢）。滚动容器设 `overflow-anchor: none` 防止浏览器自动锚定干扰。
- 段落当前行的底栏先显示无图标、透明底、品牌文字和 `brand-muted` 1px 边框的「当前句」指示，行容器保留 `aria-current`；随后固定按「重播」「朗读」排列两个图标加文字胶囊。三个控件共享唯一几何常量 `box-border inline-flex h-6 shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-md px-2 text-[11px] font-medium`，宽度按图标与文字自然决定，单行不显示当前句，但两个动作复用同一几何。重播空闲使用 `RotateCcw` +「重播」，等待或播放使用 `Square` +「停止」；朗读空闲使用 `Volume2` +「朗读」，合成中使用 `LoaderCircle animate-spin` +「朗读」，播放中使用 `Square` +「停止」。图标与文字在控件内垂直居中，朗读合成中不出现「朗读中…」文案；URL / 禁用 / 播放中语义同时由 `title`、`aria-label`、`aria-pressed` 与 `disabled` 承担。段落译文与指示、操作区属于同一组件行。译文显隐改变尺寸时，基于动画后的最新活动行测量居中；罗马音开关只改变当前可见词元布局，不得把 `ResizeObserver` 回调转成自动回中，滚动容器设置 `overflow-anchor: none` 以保持用户当前 `scrollTop`。用户手动滚动、词典弹窗与跨栏飞行的跟随限制照常生效。切视图、切歌与减少动态效果下检查挂起居中和动画回调。
- 左栏段落行重播使用 `paragraph-token-line:${songId}:${lineId}` 自有 key，按展示行时间与 `getDisplayLineEndTime` 边界直接起播，停止态由同一 key 派生，并经左栏有界解析回 `lineId`。该 key 不得调用 `GrammarSidecarPanel.playLine`，也不得生成 `grammar-block:` key，右栏「听本段」的 `previewingBlockId` 保持独立。

## Interaction Patterns to Preserve

- **Search result click = 单句播放（试听选中句）**，不改全局播放状态、不写全局播放入口状态（0.34.0 前这里写作"不写「最近播放」"，那套记录已随首页删除）、不打开全屏面板；「全局播放」按钮才是进全局播放器的入口（ADR-0023）。不要让点击命中重新变成"直接切歌 + 全屏学习面板"的隐式联动。
- Lyrics interaction behavior should preserve current usability constraints:
	- context menu interaction
	- cumulative time offset behavior
	- reset on song switch
	- translation/romaji mutual exclusivity

## Component Contract Convention

- 面板组件的 props/事件用类型化 `defineProps` + `defineEmits`；事件名 kebab-case（如 `play-line` / `play-global`）。
- 回调函数 prop（`playHit` / `formatTime` 之类由 View 直接下传的）与本仓既有面板并存，选择时不制造同一个组件内的两套风格。
- **同一个词在两个上下文里出现时不要合并**：`LyricsMetadataPanel` 的定位高亮（搜索上下文的「命中」句）、`LyricsDisplayPanel` 的播放行高亮（播放上下文的 `activeLyricIndex`）、影子播放的活动键（哪一句正在被试听）是三个独立概念，来源、驱动与样式都要分开。
- **靠 prop 的"可选性"复用面板，而不是复制一份**：`LyricsMetadataPanel` 在搜索页与全屏面板是同一个组件，差异只有"是否传 `selectedEntryTime`"（是否定位高亮）。新增需求优先考虑加可选 prop 而不是分叉组件。
- **视频与音频的兜底展示身份不得共用 `Artist - Title` 解析**：视频 songId 按 ADR-0027 是
  `video:` + 去扩展名路径，文件名没有歌手语义。当前媒体的视频标题只能由
  `utils/songId.ts` 的 `parseVideoSongIdFallback` 派生 —— 去命名空间与目录、保留完整 basename、
  `artist` 恒为空；音频继续走 `/api/song-metadata` 或 `parseSongIdFallback`。底栏与全屏标题栏
  只消费组合根的同一份投影，不得在组件里各自判断或再解析。底栏视频标题最多两行并带完整标题
  tooltip，全屏标题栏仍保持 38px 单行；无封面占位按已有的 `mediaKind` 选择 `Video` / `Music`。

## Common Mistakes to Avoid

- Moving package/backend logic into renderer components.
- Adding API fields in UI without updating bridge/backend declarations.
- Re-implementing normalization/tokenization logic in component code.
- **新增 `VideoPanelBinding` 字段时只改一处**：`VideoPanelBinding` 有**四份**必须同时改的声明 —— `types/ui.ts`、`VideoPlaybackPanel.vue` 的内联 `interface Props`（SFC 的 `defineProps` **不解析**跨文件导入的根类型，故就地再声明一份）、`App.vue` 的 `nowPlayingVideoPanel` computed、`useViewBindings.ts` 的 `buildHitVideoPanelBinding()`（搜索页宿主那份投影）。漏第四份 = 搜索页右栏缺功能；漏第二份 = 编译期不报错但运行时是 `undefined`。
- **把"两处开关共享同一个 ref"当成"一致"**：同名的显示偏好可以**刻意独立**。音频侧「翻译 ↔ 罗马音」互斥会改写 `showLyricTranslation`；视频字幕的译文开关若共享它，就会在用户点音频「罗马音」时被连带关掉。独立偏好写在同一个 composable 里、注释写清"不共享的理由"（ADR-0033 决策 2）。
- **漏改 View 透传壳的 `defineProps`**：给设置分区加了 4 个 TTS props、`useViewBindings.ts` 也绑了，
  但 `SettingsView.vue`（纯透传壳）没声明也没转发 → 分区组件收到 `undefined` → 子组件 `TtsSettingsPanel` 渲染函数抛错。
  **症状远超故障点**：Vue 的渲染异常没有被边界拦住，整个 `<RouterView>` 的更新链一起失败 ——
  实测**搜索页整页空白**（`document.querySelectorAll('input').length === 0`，主区域只剩页标题），
  而故障组件在设置页。定位靠 CDP 抓控制台：`Missing required prop: "ttsEnginePath"` + `Unhandled error during execution of render function`。
  ⚠️ `typecheck` 与 `build` **都抓不到**（`.vue` 不在类型检查范围），只有实机能发现。
  **改法**：三层一起改 —— View 的 `interface Props` + 模板 `:tts-xxx="ttsXxx"` 转发 + 绑定表；
  改完在实机上**逐页走一遍**（不只走被改的那页），因为连坐的是整个 RouterView。
- **嵌套在对象 prop 里的 Ref 不会被模板深层解包**：把整个 controller 作为 `:account="neteaseAccount"` 传入时，
  模板里的 `account.qr` / `account.isLoggedIn` 仍是 `Ref` 对象，不会随内部状态自动更新，表现为二维码、
  登录态或加载态停在旧快照。组件内必须用 `computed(() => props.account.qr.value)` 这类显式投影，
  模板只消费投影后的普通值，动作继续转发 controller 方法；结构回归见
  `apps/desktop/tests/netease-account-panel-binding.test.mjs`。
- **工具栏/开关放在状态分支链之内**：内容被收起 + 面板进空态 = 开关一起消失，用户无法恢复（见 Styling 最后一条）。
- **把视频文件名交给音频兜底解析**：没有 ` - ` 时整段文件名会同时成为 artist 与 title，底栏出现
  「歌手：[Subs] Episode 01 …」；有 ` - ` 时又会把片名截断。视频应走
  `parseVideoSongIdFallback`（完整 basename、无 artist），并只在组合根投影一次。
- **顺手把 `select-none` 撒在面板容器或全局**：会禁掉本该可选的诊断/元信息文本（见 Styling 的 `user-select` 作用域条款）。
- **把 `truncate` 当成"防挤压"手段**：`truncate` 是 `overflow:hidden` + `text-overflow:ellipsis` + `white-space:nowrap`，
  **不含 `min-width:0`** —— 所以它只负责"超出显示省略号"，**不负责阻止自己被 flex 收缩**。
  两个都带 `truncate` 的兄弟若都没有 `min-w-0`，flex 会按比例互相压缩 ⇒ **各自的可见宽度取决于对方文案有多长**
  （实测：绝对路径 600 字时，标题被压到 2px；标题 300 字时，路径被压到 11px）。
  同理，工具栏里"宽度由文案决定"的控件会把左邻整体推走（实测：排序按钮文案 `文件路径` → `歌手`，
  左侧筛选框横移 24px；文案长到 12 字时横移 108px）。
  **正确做法是把空间归属写成显式契约**，三选一按角色分配：
  ① **吸收余量**的那一项：`min-w-0 flex-1 truncate`，并给它封顶（`max-w-[40%]` 之类），防止它挤死别人；
  ② **宽度必须稳定**的那一项：`shrink-0` + `max-w-[…]`，宽度只取决于自己的文案；
  ③ **宽度由文案决定、但位置必须稳定**的控件（图标 + 文字 + 图标）：把文字放进**固定宽度的槽**
  （`w-[52px] truncate text-left`），让两侧图标锚死。
  ⚠️ 槽宽必须留余量：实测 4 个汉字的排序项自然宽度**正好 48px**，槽取 48 就是**零余量**，
  换个字体栈或 DPI 就会冒出省略号（该组件「音乐库」页共用）。
  样张与全部实测数据见 `change-log/0.33.2.md`；`FoldersView.vue` 的 header 上留了契约注释。
  取证方式：用 `scripts/cdp-eval.mjs` **改写受控文案**再逐元素量 `getBoundingClientRect` ——
  1~2px 的压缩肉眼看不出，只能靠量。
- **不写颜色类、指望继承兜底**：亮色下看不出来（黑压白底），暗色下就是不可读的纯黑字。
  这类漏洞在亮色模式里**没有任何症状**，所以只会在切到暗色时被撞到（0.33.3 的 `ghost` 变体与分词页那两个按钮就是这样活的）。
  判据一句话：**computed `color === rgb(0,0,0)` 的文字元素，必然是漏了颜色类**（本仓无纯黑 token）。
  颜色类的归属规则、以及**两种不可见文字的签名**见 Styling 那两条。
- **注册一个与 Tailwind 内置命名空间同名的颜色 token**：`--color-base` 把 `text-base` 从"16px 字号"
  变成了"把字涂成页面底色"，两模式都不可见（0.33.4）。危险的尤其是**字号档位名**（`base` / `sm` / `lg` …），
  因为 `text-` 同时吃字号和颜色两侧。**新增 `--color-*` 前先想一遍这个名字在 Tailwind 里是不是已有含义**，
  跑 `pnpm check:theme-tokens` 复核。
- **按"常理"判断一条类名干了什么**：`text-base` 看着就是字号，实际生成的是颜色规则。
  要下结论必须去看**生成的规则**（DevTools 规则面板，**记得递归进 `@layer`**；或构建产物）。
