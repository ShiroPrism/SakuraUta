# ADR-0033: 罗马音两条口径、视频译文开关独立、歌词与字幕正文禁选

- 状态：已接受（2026-09-20）；修订（2026-11-14）：滚动歌词的罗马音行**只对含日文文字的行产出**，纯拉丁 / 韩文行不再把原文原样回显，见决策 1 的修订条；修订（2026-11-29）：歌词元信息顶部移除只读 / 编辑备注，来源行改为两列并支持本地定位与 YouTube 外链
- 相关：ADR-0029（字幕入库口径 —— 译文轨不入库）、ADR-0017（歌词文字判定与统计口径）、ADR-0018（曲库版本与派生缓存）、ADR-0027/0032（媒体模型 / 视频面板）、ADR-0021/0022（状态归属与组合根）、ADR-0012/0014（设计系统克制）
- **反转**：`apps/desktop/src/renderer/components/VideoPlaybackPanel.vue` 头注释第 2 点原文「不做工具栏（翻译/罗马音/时间轴/多选/复制是歌词学习能力）」—— 本次**只**反转其中的「翻译」一项，罗马音/时间轴/多选/复制仍然不做。已在原地留痕。

> **修订注记（2026-11-17）**：字幕 `text` / `translation` 的角色由 ADR-0066 的解析层分层推断提供；`timedCandidates` 仍只负责排序，`buildLyricsEntries` 仍只取组内第 1 条正文、第 2 条译文。译文只在展示层、走 `fileResolver` 读原文件的约束不变。

> **修订注记（2026-11-29）**：歌词元信息面板顶部已移除「只读，可选择复制」与编辑模式备注；面板仍保留 `select-text` 与复制按钮，决策 3 的例外依据不变（只是不再引用已删除文案）。来源行改为两列：本地文件来源可点击定位，在线来源保持纯文本；`[yt:]` / `[youtube:]` 标签只在主进程解析为规范外链后渲染为 `<a>`。

## 背景

四件事凑在一次发布里，它们共享一个性质：**同一个界面区域里"要不要显示某样东西"的口径，此前从来没被显式命名过**，于是每次改动都要重新猜一遍。

1. **罗马音有两种合理的分段方式，而应用里只有一种。** 句级罗马音全应用只有一个组装点：`buildRomajiTextWithFallback`（`apps/desktop/src/main/services/songLibraryService.ts`）。它先 `tokens.map(reading).join('')` —— **把 token 边界抹掉** —— 再交给 `formatKanaAsSpacedRomaji`（`packages/jp-nlp/src/romaji.ts`）逐假名空格拼接。于是「心配して」输出 `shi n pa i shi te`：每一拍一格，读起来像音调谱，但看不出词在哪里断。而分词面板的用途恰恰是**看词**，所以 `shinpai shi te` 才对；滚动歌词的用途是跟唱，逐拍反而更好。**两种需求都成立，此前只有一种实现，谁也没把这件事写下来。**
2. **视频字幕的译文一直是无条件显示的。** `VideoPlaybackPanel` 里译文 span 的 `v-if` 只看 `entry.translationText`，没有任何开关 —— 而音频侧滚动歌词早就有一枚「翻译」pill，且它与「罗马音」互斥。
3. **歌词/字幕正文可以被拖选复制。** 全仓没有任何全局 `user-select` 规则，只有零散几处 `select-none`（标题栏、菜单）与一处 `select-text`（歌词元信息页签，自述「只读，可选择复制」）。歌词面板与字幕面板的正文因此默认可选。
4. **视频条目的分词面板拿不到译文 —— 这不是漏数据，是取数路径错了。** 链路上明确的既有决策与实现打架：
   - **入库**：`packages/indexer/src/index.ts` 对字幕做 `parsed.lines.filter((line) => line.role === 'text')` —— 译文轨**不入库**（ADR-0029 §4 的红线，为的是让「中文字幕污染 `lang='ja'` 词频」在结构上不可能发生）；
   - **取数**：`handleLineTokens` 从 `song_lyrics` 里找同时间戳的「不含假名」那条当译文 —— 它在赌"译文本就在库里"。

   音频之所以正常，是因为 `parseLrcWithStats` **不做** role 过滤，双语 LRC 的译文行**恰好也入库了**。也就是说这条代码路径一直是"靠巧合工作"的。视频条目在结构上不可能取到 —— `translationText` 恒 `undefined`，而 `TokenizationPanel` 里那段渲染代码早就写好了，永远拿不到值。

   > **修订注记（2026-10-24）**：译文行“入库供音频展示”与“可被搜索”已拆开。
   > 译文行仍保留在 `song_lyrics`，但不再拥有 `lyric_tokens`；角色判定由
   > `@okashi/core` 的 `classifyTimedLyricLines` 统一，索引阶段一、`enrichTokens`、
   > 增量清理与远程投影共用。`change-log/0.55.2.md` 记录了现场与验证。

