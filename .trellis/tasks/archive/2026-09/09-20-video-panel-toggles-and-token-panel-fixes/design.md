# design.md：视频面板翻译开关、歌词/字幕禁选、分词面板罗马音与译文口径

> 需求见 `prd.md`。本文只写技术设计：边界、契约、数据流、取舍、回滚。

## 1. 不变量与边界

**必须守住的既有不变量**

| # | 不变量 | 为什么 |
| --- | --- | --- |
| I1 | 译文归并只有**两**份实现（renderer `lyricLines.ts` 服务音频滚动歌词；main `fileResolver.ts` 服务 `/api/lyrics-metadata`），本次**不新增第三份** | ADR-0029 后果 2：入库口径与展示口径刻意不同源，但**展示口径内部**必须单一 |
| I2 | 译文轨**不入库**（ADR-0029 §4） | 否则中文字幕会污染 `lang='ja'` 词频与五十音页 |
| I3 | 原句 + 译文 + 分词 + 罗马音 + 词频，展示口径不得与入库口径合并 | ADR-0017 的分工 |
| I4 | 滚动歌词的罗马音行口径**不变**（逐假名单位） | 用户明确要求"就当普通音乐软件的音调读音看" |
| I5 | 不新增派生缓存 | ADR-0018：加缓存就要挂曲库版本，成本远大于本次收益 |
| I6 | `packages/*` 不依赖 Electron/UI；NLP 规则只在 `jp-nlp` | AGENTS.md 核心边界 |

**本次改动的边界**

- 触及面：`packages/jp-nlp`（一个新纯函数）、`apps/desktop/src/main/services`（2 个文件）、`apps/desktop/src/renderer`（5 个文件）、文档（3 处 + change-log）。
- 完全不动：索引/schema/扫描/分行、`useAudioPlayer`、`useShadowReading`、`useVideoPlayer`、`usePlaybackQueue`、`useTokenization` 的取数逻辑、`LyricsMetadataPanel` 的复制按钮、分词调试页（它的罗马音是 token 粒度，本来就不受影响）。
- **无需重建索引**（罗马音读时计算；`lyric_tokens` 无 romaji 列）。

## 2. 决策

### D1 两个新偏好都落在 `useLyricsDisplay`，不新建 composable

- `showSubtitleTranslation = ref(true)` + `toggleSubtitleTranslation()`
- `showTokenSentenceBox = ref(true)` + `toggleTokenSentenceBox()`

理由：`useLyricsDisplay` 已经是「歌词/字幕/分词面的显示偏好」所有者（`furiganaEnabled` / `showLyricTranslation` / `showLyricRomaji` / `lyricPanelMode` / `showMetadata*` / 字号 / 偏移）。`showSubtitleTranslation` 是 `showLyricTranslation` 的**字幕侧兄弟**，两者放在一起才能让"刻意独立"这件事在代码里看得见；另起 composable 会凭空多一层。

⚠️ 与音频侧**刻意不同**：`toggleSubtitleTranslation` **不写**任何互斥分支（视频面板没有罗马音），也**不碰** `showLyricTranslation`。

**持久化落点**（`useUiPreferences.ts`，5 处同步改）：
1. `StoredUiSettings` 加两个可选布尔；
2. `UseUiPreferencesOptions` 加两个 `Ref<boolean>`；
3. `persistUiSettings` 写入；
4. `restoreUiPreferences` 恢复 —— 用**默认 true** 的写法（与 `showMetadataTranslation.value = parsed.showMetadataTranslation !== false` 同款）：`parsed.showSubtitleTranslation !== false`、`parsed.showTokenSentenceBox !== false`；
5. `watch([...])` 数组加入这两个 ref。

不参与 ADR-0018 的曲库版本机制（它们是纯界面偏好，不是派生数据）。

### D2 视频字幕的「翻译」开关 —— 落点与形态

- 组件：`VideoPlaybackPanel.vue`。**面板根必须加 `relative`**（现在根是 `flex h-full min-h-0 flex-col overflow-hidden`，**没有定位上下文**）；按钮块放在根的最后、与字幕滚动容器平级：

  ```
  <div class="absolute right-3 bottom-3 z-20 flex gap-2">
    <button ... :class="showTranslation ? chip-active : control" @click="toggleTranslation">翻译</button>
  </div>
  ```
