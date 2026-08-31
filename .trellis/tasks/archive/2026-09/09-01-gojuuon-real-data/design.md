# 技术设计：五十音页面真实数据改造

## 1. 边界总览

本任务**纯渲染层改造**（`apps/desktop/src/renderer` + `apps/desktop/src/types`），不改 `packages/*`、不改主进程、不改数据库。复用四个现有接口：

| 用途 | 接口 | 现有调用范例 |
|---|---|---|
| 单词全集（词典形+读音+罗马音） | `window.okashi.wordStats({scope:'library', pos:'content', limit:0})`，回退 `GET /api/word-stats` | `useWordStats.ts` |
| 单词 → 含该词歌词句（按歌曲分组） | `window.okashi.search(word)`，回退 `GET /api/search?word=` | `useSearch.ts` |
| 歌曲全部歌词行（算句尾时间） | `GET /api/song-lines?songId=` | `App.vue fetchSongLines` |
| 任意歌曲音频流 | `http://localhost:3001/api/audio-file?songId=` | `useAudioPlayer.playResult` |

关键事实：
- `wordStats` 的 `reading` 是众数平假名读音（含 JMdict 原型读音修正）；`COALESCE(NULLIF(reading,'*'), surface)` 意味着个别词读音会回退成汉字字面 —— 前端必须过滤。
- `/api/word-stats` 响应已带 `romaji`（`toRomajiFromKana`），组内排序直接用该字段。
- `/api/search` 返回 `{ results: GroupedSearchResult[], query }`，`results` 已按歌曲分组 —— 手风琴展开内容直接复用，无需再加工。
- `useShadowReading` 是工厂（每次调用产生独立 `new Audio()` 实例），其 `activeAudioUrl` 是传入的 ref —— 这允许为五十音创建**第二个实例**并喂任意歌曲的 URL。

## 2. 数据流

```
[页面加载]
  wordStats(library, content, limit=0)
    → 过滤: reading 为纯平假名 (/^[\u3040-\u309F]+$/，排除 *、汉字回退、空)
    → 缓存 entries: GojuuonWordEntry[]（composable 生命周期）

[选中假名 kana]
  开头组 = entries.filter(e => e.reading.startsWith(kana))
  包含组 = entries.filter(e => e.reading.includes(kana) && !e.reading.startsWith(kana))
  各自按 romaji 升序（同 romaji 按 word 稳定排序）
  （浊音严格：がっこう 首字符 が ∉ 46 音格子，天然不进任何开头组；
    拗音天然：きょうしつ.startsWith('き') === true）

[展开单词 word]（首次）
  并行:
    search(word)                      → 歌词句（按歌曲分组）
    song-lines(songId) × N（该词出现的每首歌） → 句尾时间
  缓存于 Map<word, { groups, linesBySong }>

[点击歌词句 (songId, time, key)]
  end = linesBySong[songId] 中 time 的下一句 time，无则 null（影子播放回退 5 秒）
  gojuuonAudioUrl = audio-file?songId=...
  影子实例.playSingleLine(time, end, key)   // 内部 pauseMainAudio()
```

词性口径：`pos:'content'`（与歌词统计默认一致；排除助词/助动词/接续词等机能词，避免 は・を・の 淹没列表）。

## 3. 单句播放状态机

状态：`idle | playing(key) | paused(key)`，key = `${songId}@${time}`。

| 事件 | 处理 |
|---|---|
| 点击句子 A（idle 或 key≠A） | `playSingleLine` 播 A |
| 点击播放中的 A | 暂停（新增 `pauseShadowReading`） |
| 点击暂停中的 A | 继续（新增 `resumeShadowReading`） |
| A 播到句尾 | 影子播放自动清理 → idle |
| 收起含 A 的单词 / 切换假名 / 离开页面 | `stopShadowReading` → idle |