## 决策

### 1. 句级罗马音**两条口径**，各自服务一块面板，刻意不同源

| 口径 | 实现 | 服务面 | 样例（心配して / がっこう / コーヒー） |
| --- | --- | --- | --- |
| **按假名单位**（per-kana-unit） | `formatKanaAsSpacedRomaji` | 滚动歌词的罗马音行（`/api/song-lines` 的 `romajiText`） | `shi n pa i shi te` / `ga 'k ko u` / `ko ー hi ー` |
| **按分词**（per-token） | `buildPerTokenRomajiText`（本次新增） | 分词面板「当前行卡片」的句级串（`/api/line-tokens` 的 `romajiText`） | `shinpai shi te` / `gakkou` / `koohii`（片假名读音） |

- 两条口径**并存**，不是过渡态。分叉点落在 `handleSongLines` 与 `handleLineTokens` 各自的调用上 —— 而**不是**给 `buildRomajiTextWithFallback` 加模式参数。理由：两者的**转换函数本身就不同**（一个是逐假名 unit、一个是整词 wanakana），不是一个函数的开关。
- **修订（2026-11-14）**：滚动歌词的罗马音行**只对含日文文字的行产出**（`containsJapaneseScript`，`packages/jp-nlp`）。纯拉丁 / 韩文行不再走 wanakana 兜底把原文原样「转写」回来 —— 此前开启罗马音会让英文原文显示两遍；歌词元信息侧因为无日文词元天然没有 `romajiText`，所以一直是正常的。
- 逐分词的实现规则（三条）：
  1. 有 `reading` → 整词 `wanakana.toRomaji`；
  2. 转换结果不含 `[A-Za-z0-9]`（纯标点、单独的长音符等）→ 退到词形判断；
  3. 词形也不含 `[A-Za-z0-9]` → **跳过**（不占位、不产生空空格）。
- ⚠️ 逐分词口径**刻意不做 `toHiragana`**，而 `formatKanaAsSpacedRomaji` 的第一行就做了。两个理由，缺一不可：
  1. **不变量**：`tokens[].romaji`（token 卡片上那一行）是 `toRomajiFromKana(reading)`，也不做 `toHiragana`。两边都不做，「句级串 == 各 token 卡片 romaji 的空格连接」才严格成立；一旦句级串单方面做了，长音符处就会出现「上面写 `ko-hi-`、卡片写 `koohii`」的分叉。
  2. **长音正确性**：wanakana 只在**片假名**阶段把 `ー` 双写元音（`コーヒー`→`koohii`），先转平假名会退化成 `ko-hi-`（`ー` 在平假名串里只能原样映射成 `-`）。而库里读到的 `reading` 由 `lindera-analyzer` 做过 `katakanaToHiragana`（是平假名），所以真实数据走 `こーひー`→`ko-hi-`（**与 token 卡片今天的显示一致，不是新引入的怪值**）；片假名输入才拿到 `koohii`。两条都锁进了 `packages/jp-nlp/tests/romaji.test.ts`，防止以后有人"顺手加回 `toHiragana`"。
- **断词随分词词典变化**，这是本决策必须接受的代价：换 IPADIC / NEologd / UniDic 后同一行的切法不同，句级罗马音的分段也会变（`shinpai shi te` vs `shinpaishite`）。滚动歌词那条口径**不受**影响（它本来就抹掉边界）。

### 2. 视频字幕的译文开关是**独立偏好**，不与音频翻译共享、也不参与互斥