- 落点是"字幕列表区右下角"而非整面板右下角 —— 因为视频舞台占了上 56%，`bottom-3` 天然落在字幕区。**不给滚动容器加 `relative`**：那样按钮会随滚动内容一起走（滚动容器内没有 sticky 锚点，得不偿失）。
- 只有一个 pill（**不做罗马音 pill**）：`VideoPlaybackPanel` 的头注释与 ADR-0027~0032 的既定范围明确它不做注音/罗马音，加一枚永远禁用或灰色的按钮是死 UI。
- 渲染条件：`hasTranslation && !isLoading && !error && !videoError`，其中 `hasTranslation = entries.some(e => Boolean(e.translationText))`。
  ⚠️ 用 `hasTranslation` 而**不是** `entries.length > 0`（实施时收紧，PRD R1.7 同步更新）：单语字幕（如 NanakoRaws 的 `.srt`）没有译文轨，`entries.length > 0` 会摆出一枚点了没反应的 pill —— 与 R1.7 的立意（不摆死 UI）自相矛盾。它**只看数据、不看开关状态**，所以关掉译文后 pill 不会跟着消失，还能点回来。
- 译文 span 从**无条件渲染**改为 `v-if="showTranslation && entry.translationText"`。

**Props 双份同步（最易漏）**：`VideoPlaybackPanel.vue` 的 `interface Props`（SFC `defineProps` **不解析**跨文件导入的根类型，故就地再声明一份）与 `types/ui.ts` 的 `VideoPanelBinding` 必须**同时**加两个字段：

```ts
showTranslation: boolean;
toggleTranslation: () => void;
```

### D3 禁选 —— 只落两个滚动容器

- `LyricsDisplayPanel.vue:22`：`class="ok-scroll h-full overflow-y-auto pr-2"` → 加 `select-none`。
- `VideoPlaybackPanel.vue:66`：`class="ok-scroll mt-2 min-h-0 flex-1 ..."` → 加 `select-none`。

只加 CSS，**不加**事件拦截（`@copy.prevent`、`@keydown`、`@contextmenu.prevent`）：
- `user-select: none` 下选区恒为空，Ctrl+C 无从复制，已满足需求；
- 拦截 `keydown`/`copy` 会波及输入框、词条弹窗、全局快捷键，收益为零风险非零；
- ⚠️ 字幕滚动容器的 `@contextmenu` **不要**顺手加 `.prevent` —— 视频面板没有自定义右键菜单，加它会无谓地吃掉系统菜单；歌词面板的 `@contextmenu.prevent` 是**既有**的（服务它自己的右键菜单），保持不动。

作用域安全性：歌词的右键菜单（`LyricsDisplayPanel.vue:114-201`）在滚动容器**之外**，不受影响；`LyricsMetadataPanel` 在另一个 `v-show` 分支里，且自带 `select-text`（`:125`），不受影响。

**第二条例外（实施时补，质检发现）**：视频字幕滚动容器**内部**还有两个错误块（`video-error` / `video-subtitle-error`），禁选会连带让"视频编码无法解码 + 具体错误串"变成不可复制 —— 而报错文本正是要贴进 issue 的东西。给这两个块加 `select-text` 反选回来。判定依据：R2 的对象是"演唱/台词正文"，诊断信息不属此列。

### D4 句级罗马音 —— 新增一个 jp-nlp 纯函数，分词面板改调它

**新增**（`packages/jp-nlp/src/romaji.ts`，并在 `src/index.ts` 导出）：

```ts
/**
 * 逐分词罗马音：每个 token 用**整词**转换（不做逐假名拆分），token 间以单个空格连接。
 * 例：「心配」「し」「て」→ "shinpai shi te"。
 *
 * ⚠️ 与 `formatKanaAsSpacedRomaji` 是**两条刻意不同的口径**（ADR-0033）：
 * 本函数服务分词面板的句级串（分词边界可读），后者服务滚动歌词的罗马音行（逐拍连读）。
 *
 * 无 reading 或非假名 token 的三分处理：
 *  ① 有 reading → 整词转换；
 *  ② 转换结果不含 [A-Za-z0-9]（纯标点、长音符 `ー` 等）→ 弃用该结果，退到词形；
 *  ③ 词形也不含 [A-Za-z0-9] → 跳过（不占位、不产生空空格）。
 */
export function buildPerTokenRomajiText(tokens: DisplayToken[]): string | undefined
```

实现伪码（沿用既有工具，不引新依赖）：

```ts
const pieces: string[] = [];
for (const token of tokens) {
  // ⚠️ 刻意**不做** toHiragana（与 formatKanaAsSpacedRomaji 的第一行相反）：
  // ① 必须与 token 卡片那行 toRomajiFromKana(reading) 逐字一致（那条路径也不做）；
  // ② wanakana 只在片假名阶段吃长音（コーヒー→koohii），先转平假名会退化成 ko-hi-。
  const kana = (token.reading ?? token.surface ?? '').trim();
  const converted = kana ? wanakanaToRomaji(kana).trim() : '';
  const piece = /[A-Za-z0-9]/.test(converted) ? converted : (token.surface ?? '').trim();
  if (piece && /[A-Za-z0-9]/.test(piece)) pieces.push(piece);
}
return pieces.length > 0 ? pieces.join(' ') : undefined;
```