点击路由在 App.vue 的 handler 里完成（读 `shadowActiveKey`/`isShadowPlaying`/`isShadowPaused` 决定 play/pause/resume），`useShadowReading` 原有的"同 key 再点 = 停止"语义保持不变（正在播放页右键菜单依赖它）。

## 4. useShadowReading 增量扩展

只加不改（`apps/desktop/src/renderer/composables/useShadowReading.ts`）：

```ts
const isShadowPaused = ref(false);

const pauseShadowReading = () => {
  if (!isShadowPlaying.value || isShadowPaused.value) return;
  shadowAudio.pause();
  isShadowPaused.value = true;
};

const resumeShadowReading = () => {
  if (!isShadowPlaying.value || !isShadowPaused.value) return;
  void shadowAudio.play();
  isShadowPaused.value = false;
};
// cleanup() 中重置 isShadowPaused = false；startPlayback 走原逻辑（同 key 仍是停止）
```

`timeupdate` 监听在暂停期间不触发、恢复后继续生效，句尾停止逻辑无需改动。返回值新增 `isShadowPaused / pauseShadowReading / resumeShadowReading`。

## 5. 组件与文件契约

沿用仓库模式：**App.vue 持 composable 与播放 handler，视图保持展示型（props in / emits out）**。

### 修改/新增文件

| 文件 | 动作 | 说明 |
|---|---|---|
| `src/renderer/data/gojuuon.ts` | 新增 | `GOJUUON_GRID`（从 mockData 迁来）、`HIRAGANA_TO_KATAKANA` 映射、`KanaDisplayMode = 'hiragana' \| 'katakana' \| 'contrast'` |
| `src/types/gojuuon.ts` | 新增 | `GojuuonWordEntry { word, reading, romaji, count }`、`GojuuonWordLyrics { groups: GroupedSearchResult[], linesBySong: Record<string, SongLine[]> }` |
| `src/renderer/composables/useGojuuon.ts` | 重写 | 见下方职责 |
| `src/renderer/composables/useShadowReading.ts` | 扩展 | 第 4 节 |
| `src/renderer/views/GojuuonView.vue` | 重写 | 左右两栏布局；Tabs（shadcn-vue `ui/tabs`）切换显示模式；左图右词 |
| `src/renderer/components/gojuuon/KanaTile.vue` | 重写 | props: `kana, mode, selected`；按 mode 渲染；选中态高亮 |
| `src/renderer/components/gojuuon/GojuuonWordPanel.vue` | 新增 | 右栏：头部总数、两个分组、空态/引导态、滚动容器（`ok-scroll`） |
| `src/renderer/components/gojuuon/GojuuonWordItem.vue` | 新增 | 手风琴项：词头（词典形+读音+chevron）+ 展开区（按歌曲分组的歌词行、加载/错误态） |
| `src/renderer/components/ui/accordion/` | 新增 | `npx shadcn-vue@latest add accordion`（reka-ui 已在依赖中）；若 CLI 不可用则退化为本地极简实现（button + v-show，样式对齐现有卡片） |
| `src/renderer/App.vue` | 修改 | 第二个影子实例 + `gojuuonLinePlayback` handler 传给 GojuuonView；移除旧 `gojuuon-words` 全部接线 |
| `src/renderer/types/ui.ts` | 修改 | 删 `gojuuon-words` ViewId、`GojuuonWord`、`ViewParams.kana` |
| `src/renderer/composables/useNavigation.ts` | 修改 | 删 `gojuuon-words` 返回分支 |
| `src/renderer/data/mockData.ts` | 修改 | 删 `MOCK_GOJUUON_WORDS` 与 `GOJUUON_GRID`（迁至 data/gojuuon.ts） |
| `src/renderer/views/GojuuonWordListView.vue` | 删除 | — |

### useGojuuon 职责（重写）