- 新增偏好 `showSubtitleTranslation`（`useLyricsDisplay` 持有，**默认 `true` = 显示**，持久化进 `okashi:desktop-settings`）。
- **不共享**音频侧的 `showLyricTranslation`。理由：音频侧「翻译 ↔ 罗马音」是互斥的（`toggleLyricRomaji` 会把 `showLyricTranslation` 置 false）。若两处共用同一个 ref，用户在音频面板点一下「罗马音」就会**连带把视频字幕译文关掉** —— 那是会被告成 bug 的副作用。
- **不参与互斥**，因为视频面板根本不做罗马音（ADR-0027~0032 的既定范围）。那一枚 pill 只是「译文要不要显示」的闸门。
- 形态：字幕列表区**右下角**单枚 pill；class 与音频侧 `LyricsDisplayPanel.vue` 的两枚 pill **逐字一致**（同一套 `--ok-chip-active-*` / `--ok-control-*` 双态）。浮层锚在**面板根**（给它加 `relative`），锚到滚动容器会让按钮跟着内容跑。
- **渲染条件是「这份字幕真的有译文」**（`entries.some(e => Boolean(e.translationText))`），不是「有字幕行」。单语字幕（例如 NanakoRaws 那份 `.srt`）没有译文轨，按"有字幕行"渲染会摆出一枚点了没反应的 pill。该条件**只看数据、不看开关状态** —— 关掉译文后 pill 不会跟着消失，还能点回来。
- 两个宿主（全屏播放面板 / 搜索页右栏）**都**出现，读同一份状态。

### 3. 歌词面板与字幕面板的正文：不可选中、不可复制

- 只落两个**滚动容器**的 `select-none`（`LyricsDisplayPanel` 的歌词滚动区、`VideoPlaybackPanel` 的字幕滚动区）。
- **只加 CSS，不拦截事件**：`user-select: none` 之下选区恒为空、Ctrl+C 无从复制，需求已满足；拦 `copy`/`keydown` 会波及输入框、词条弹窗与全局快捷键，风险非零而收益为零。字幕容器的 `@contextmenu` **不**加 `.prevent`（它没有自定义右键菜单，加它只会白吃掉系统菜单）。
- **例外（两条）**：
  1. **歌词元信息页签保持可选**。`LyricsMetadataPanel` 自带 `select-text` 与三个 `navigator.clipboard` 复制按钮（顶部「只读，可选择复制」文案已于 2026-11-29 移除，见修订注记）；它是 `LyricsDisplayPanel` 的**子组件**，所以"整块撒 `select-none`"会顺手禁掉它。作用域必须落在滚动容器，不能落在面板容器。
  2. **视频字幕容器内的两个错误块**（`video-error` / `video-subtitle-error`）用 `select-text` 反选回来。它们物理上落在 `select-none` 的滚动容器**内部**，且内容是"视频编码无法解码 + 具体错误串" —— 那是要贴进 issue 的东西。判定依据：本决策的对象是"演唱/台词正文"，诊断信息不属此列。
- 不新增全局 `user-select` 规则 —— 「哪些面可选」是逐面的决定，做成全局默认会让下一个人不知道该在哪一层推翻它。

### 4. 分词面板「当前行卡片」有一个显隐控件（含下拉框式开合，并为此修订 DESIGN.md §6）

- 新增偏好 `showTokenSentenceBox`（**默认 `true`**，持久化），**音频/视频共用**（同一块面板，不给视频另开一份）。
- 控制的是**整块**「当前行卡片」：原句 + 注音 + 句级罗马音 + 译文。**token 分词网格不受影响** —— 它是卡片的兄弟节点，不是卡片的一部分。
- 控件**必须排在状态分支链之外**（恒在）。否则「把卡片收起来 → 恰好进了空态/错误态」之后就再也点不回来了。这是本决策第一条硬约束，别为了"只在有内容时显示控件更干净"而移动它。
- 控件形制是**居中的文本控件**（文案随状态在「查看原句 / 隐藏原句」之间切换 + 方向箭头翻转 + `aria-expanded`），**不是** pill 按钮。理由：它是**披露（disclosure）**控件而非"开关一个设置项"——它揭示的是同一面板里的内容，不是一个模式位；pill 的填充底会把它读成后者。状态三重线索也满足 PRODUCT.md「状态不得只依赖颜色」。
- 放这一个控件的理由：左栏只有半屏宽，卡片（2xl 字 + 注音 + 罗马音 + 译文）一展开就吃掉大半高度；收起它是真正有空间价值的行为，同时正好抵消决策 1 与决策 5 让卡片变高变长的代价。