- 第 2 行用 `reading ?? surface` 保留了既有 `buildRomajiText` 的兜底顺序（无 reading 的假名 token 仍能从词形转出罗马音），不会静默丢词。
- 用一次性 `test(converted)` 判"有没有拉丁内容"就同时覆盖了「纯标点」与「长音符」两种噪声（实测 `ー`→`-`、`、`→`,`、`っ`→``）。
- **不做 `toHiragana` 是两个理由叠加**（初始设计里写了它，实测后撤掉）：
  1. **不变量**：`tokens[].romaji` 是 `toRomajiFromKana(reading)`（不做 toHiragana），句级串也不做，于是「句级串 == 各 token 卡片 romaji 的空格连接」这条不变量严格成立；
  2. **长音正确性**：wanakana 只在片假名阶段双写长音。实测 `toRomaji('コーヒー')='koohii'` / `toRomaji(toHiragana('コーヒー'))='ko-hi-'`。库里读到的 reading 由 `lindera-analyzer` 做过 `katakanaToHiragana`（是平假名），所以真实数据走 `こーひー` → `ko-hi-`（与 token 卡片今天的显示一致）；片假名输入则拿到 `koohii`。两条都锁进测试，避免以后有人"顺手加回 toHiragana"。
- **不调** `restoreLatinSpacingFromRawText`：句级串按 token 分段，拉丁词自身已是完整 piece，再"恢复原文空格"会把手打的分段改写掉。

**调用点**：`songLibraryService.ts` 的 `handleLineTokens` 把

```ts
const romajiText = await buildRomajiTextWithFallback(japaneseRow.raw_text, displayTokens);
```
改为
```ts
const romajiText = buildPerTokenRomajiText(displayTokens);
```
（顺带去掉一个无必要的 `await`。）

**分叉而非改动的理由**：`buildRomajiTextWithFallback` 被 `handleSongLines`（滚动歌词的罗马音行）与 `handleLineTokens` **共用**；只改它就会违反 I4。改完后给 `buildRomajiTextWithFallback` 补一行注释：「只服务 `/api/song-lines` 的滚动歌词罗马音行；分词面板的句级串走 `buildPerTokenRomajiText`（ADR-0033）」。

**`tokens[].romaji` 保持原样**（仍是 `toRomajiFromKana(row.reading)`，无 reading 即 `undefined`）：token 卡片显示的是"单个词的读音"，行为零变化；且标点 token 本来就因 `isDisplayableToken`（`記号`/`空白`/`unknown`）被排除在网格外，不存在"卡片显示 `,` 而句子不显示"的观感矛盾。拉丁词在卡片上不重复显示自己（它的 `surface` 就是那个词），句子串里保留它 —— 这是刻意的，因为句级串是"整句怎么读"。

**包间解析走 dist**：改 `jp-nlp` 导出后必须先 `pnpm build`，main 才能拿到新函数。

### D5 视频条目的分词面板译文 —— 改读取路径，不改数据

**判定依据**：复用 `fileResolver.resolveSongMediaKind(dbPath, songId)`（本次把它从私有改为导出）。
⚠️ **不要**自己去 `SELECT song_lyrics.media_kind` —— 初始设计写的是"顺手多取一列"，实施时否决了：
`media_kind` 是后加列，仓内对它的既有约定是**每次读都要过列存在性守卫**（`fileResolver` 的 `resolveSongMediaKind` 与 `packages/search` 的 `hasSongLyricsMediaKind` 各有一份），
直接在 SQL 里取列会让"旧库缺列"的兜底漏一处、且让 `/api/line-tokens` 在旧库上抛错。
复用 `resolveSongMediaKind` 还额外保证了一件事：`readLyricsMetadataFile` **内部**用同一个判别器分流，两处**不可能分叉**。

**分支**：

```
if (mediaKind === 'video') {
  // 展示层读原字幕文件：与视频字幕面板同一条路径（ADR-0029 §4：译文只在展示层存在）
  const metadata = await readLyricsMetadataFile(currentDbPath, songId);
  translationText = pickTranslationTextAtTime(metadata?.entries ?? [], time);
} else {
  // 音频：维持既有 DB 逻辑，行为零变化
  translationText = translationRow?.raw_text;
}
```

**新增一个共享纯函数**（落在 `apps/desktop/src/main/services/fileResolver.ts`，与 `buildLyricsEntries` 同文件，保证同一段分组口径）：