状态：`displayMode`、`selectedKana`（平假名规范形）、`entries`、`isLoading`、`loadError`、`expandedWord`（string|null，单开）、`lyricsCache: Map<word, GojuuonWordLyrics>`、`lyricsLoading/Error: Map<word, ...>`、请求序号防竞态（参照 `useWordStats.requestSeq`）。

导出：`displayMode / setDisplayMode / selectedKana / selectKana(kana) / startsGroup / containsGroup / totalCount（computed） / expandedWord / toggleWord(word) / getWordLyrics(word) / stopPlaybackHint`（收起/切换时由 App.vue 的 stop handler 处理播放，composable 只管数据态）。

`selectKana` 与 `toggleWord` 收起时 emit/回调通知 App.vue 停止播放（通过 App.vue 包装函数注入，保持 composable 不触碰音频）。

### GojuuonView props（App.vue 注入）

```
来自 useGojuuon 的全部展示状态（平铺，仿 WordStatsView 模式）
playLine: (songId, time, end, key) => void
pauseLine: () => void
resumeLine: () => void
linePlayState: { activeKey: string; isPlaying: boolean; isPaused: boolean }
formatTime: (s: number) => string
```

歌词行按钮点击 → App.vue handler 按第 3 节状态机路由。行内播放按钮显示 `Play/Pause` Lucide 图标（`activeKey` 匹配该行时）。

## 6. 布局

- 容器 `flex h-full gap-6 p-6`；左栏 `w-[420px] shrink-0 flex flex-col`（Tabs + 网格），右栏 `min-w-0 flex-1`。
- 网格保持 `grid-cols-5 gap-3`，格子 `aspect-square`；や行/わ行 3 格自然左对齐（与现有一致，不补空位）。
- 对照模式格子内：平假名 `text-2xl` + 片假名 `text-xs text-[var(--ok-text-muted)]` 垂直排布。
- 选中格：`border-[var(--ok-brand-text)]` + `bg-[var(--ok-brand-subtle)]`（对齐现有品牌色用法）。

## 7. 移除清单（精确）

- `App.vue`：`GojuuonWordListView` import/模板分支、`gojuuonKana`/`gojuuonWords` computed、`onSelectGojuuonWord`、`pageTitle` 中 `gojuuon-words` 特判、`select-kana` 跳转改为本页内选中。
- `types/ui.ts`：`'gojuuon-words'`、`GojuuonWord`、`ViewParams.kana`。
- `useNavigation.ts:35` 附近 `gojuuon-words` 返回分支。
- `mockData.ts`：`MOCK_GOJUUON_WORDS`（`GOJUUON_GRID` 迁出）。
- `GojuuonView.vue` 中的 `MockBadge`。
- `views/GojuuonWordListView.vue` 文件删除。

## 8. 风险与对策

| 风险 | 对策 |
|---|---|
| 影子播放切歌换 `src` 时需重新缓冲，句首可能有零点几秒延迟 | 接受（与主播放器换歌行为一致）；实现后实测延迟量级 |
| 两个影子实例并存（正在播放页 + 五十音）理论上可同时出声 | 五十音实例在离开页面时强制 `stopShadowReading`；正在播放覆盖层打开时五十音已不可交互，实际互斥 |
| 读音过滤误杀（个别词 JMdict 修正后仍是汉字） | 纯平假名正则白名单即预期行为（PRD 第 13 条），空态兜底 |
| shadcn-vue CLI 拉取失败（私有源/网络） | 退化为本地极简手风琴（button + v-show），样式对齐现有卡片；在 implement 中设检查点 |
| 大词库时 wordStats 全量拉取体积 | 当前量级 ~1.5MB 可接受；composable 生命周期缓存，仅首次进入页面拉一次 |

## 9. 不做的事

- 不新增后端接口/表/索引（匹配计算在渲染层，词量级小）。
- 不做浊音/半浊音/拗音独立行扩展。
- 不做单词收藏、Anki、翻译/罗马音展示。
- 不持久化显示模式与选中假名（刷新回到未选中初始态）。