**开合动效**：高度连续过渡（下拉框式）+ 淡入淡出 + ≤4px 位移，`--ok-motion-base`(200ms) + `--ok-ease`。

- **实现是 `grid-template-rows: 1fr ↔ 0fr` 的纯 CSS 折叠**（外层 grid + 内层 `min-height: 0; overflow: hidden`），卡片**保持挂载**，收起态靠类 + `aria-hidden`。卡片内无交互元素，故不需要 `inert`。
- **排除的替代方案**（都试过推理，不是没想到）：`v-if` 卸载无法过渡；`v-show` 的 `display: none` 同样没有中间态；JS 量高 + 内联时长要维护六处钩子，而且内联时长会**绕过** `App.vue` 里把 `--ok-motion-*` 归零的 reduced-motion 覆写；`max-height: 0 ↔ 2000px` 的缓动与真实高度无关。
- reduced-motion 下过渡归零，但**文案与箭头翻转仍在** —— 与 `animate.md`「减少动态效果是更少更轻，不是取消有意义的反馈」一致。

> **⚠️ 为此修订了设计契约**：`DESIGN.md` §6 明文「禁止：布局属性动画」，而本决策的核心手段**就是**布局过渡。§6 原有的唯一例外（底栏进度条 `height`）所依据的判据是「**不触发兄弟节点重排**」，而卡片收起必然让它下方的 token 网格上移 —— 落在该禁令的**正中间**，不是边缘情形。
>
> 处理方式是**修订而不是静默违反**：在 §6 例外清单里加**第 2 条例外（可折叠内容块的开合）**，边界四条 —— ① 只用于 disclosure 型开合，不得用于 hover / 装饰 / 入场编排；② 时长固定 `--ok-motion-base`；③ 过渡期 `overflow: hidden` 把重排锁在滚动容器内；④ 必须走 token（自动继承 reduced-motion）。
>
> 修订的实质理由：这条动效让一次**状态与空间关系的变化变得可读**（收起时下方内容上移，那个位移**就是语义本身**），符合 `impeccable` 的 animate 判据；而禁令的原始意图是压制装饰性重排，不是压制披露。


> **修订注记（2026-10-24，硬性口径）**：同时间戳第 1 条固定为正文、其余为译文，
> 不再按“含假名”挑主行。`fileResolver.buildLyricsEntries` 与 renderer
> `buildDisplayLyricLines` 均使用该规则；含假名的中文译文不会进入 `lyric_tokens`。
> 字幕侧解析候选只做同组 `text → translation` 排序，不改变原文展示顺序。

### 5. 「译文只在展示层存在」是一条**读取路径规则**，不只是入库规则

ADR-0029 §4 说「译文轨不入库，只在展示层作为对应日语行的译文」。本次把它的**推论**写死：

> **任何**要显示译文的展示面（滚动歌词、歌词元信息、视频字幕列表、**以及分词面板的当前行卡片**）都必须走 `fileResolver` 的**读原文件**路径（`readLyricsMetadataFile` → `buildLyricsEntries`）；**不得**从 `song_lyrics` 里找译文。

> **补充（2026-10-24）**：这条“不得从 `song_lyrics` 找译文”的约束与上一条“音频条目继续走 DB”
> 并存，边界是**取数目的**：展示层不得把库行当作可检索正文或第二真相；音频的
> `translationRow?.raw_text` 例外仍成立，但它对应的译文行必须零 token，不能进入搜索/词频。