```ts
/** 取与给定时点最接近（容差内）的条目译文；无则 undefined。 */
export function pickTranslationTextAtTime(
  entries: LyricsMetadataEntry[],
  time: number,
  tolerance = 0.05
): string | undefined
```

它只做"查表"，分组与挑主行仍由 `buildLyricsEntries` 负责 —— 这样"译文怎么配对"只有一处实现（守住 I1），"按时间点取哪一条"抽象成一个可测的纯函数。

**为什么音频不一起改**（守住 R4.5）：
- 音频译文今天在 DB 里是**完整**的，改它只增加回归面；
- 更实质的理由：LRC 的**署名行**在入库时被 ADR-0017 整行排除（`isCreditLine`），但**还在文件里**。若音频也改成读文件，`buildLyricsEntries` 会看到库里没有的署名行，理论上可能把它们当成译文配对出来 —— 那是行为变化，不是修复。

**性能取舍（显式接受）**：`readLyricsMetadataFile` **无缓存**（每次读 + 解析整份字幕文件），而 `handleLineTokens` 是**跟着播放行推进反复请求**的。一份 300KB ASS 的解析开销在几十毫秒量级，实测可接受；先不引入缓存（R4.7 / I5）。若实机确认卡顿，另开任务按 ADR-0018 补缓存（`getCorpusRevision()` 入签名 + 订阅 `onCorpusChanged`）。

### D6 分词面板的控件与卡片显隐

`TokenizationPanel.vue` 的根是 `flex min-h-0 flex-1 flex-col`，四个状态分支（loading / error / empty / content）是它的子节点。**控件必须插在状态分支之外**（`v-if/v-else-if/v-else` 链之前的独立一层），否则一旦把卡片收起来、又恰好进了空态，就再也点不回来了（R5.5）：

```
<div class="flex min-h-0 flex-1 flex-col">
  <div class="flex flex-none items-center justify-center pb-2">     <!-- 居中，恒在 -->
    <button ... aria-expanded aria-controls>                        <!-- 文本控件，非 pill -->
      <ChevronDown class="… transition-transform …" />{{ 文案 }}
    </button>
  </div>
  <div v-if="isLoadingTokens" ...>                                  <!-- 状态链：不变 -->
  ...
  <div v-else class="ok-scroll ...">                                <!-- content：不变 -->
    <div class="ok-sentence-collapse" :class="{ 'is-collapsed': !showSentenceBox }" :aria-hidden="!showSentenceBox">
      <div class="ok-sentence-collapse-inner">                      <!-- min-height:0 + overflow:hidden -->
        <div class="mb-5 rounded-[10px] …">原句卡片</div>            <!-- 去掉 v-if -->
      </div>
    </div>
    <div class="grid ...">                                          <!-- token 网格：不动 -->
```

**控件形制**（R5.1/R5.6 —— 用户明确要求移除 pill）：

- **文本控件**，无边框、无底色、无 pill：`text-xs` + `--ok-text-secondary`，hover 转 `--ok-brand-text`；`--ok-motion-quick` 的 `transition-colors`。
- 文案随状态切换：`showTokenSentenceBox ? '隐藏原句' : '查看原句'`。
- 左侧一枚 `ChevronDown`（`@lucide/vue`，仓库既有的图标库），展开时 `rotate-180`（指向"收起"），收起时 `rotate-0`（指向"展开"）—— 与"内容在控件下方、向下展开"的方向一致。
- `aria-expanded` + `aria-controls` 指向卡片 id。**状态三重线索**（文案 / 箭头方向 / `aria-expanded`），满足 PRODUCT.md「状态不得只依赖颜色」。
- 去掉 `title`（文案已自述动作，`title` 会与可见文案重复）。

**实现细节**

- 新 props：`showSentenceBox: boolean` + `toggleSentenceBox: () => void`（`TokenizationPanel` 没有独立的绑定类型接口，props 直接写在 SFC 里）。
- 卡片变窄变矮不影响 token 网格的 `min-h-[152px]` 与 `pb-4`（独立兄弟节点）。
- 传递链：`App.vue`（从 `useLyricsDisplay` 解构）→ `NowPlayingOverlay` props → `TokenizationPanel` props。`SearchView` 不用这块面板，无需改动。

### D9 卡片开合的动效（下拉框式）—— 并为此修订 DESIGN.md §6

**冲突先摆明**：`DESIGN.md` §6 写着「禁止：布局属性动画」，而"下拉框式展开 / 收起"的本体**就是**布局过渡。§6 现有的唯一例外（底栏进度条 `height`）给出的判据是「**不触发兄弟节点重排**」—— 卡片收起时**必然**让它下方的 token 网格上移，所以它落在禁区的**正中间**，不是边缘情形。