- 判媒体类型统一走 `resolveSongMediaKind`（本次从私有改为导出）—— 它带 `media_kind` 列的存在性守卫，且与 `readLyricsMetadataFile` **内部用的同一个判别器**，两处不可能分叉。**不要**自己去 `SELECT song_lyrics.media_kind`。
- 「按时间点取哪一条」抽象成纯函数 `pickTranslationTextAtTime(entries, time, tolerance = 0.05)`，只做查表；**分组与挑主行仍然只有 `buildLyricsEntries` 一处实现**。
- 音频条目**继续走 DB**（`translationRow?.raw_text`）不变。不"统一为读文件"的理由不只是省回归面：LRC 的**署名行**在入库时被 ADR-0017 整行排除，但**仍在文件里**，改读取路径会让它们有资格被配成译文 —— 那是行为变化，不是修复。
- 显式接受的代价：`readLyricsMetadataFile` **无缓存**（每次读 + 解析整份字幕文件），而 `handleLineTokens` 是跟着播放行反复请求的。先不引入缓存 —— 一旦加，按 ADR-0018 就得把 `getCorpusRevision()` 入签名并订阅 `onCorpusChanged`，成本远大于收益。实测若卡顿再另开任务。

## 后果

### 正面

- 「罗马音怎么分段」第一次变成**显式命题**：两块面板各自的用途决定了各自的口径，未来想改任何一边都知道另一边是刻意不同的。
- 视频条目的分词面板拿到译文，且与视频字幕面板**逐字相同**（同一条 `buildLyricsEntries`）。
- 译文归并的实现数**没有增加**：仍是 renderer（服务音频滚动歌词）与 main（服务 `/api/lyrics-metadata`，分词面板与字幕面板共用）各一份。ADR-0029 后果 2 的"展示口径内部必须单一"得到保持。
- 视频面板头注释那处"刻意不同"的清单被**原地修正**而不是被绕过，下一个读代码的人不会以为反转是手滑。

### 负面 / 需要接受

1. **换分词词典会改变句级罗马音的分段**（决策 1）。这是"按词显示"的必然代价，不是缺陷。
2. **`/api/line-tokens` 对视频条目每次请求都读+解析整份字幕文件**（决策 5）。无缓存是显式的，压缩空间留给实测。
3. **面板内不能再复制歌词文本**。这是需求本身；复制能力没有全局消失 —— 歌词元信息页签仍可选择并提供三个复制按钮。
4. `resolveSongMediaKind` 由私有转为导出，`fileResolver` 的公开面扩大了一个函数。这是为了让"列存在性守卫"只有一份；代价可接受。
5. **`DESIGN.md` §6 从"一条例外"变成"两条例外"**（决策 4）。这是本 ADR 唯一改动的**设计契约**，也是唯一需要留意的下游影响：后来者若看到 `grid-template-rows` 过渡，应当先读 §6 例外 2 的四条边界，而不是照抄到 hover 或入场动效上。

### 未受影响（显式确认）

- 滚动歌词的罗马音行（逐假名单位）**逐字未变** —— 已用真实库跑 214 行逐行比对。
- 音频条目的 `translationText` **逐字未变** —— 已用真实库比对有译文/无译文两类样例。
- 索引、schema、分词、扫描、队列、四路互斥、视频行点击定位、字幕居中跟随：一行未动。**不需要重建索引**（罗马音是读时计算的，`lyric_tokens` 没有 romaji 列）。
- 分词调试页：只消费 `token.romaji`（token 粒度），本来就不受影响。

## 备选方案与为何否决