**结论：按用户明确要求执行，并修订契约（不做静默违反）。** 修订的理由不是"用户想要"，而是这条动效满足 `animate.md` 的运动判据 —— 它让一次**状态与空间关系的变化变得可读**：

> 收起时下方内容上移，这个位移**就是语义本身**（"这块内容已经移出文档流"）。瞬间跳变反而让用户丢失"刚才那块去哪了"的位置感。

**技术选择：`grid-template-rows: 1fr ↔ 0fr`，纯 CSS。**

```css
.ok-sentence-collapse {
  display: grid;
  grid-template-rows: 1fr;
  transition: grid-template-rows var(--ok-motion-base) var(--ok-ease);
}
.ok-sentence-collapse.is-collapsed { grid-template-rows: 0fr; }
.ok-sentence-collapse-inner { min-height: 0; overflow: hidden; }
```

- 这是自动高度折叠的标准手法，`impeccable` 的 `animate.md` 明确认可（"use FLIP, transforms, **or grid techniques** when appropriate"）。
- ⚠️ **不用 `v-if`**：卸载的元素无法过渡；改 `v-show` 则 `display:none` 同样杀过渡。所以卡片**保持挂载**，收起态靠类 + `aria-hidden`（R5.8）。卡片内**无交互元素**，故 `aria-hidden` 不会造成「隐藏但仍可 Tab」的可访问性违规，不需要 `inert`。
- ⚠️ **不用 JS 量高 + 内联样式**：那需要 enter/after-enter/leave/after-leave/两个 cancelled 共六处钩子清理内联 `height`，而且**内联 `transition-duration` 会绕过 `prefers-reduced-motion` 的覆写**（那是在 `App.vue` 里把 `--ok-motion-*` 归零实现的）。纯 CSS + token 让 R5.9 自动成立。
- 附加的淡入与位移走 `enter-from` / `leave-to` 的 class：`opacity: 0` + `transform: translateY(-4px)`（≤4px，合规）。**不做** scale、blur、阴影。

**契约修订（`DESIGN.md` §6）**：在例外清单里加第二条 —— **可折叠内容块的开合**（`grid-template-rows: 0fr ↔ 1fr`），边界四條：① 只用于 disclosure 型开合，不用于 hover / 装饰；② 时长固定 `--ok-motion-base`；③ 过渡期 `overflow: hidden` 把重排锁在面板的滚动容器内，不牵动面板外；④ 必须有 `prefers-reduced-motion` 路径（用 token，自动归零）。

**reduced-motion 的可感知性**：token 归零后过渡时长 0.01ms，但**文案与箭头翻转仍在** —— 符合 `animate.md` 的「reduced motion 是更少更轻，不是取消有意义的反馈」。

### D7 文档落点

| 文件 | 动作 |
| --- | --- |
| `docs/adr/0033-per-token-romaji-and-subtitle-translation-display.md` | **新建**。记三条决策：① 句级罗马音在**分词面板**改按分词分段、滚动歌词保持逐假名单位（**两条口径刻意不同源**，含"断词随分词词典变化"的代价）；② 视频字幕译文开关是**独立偏好**，不与音频翻译共享/互斥；③ 歌词/字幕正文禁选、元信息页签除外。附 R4 的读取路径规则。 |
| `docs/adr/0029-subtitle-ingestion-policy.md` | §4 下补一条**注记**（不改原文）：译文只作展示 ≠ 只有字幕面板能取；**任何**展示面（含分词面板的句级卡片）都必须走 `fileResolver` 的文件读取路径，**不得**在 DB 里找译文。已真实绊倒过一次。 |
| `CONTEXT.md` | 新增两个术语：**字幕列表（Subtitle List）** = 视频播放面板下半的可滚动字幕面（现有 `_Avoid_` 把"字幕面板"列为避免叫法，需要一个正面词）；**滚动歌词（Scrolling Lyrics）** = 播放面板的实时歌词面。两者都是**非路由界面**的子区块。 |
| `docs/glossary.md` | 重写 Romaji 一条：现行有两种口径 —— **按假名单位（per-kana-unit）**= `formatKanaAsSpacedRomaji`，服务滚动歌词；**按分词（per-token）**= `buildPerTokenRomajiText`，服务分词面板句级串。 |
| `change-log/0.32.0.md` | 新建（次版本提升：功能改动）。含"升级注意"：罗马音分段口径变化、译文开关默认值。 |

### D8 版本号

`change-log` 最新为 **0.31.0** → 本次 **0.32.0**。`package.json` 的版本号按仓库惯例**不动**（change-log 编号即发布版本）。

## 3. 数据流（只有 R4 新增了一条读取路径）

```
【R4 视频条目的分词面板译文】
                                       ┌─ 音频条目 ─→ song_lyrics（正文轨 + 译文行）
GET /api/line-tokens?songId&time       │              └─ translationRow?.raw_text        ← 行为不变
  → handleLineTokens ─→ SELECT song_lyrics (含 media_kind)
                                       └─ 视频条目 ─→ readLyricsMetadataFile(dbPath, songId)
                                                      → resolveTextPath（= 字幕文件）
                                                      → parseSubtitle（含译文轨 timedCandidates）
                                                      → buildLyricsEntries（同时间戳分组挑主行）
                                                      → pickTranslationTextAtTime(entries, time)
                                                      ↑ 与视频字幕面板**同一个** buildLyricsEntries
  → LineTokensResult.translationText
  → useTokenization（内存 Map 缓存 songId:time）
  → TokenizationPanel 当前行卡片（D6 的 v-if 控制整块显隐）
```

其余三条改动都是纯前端状态/样式，不产生新数据流。

### D10 字幕列表的「手动滚动意图」必须有时限（实机 bug 修复）

**现象**：字幕列表被鼠标滚过一次后，该条目期间**自动跟随永久失效**。

**根因（一行）**：`VideoPlaybackPanel` 的 `isFollowingSuppressed` 是**无时限的布尔量** —— `markManualScroll` 置 `true`，只在「点行」(`onRowClick`) 与「换条目」(`watch(songId)`) 两处复位。于是 `centerRow` 的 `if (index < 0 || isFollowingSuppressed.value) return;` 后续全部早退。

**既有正确实现（同仓、同手势）**：`useLyricsTimeline` 有**两层时限** ——

| 机制 | 值 | 作用 |
| --- | --- | --- |
| `hasManualLyricScrollIntent` + 计时器 | **320ms** | 窗口内不抢位置（`requestActiveLyricCenter` 的有界重试会跳过） |
| `onLyricsScroll` 里的稳定计时器 | **850ms** | 用户停手后 → `scrollLyricLineToCenter(activeIndex)` 自动回中 |

字幕列表漏的就是这层时限。**修法：把永久布尔量换成有时间窗的意图标记，并在窗口结束时回中。**

**实现**（`TokenizationPanel` 无关，全在 `VideoPlaybackPanel.vue`）：

```ts
/** 手动滚动之后「听播放的」的延迟。对齐滚动歌词面板的 850ms 稳定窗。 */
const MANUAL_SCROLL_SETTLE_MS = 850;

/** ⚠️ 必须是**有时间窗**的意图标记，不能是永久布尔量（0.32.0 修过的 bug）。 */
let hasManualScrollIntent = false;
let manualScrollIntentTimer: number | null = null;
/** 用户**开始**滚走那一刻的"当前行"：窗口结束时若它变了，说明这期间有 seek 挪走了当前位置。 */
let manualScrollIntentIndexAtArm = -1;

const scheduleFollowResume = () => {
  if (manualScrollIntentTimer !== null) window.clearTimeout(manualScrollIntentTimer);
  manualScrollIntentTimer = window.setTimeout(() => {
    manualScrollIntentTimer = null;
    hasManualScrollIntent = false;
    // 三个条件：跟随面 且（在播 或 窗内当前行被 seek 挪过）。
    // 「搜索页那份是静态定位面」（follow:false）与「暂停时用户正在读，别拽他」各占一条；
    // 第三条补的漏：窗内 watch(activeIndex) 被抑制、窗后又因未在播跳过补偿 →
    // 「暂停着拖底栏进度跳行」会让列表一直停在用户读到的旧位置。
    const changedWhileSuppressed = activeIndex.value !== manualScrollIntentIndexAtArm;
    if (props.follow && (props.isPlaying || changedWhileSuppressed)) {
      centerRow(activeIndex.value, 'smooth');
    }
  }, MANUAL_SCROLL_SETTLE_MS);
};

const markManualScroll = () => {
  // ⚠️ 只在**从干净态开始**这一次手动滚动时记基线；后续 wheel/scroll 续期不刷新它，
  // 否则「窗内当前行变过」会被后到的输入抹掉，暂停态 seek 的补偿又漏了。
  if (!hasManualScrollIntent) manualScrollIntentIndexAtArm = activeIndex.value;
  hasManualScrollIntent = true;
  // 正在飞行的平滑滚动会继续每 16ms 改写 scrollTop，把用户的手动滚动拽回去 —— 必须打断。
  const container = scrollerRef.value;
  if (container) cancelSmoothScroll(container);
  scheduleFollowResume();
};

/** 滚动事件续期：拖滚动条 / 触控板惯性期间不得被拽走。只续「手动意图」引发的滚动。 */
const onScrollerScroll = () => {
  if (!hasManualScrollIntent) return;   // 程序化滚动不参与（否则回中会自续期，形成回中不了的死锁）
  scheduleFollowResume();
};
```