| 方案 | 否决理由 |
| --- | --- |
| 改 `buildRomajiTextWithFallback` 让两处统一按分词 | 会同时改掉滚动歌词的口径（用户明确要求保持"当普通音乐软件的音调读音看"） |
| 在 `formatKanaAsSpacedRomaji` 加 `mode` 参数 | 该函数的语义就是"逐假名单位空格分隔"；且新口径的**转换函数**都不同（整词 wanakana），不是开关能切的事 |
| 逐分词时先 `toHiragana` 再转（初版设计） | 实测会让片假名读音的长音退化成 `ko-hi-`，且与 token 卡片那行分叉。已撤 |
| 视频译文开关**共享**音频的 `showLyricTranslation` | 音频侧一开「罗马音」就把该 ref 顶成 false → 视频字幕译文跟着消失 |
| 视频面板做两枚 pill（翻译 + 罗马音） | 视频面板不做注音/罗马音是既定范围（ADR-0027~0032），第二枚永远是死按钮 |
| 把译文轨**写进 `song_lyrics`** | 直接撞 ADR-0029 §4 红线：中文字幕污染 `lang='ja'` 词频与五十音页 |
| 让 renderer 把译文当参数传给 `/api/line-tokens` | 译文在播放面板的 entries 里，而分词面板在左栏、不持有它；把播放上下文的数据塞进分词面板是跨上下文耦合，还要为搜索页宿主再补一条 |
| 直接 `SELECT song_lyrics.media_kind` 判媒体类型（初版设计） | `media_kind` 是后加列，仓内约定"每次读都过列存在性守卫"；直查会让旧库缺列的兜底漏一处，且让 `/api/line-tokens` 在旧库上抛错。已改为复用 `resolveSongMediaKind` |
| 音频也改走读文件取译文 | 音频今天没有缺陷；且会把库外的署名行变成合格的译文候选 —— 是行为变化而非修复 |
| 给 `readLyricsMetadataFile` 加 entries 缓存 | 按 ADR-0018 必须挂曲库版本，成本远大于收益 |
| 撒 `select-none` 到播放面板右栏容器 | 会连带禁掉歌词元信息页签的选择性（它自带 `select-text` 与复制按钮） |
| 字幕容器内的错误块也一并禁选（初版实现的连带结果） | 报错文本是拿来贴进 issue 的；已用 `select-text` 反选回来 |
| 「翻译」pill 按「有字幕行」渲染（初版实现） | 单语字幕没有译文轨，会摆一枚点了没反应的 pill；已收紧为「真的有译文」 |
| 卡片显隐用 `v-if` / `v-show` + `<Transition>` | `v-if` 卸载的元素无法过渡；`v-show` 的 `display: none` 同样没有中间态。改用「保持挂载 + 类切换」（决策 4） |
| 卡片显隐用 JS 量高 + 内联 `transition-duration` | 六处钩子维护内联 `height`；且内联时长**绕过** `--ok-motion-*` 归零的 reduced-motion 覆写 |
| `max-height: 0 ↔ 2000px` | 缓动与真实高度无关：收起时前段几乎不动、末段突然到位；`2000px` 是魔数 |
| 只淡入淡出、不动高度 | 会留一个空洞，读到的是"内容消失了"而非"收起了" |
| 把卡片做成 `position: absolute` 的真下拉浮层 | 会盖住 token 网格 —— 卡片是常驻信息面板，不是临时浮层 |
| 保留 pill，只把内部文案改成「查看原句 / 隐藏原句」 | pill 的填充底把披露控件读成"设置开关"；且与音频侧那两枚 pill 视觉同族却是不同性质的东西 |
| 为动效把 `DESIGN.md` §6 的「禁止布局属性动画」整条删掉 | 禁令压制的是装饰性重排，仍然有效；只该为 disclosure 开一条**有界的**例外 |
| 拦 `copy`/`keydown` 来"确保"不可复制 | `user-select: none` 已足够；拦截会误伤输入框、词条弹窗与全局快捷键 |
| 分词面板的开关放进左栏页签行 | 页签行已在管整块的显隐，把卡片显隐混进去等于两个开关管一件事 |
| 删掉句级罗马音汇总串（改按分词后它与卡片内容重叠） | 卡片是分解视图、汇总串是连读视图，不冗余；且需求是改**显示方式**而非删除 |

## 已知债 / 待办

1. **`/api/line-tokens` 的视频分支每次请求都读+解析字幕文件**（决策 5）。若实测卡顿，按 ADR-0018 补缓存（`getCorpusRevision()` 入签名 + 订阅 `onCorpusChanged`）。
2. **面板内文本不可选之后，用户失去"复制某句歌词"的能力**。若将来要补，正确落点是"在面板上放显式复制动作"（像歌词元信息页签那样走 `navigator.clipboard`），**不是**把 `select-none` 撤回。
3. **`handleLineTokens` 对视频条目走 `song_state.media_kind`，对音频条目走 DB 译文行** —— 同一条 `/api/line-tokens` 内部有两种取译文的方式。这是决策 5 的有意分叉（音频动它有行为风险），不是遗留疏忽；若将来 LRC 也改成"译文只在展示层"，两侧才能收敛。
4. **`コーヒー` 这类词在两类读音下输出不同**（`koohii` vs `ko-hi-`）。根因是 wanakana 只在片假名阶段处理长音，而库里的 reading 是平假名。要统一只能改 `tokens[].romaji` 那一行（本次范围外，且会改 token 卡片的既有显示）。