- 模板滚动容器加 `@scroll.passive="onScrollerScroll"`；`centerRow` 的早退条件改成 `hasManualScrollIntent`。
- `onRowClick` / `watch(songId)` 改为「**取消计时器** + 清标记」（点行 = 显式"带我去那儿"，换条目 = 旧意图不再适用）。
- `onBeforeUnmount` 清计时器。
- 从 `../utils/smoothScroll.js` 导入 `cancelSmoothScroll`（**复用既有实现，不另写**）。

**为什么是「三个条件」而不是照抄音频侧的"无条件回中"**：音频侧无条件回中，是因为歌词面板一直在"跟随"语境里；字幕列表有**两个宿主**，搜索页那份是 `follow: false` 的**静态定位面**，无条件回中会给它新增一种它从来没有过的追播行为。暂停时无条件回中则会把正在读字幕的用户拽走 —— 而"后续**播放**时自动定位"正是用户的原话。

补上的第三个条件 `changedWhileSuppressed` 修的是一个更窄的漏（质检发现）：**暂停 + 窗口内 seek**。此时 `watch(activeIndex)` 因意图窗被抑制、窗口结束时又因 `isPlaying === false` 跳过补偿 —— 两条路都不补，于是"当前行已被底栏进度条挪走、列表还停在用户读到的地方"要等恢复播放才修好。判据很干净：**用户开始滚走那一刻记下当前行，窗口结束时它变了就说明有新信息，位置是陈旧的**。

**不影响手动滚动的三条保证**：① 只认 `wheel` / `pointerdown` / `touchstart` 三个真实输入事件，程序化滚动不置位；② 滚动事件**续期**稳定计时器，拖多久都不会中途被拽；③ 置位时立刻 `cancelSmoothScroll`，打断在飞的动画（否则它会跟用户的手打架）。

**刻意不动**：`LyricsMetadataPanel`（歌词元信息）有同类形状（无时限、只在换定位目标时复位），但它是**静态命中面**，语义可辩、且它有"只有定位目标真变才重置"的既有约定 —— 本次不动，只在报告里点出。

## 4. 被否决的方案

| 方案 | 否决理由 |
| --- | --- |
| 视频翻译开关**共享**音频的 `showLyricTranslation` | 音频侧一开「罗马音」就把该 ref 顶成 false → 视频字幕译文跟着消失，用户会当成 bug（Q2 已确认独立） |
| 视频面板做**两枚** pill（翻译 + 罗马音） | 视频面板不做注音/罗马音是既定的范围（ADR-0027~0032），第二枚永远是死按钮 |
| 把译文轨**写进 `song_lyrics`** | 直接撞 ADR-0029 §4 红线：中文字幕会污染 `lang='ja'` 词频与五十音页 |
| 让 **renderer** 把译文当参数传给 `/api/line-tokens` | 译文数据在播放面板的 entries 里，但分词面板在左栏、不持有它；把播放上下文的数据塞进分词面板 = 跨上下文耦合，还要为搜索页宿主再补一条 |
| 音频也改为读文件取译文（"统一口径"） | 音频今天没有缺陷；且 LRC 的署名行仍在文件里而不在库中，改读取路径会让它们有资格被配成译文 —— 是行为变化而非修复（R4.5） |
| 给 `readLyricsMetadataFile` 加 entries 缓存 | 按 ADR-0018 必须挂 `getCorpusRevision()` + 订阅 `onCorpusChanged`，成本远大于当前收益（R4.7 / I5） |
| 改 `buildRomajiTextWithFallback` 让两处统一按分词 | 会违反 I4（用户明确要求滚动歌词保持逐拍）。必须**分叉**出新函数 |
| 在 `formatKanaAsSpacedRomaji` 加 `mode` 参数 | 该函数的语义是"逐假名单位空格分隔"，加模式会变成双职责；新口径连**转换函数**都不同（整词 wanakana），不是同一个函数的开关 |
| 撒 `user-select: none` 到 `NowPlayingOverlay` 右栏容器 | 会连带禁掉 `LyricsMetadataPanel` 的选择性（它自述"只读，可选择复制"），违反 R2.3 |
| 拦截 `copy` / `keydown` 事件来"确保"不可复制 | `user-select: none` 已足够；拦截会误伤输入框、词条弹窗与全局快捷键 |
| 分词面板的开关放进左栏页签行 | 页签行已经在管整块的显隐（队列 / 分词），把卡片显隐混进去会让"两个开关管一件事" |
| 直接删掉句级罗马音汇总串 | 用户要的是"显示**方式**改为"，且连读视图与卡片分解视图不冗余 |
| 卡片显隐用 `v-show` + `<Transition>` | `display: none` 没有可过渡的中间态（`Transition` 的 enter/leave 在 `v-show` 下到不了可见帧）。改用「保持挂载 + 类切换」（D9） |
| 卡片显隐用 JS 量高 + 内联 `transition-duration` | 要维护六处钩子清理内联 `height`；更关键：内联时长**绕过** `App.vue` 里 `--ok-motion-*` 归零的 reduced-motion 覆写 |
| `max-height: 0 ↔ 2000px` 的老套路 | 缓动曲线与真实高度无关 —— 收起时前段几乎不动、末段突然到位；且 `2000px` 是个魔数 |
| 只淡入淡出、不动高度 | 不做高度就留一个空洞，用户读到的是"内容消失了"而不是"收起了"；也不是用户要的下拉框效果 |
| 把卡片做成 `position: absolute` 的真下拉浮层 | 会盖住 token 网格 —— 卡片是常驻信息面板，不是临时浮层 |
| 移除 pill 后仍用底色/边框表达开关状态 | 那就又变回一个没有文字的 pill；文本控件的状态只能靠**文案 + 箭头方向 + `aria-expanded`**（R5.6） |

## 5. 风险与回滚

| 风险 | 影响 | 处置 |
| --- | --- | --- |
| `readLyricsMetadataFile` 每次切行都读+解析字幕文件 | 长视频里切行可能变卡 | 先实机实测；卡就另开任务按 ADR-0018 补缓存。回滚点：`handleLineTokens` 视频分支退回 `translationRow?.raw_text`（一行） |
| `VideoPlaybackPanel` 根加 `relative` 后浮层位置与预期不符（比如上浮到视频舞台上） | UI 落点错 | 浮层锚 `bottom-3` 在整面板右下；字幕区占下半 44%，实测确认落在字幕区。若不满意改锚到字幕区外套一层 `relative` 包裹（不改滚动容器） |
| 句级罗马音改口径后"读起来不像原来的" | 观感变化（预期内） | AC7 明确定义新样例；`がっこう`→`gakkou` 这类促音/长音变化在 change-log 的「升级注意」里写明 |
| `tokens[].romaji` 与句级串不再严格等于"join" | 有人会想"统一" | 已在 D4 写明理由（标点被排除出网格、拉丁词不重复显示），ADR-0033 记录 |
| 加了 `select-none` 后用户想复制歌词 | 能力被移除 | 这是**需求**；歌词元信息页签仍提供选择与 3 个复制按钮，能力没有全局消失 |

**回滚点**（`implement.md` 有对应阶段）：
- A：R2 禁选（两行 class）—— 独立，可单独 revert。
- B：R3 罗马音（jp-nlp 新函数 + 一处调用）—— 独立；回滚后需重跑 `pnpm build`。
- C：R4 译文读取路径（一处分支 + 一个纯函数）—— 独立；回滚后 `translationText` 恢复为 undefined（即回到"视频无译文"）。
- D：R1 + R5 两个开关（偏好 + 两个组件）—— 互相独立，可分别 revert；两者都成对改了「SFC props + `types/ui.ts`」，revert 时必须成对。

## 6. 验证策略

**可在沙箱内做的**
- `pnpm build`（包 dist，jp-nlp 新导出必须编译过）→ `pnpm --filter @okashi/desktop build` → `pnpm typecheck` → `pnpm test`。
- `buildPerTokenRomajiText` 的**纯函数直测**：用 tsx 直接跑「心配/し/て」「がっこう」`ー`「、」纯拉丁词三组，断言 `shinpai shi te` / `gakkou` / 标点被跳过。这是本任务唯一能脱离实机验的口径，必须做。
- `pickTranslationTextAtTime` 的纯函数直测：喂真实 ASS 的 `timedCandidates`（`resource/*.chs.ass`）→ 断言 `0:00:31.34` 取到「都已经中午了啊…」。
- 生产读路径取证（沿用 `outputs/verify-ac2.mts` 的手法）：`initializeServices()` 后直接调 `handleLineTokens(videoSongId, 31.34)`，断言 `translationText` 有值且与 `readLyricsMetadataFile` 的对应 entry 逐字相同。

**必须实机（AC1–AC10）**
⚠️ 门禁**不检查 `.vue` 类型**，且两个新开关的落点、浮层位置、`select-none` 的作用域都只在真实 DOM 里可验。⚠️ 已知环境坑：**沙箱内 Electron 起不来**（GPU 进程崩溃），需请用户在交互式终端跑 `pnpm dev:desktop` 后接管 CDP。验证视频时必须去掉 `--disable-gpu`。
