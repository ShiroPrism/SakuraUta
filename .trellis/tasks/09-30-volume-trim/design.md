# 设计：音量补偿（Volume Trim，V2 —— 三路 + dB）

配套 `prd.md`（需求与验收）· `implement.md`（执行顺序）。本文讲**技术设计、契约、取舍**。
V1（两路 + 倍数）从未提交，本文是**最终设计**；V1 被否的原因记在 ADR-0040 背景，不在这里重复。

## 1. 现状（V2，已亲自核对）

全应用**只有一个**音量值：`useAudioPlayer.ts:40` 的 `const volume = ref(0.2)` —— 运行时、不持久化、不在设置页。
`grep -n volume useAudioPlayer.ts` 的完整结果（决定了本设计的形状）：

| 行 | 性质 |
| --- | --- |
| `:40` | `const volume = ref(0.2)` —— 主控状态的**所有者** |
| `:247` / `:265` | 写 ref（`onVolumeChange` / `setVolume`），钳 `[0,1]` |
| `:249` / `:267` / `:292` | **写元素**（拖底栏 / 滚轮 / `loadedmetadata`）—— 主 `<audio>` 的三个也是全部元素写入点 |
| `:315` | 返回 `volume`（App.vue `:1044-1049` 解构，供底栏绑定与扇出） |

五个媒体实例：主 `<audio>`（歌曲）、影子一（搜索/歌词单句试听）、影子二（五十音单句）、`<video>`、TTS `<audio>`。
其中**只有主 `<audio>` 与 `<video>` 挂 DOM**；影子（`useShadowReading.ts:37`）与 TTS（`useTtsPlayer.ts` 的
`ensureAudio()`）都是 `new Audio()`，**不挂 DOM**。

全仓**无任何 Web Audio 代码**。所有元素写入都是 `HTMLMediaElement.volume`，钳 `[0,1]`（越界抛 `IndexSizeError`）。

**两条对本设计有决定性的核对结果**：

1. **没有任何地方【读】主 `<audio>` 元素的 `.volume`** —— `grep -rn "\.volume\b"` 在 renderer 下的命中全是传 Vue ref，
   不是读 DOM 属性。⇒ 把元素值从「主控」换成「composed」没有隐藏读者。
2. **`useAudioPlayer` 没有 volume watcher** —— 三个元素写入点都是**事件驱动**的（用户动底栏 / 换源）。
   因为主控只会被它自己响应的那个控件改变。⇒ **补偿是外来输入，必须有新通路**（见 §3）。

## 2. 领域模型：两个平面，三路校准

| 平面 | 概念 | 所有者 | 生命周期 | 控件位置 | 持久化 |
| --- | --- | --- | --- | --- | --- |
| 会话级**主控** | 输出设置（音量 / 倍速） | `useAudioPlayer` | 单次运行 | 底栏（全应用唯一） | ❌ 刻意不持久化 |
| 设备级**校准** | 音量补偿 | `useVolumeTrim` | 跨会话 | 设置页 | ✅ localStorage（存 dB） |

合成关系：`element.volume = clamp(master × dbToLinearGain(trimDb), 0, 1)`，其中 `dbToLinearGain(db) = 10^(db/20)`。

### 主控语义的变更（这是 V2 最重要的一处词汇修正）

V1 能说「主控就是歌曲的电平」，因为歌曲路没有补偿。**现在不能了**：三路都能偏，所以主控的含义降级为
**全路的共同基准** —— 它不再等于任何一个源的电平，只决定"整体推多少"。

一个直接的推论要讲明白，否则会被当成 bug：**主控与歌曲补偿不可分辨**
（`master 0.2 + 歌曲 0 dB` 与 `master 0.4 + 歌曲 −6 dB` 给出相同的歌曲电平）。这不是缺陷，而是调音台的固有性质
（总推子与通道增益本来就是一个自由度两个旋钮）；分工由**持久化边界**钉住：
**配平（相对关系）持久化，会话响度（绝对电平）不持久化。** 重启后你的三路比例原样保留，绝对音量回 `0.2`。

⇒ ADR-0031 的两个不变量仍原样存活：主控仍只有一份、仍不持久化、底栏仍是唯一控件。被持久化的是校准。

### 待写入 `CONTEXT.md` 的词条原文

```markdown
**音量补偿（Volume Trim）**:
按媒体源设定的持久化校准系数，单位是 **dB（按幅度缩放，不是响度）**，与「输出设置」的音量相乘后落到该源的
媒体实例。它修正的是**源与源之间的响度差**（J-pop 平均电平高，视频对白与 TTS 合成波偏低），不是"第二个音量"：
底栏音量是**全路的共同基准**、仍是唯一主控，补偿只改变某个源在基准之下的相对电平。当前存在三路：歌曲、视频、
朗读；两路影子（单句试听与跟读）**强制跟随歌曲**，因为它们是同一份素材的片段，不是独立的源。恒等值是 `0.0 dB`。
_Avoid_: 视频音量、TTS 音量（会被读成各自独立的音量状态，正是 ADR-0031 要消灭的东西）、增益（本概念不做
超过 100% 的真放大）、响度归一化 / LUFS（那是按内容自动对齐，本概念是用户手设的固定幅度系数）
```

「输出设置」条的交叉引用维持 V1 加的那句（仍然正确）。**`docs/glossary.md` 仍不新增**（领域概念归 CONTEXT，
实现取舍归 ADR-0040）。

## 3. 所有权与数据流

### 3.1 为什么歌曲路不能像视频/朗读那样"在组合根造 computed 注入"

`App.vue` 要先有 `audio.volume` 才能造 `songVolume`，而 `useAudioPlayer` 要在构造时就被喂进补偿才能写自己的元素 ——
**把 computed 建在 App.vue 传给 useAudioPlayer 会形成循环依赖**。所以歌曲路的合成必须在 owner 内部完成。

### 3.2 形状

```
utils/volumeTrim.ts        dbToLinearGain(db) · composeVolume(master, gain) · isTrimTruncated(master, db)
  [纯函数，无 Vue 状态]         normalizeVolumeTrimDb(db) · VOLUME_TRIM_DB_{MIN,MAX,DEFAULT,STEP}
        ▲        ▲        ▲
        │        │        └──────────────┐
composables/useVolumeTrim.ts             │
  songVolumeTrimDb / videoVolumeTrimDb / ttsVolumeTrimDb : Ref<number> = 0
        │  （setter 走 normalizeVolumeTrimDb）
        ├────────────────────────────────┼──────────► useUiPreferences({ …, normalizeVolumeTrimDb })
        │                                             localStorage 'okashi:desktop-settings'（存 dB）
        │
        ├── songVolumeTrimDb ──► useAudioPlayer({ songVolumeTrimDb })      ← 必填 option
        │                            └─ 内部：const songVolume = computed(() =>
        │                                  composeVolume(volume.value, dbToLinearGain(options.songVolumeTrimDb.value)))
        │                                三个既有写入点改写 songVolume.value
        │                                ＋ 新增 watch(songVolume, v => el.volume = v)   ← 补偿实时生效的唯一通路
        │                                返回 songVolume
        │
        │        App.vue（组合根，ADR-0022）
        ├─ audio.songVolume ──► useShadowReading({ volume: audio.songVolume })
        │                    └─► useGojuuonLinePlayback({ volume: audio.songVolume })   ← 同一个 computed 对象
        └─ videoVolume = computed(composeVolume(audio.volume, dbToLinearGain(videoTrimDb))) ──► useVideoPlayer
           ttsVolume   = computed(composeVolume(audio.volume, dbToLinearGain(ttsTrimDb)))   ──► useTtsPlayer
```

**要点**：

- **三个歌曲路实例（主 `<audio>` + 两路影子）共享同一个 `audio.songVolume` computed 对象**，不是各造一个。
  影子播的是同一首歌的片段 ⇒ 同源同响度 ⇒ 结构上不允许它们与主播放器取值不同（这是 R7 的全部内容）。
- **影子与视频/朗读四个消费者依旧零改动**：option 类型是 `volume: Ref<number>`，`ComputedRef<number>` 结构上可赋值，
  且全仓**无一处写 `options.volume.value`**（只有 owner 写自己的 `volume.value`：`useAudioPlayer.ts:247,265`）。
  ⇒ 注入只读 computed 完全透明，`useVideoPlayer.ts` 的三个落点（watcher / `attachVideoElement` / `loadedmetadata`）
  **自动继承** composed 值 —— 这是"注入 computed"相对"加第二个 option"的主要收益。
- **`useAudioPlayer.ts` 是 V2 唯一要改的消费者侧文件**，且改动面受 C11 严格约束（见 prd C7/C11）。
  新增那条 `watch(songVolume, …)` 不是冗余：`onVolumeChange` / `setVolume` 只在用户动底栏时跑，
  `handleLoadedMetadata` 只在换源时跑，**改补偿时这两个时机都不发生** ⇒ 没有 watcher 就会出现
  "正在播的歌听不到补偿变化"。
- **为什么不用 `:volume="audio.songVolume"` 模板绑定**（技术上可行 —— Vue 3 的 `shouldSetAsProp` 判据是
  `key in el`，`'volume' in audioEl` 为真，会按 DOM 属性赋值）：那会造出**三个竞争写入者** —— 绑定的值不变时
  Vue 不重写，所以 `loadedmetadata` 的重新断言必须留着；`onVolumeChange` 又是第三个来源。三条通路管一个属性，
  比现状更难推理，且与另外三路（都是 watcher）不同形。**否决。**

## 4. 契约

`utils/volumeTrim.ts` 导出四个纯函数 + 四个常量：

```ts
export const VOLUME_TRIM_DB_MIN = -12;
export const VOLUME_TRIM_DB_MAX = 12;
/** 恒等：0 dB。校准的默认值必须是"不改变任何行为"。 */
export const VOLUME_TRIM_DB_DEFAULT = 0;
export const VOLUME_TRIM_DB_STEP = 0.5;

/** dB（amplitude）→ 线性倍数。非有限回落 1（恒等）。 */
export function dbToLinearGain(db: number): number;

/** 线性元素电平 = clamp(master × gain, 0, 1)。**签名与语义与 V1 完全一致**（吃线性，不吃 dB）。 */
export function composeVolume(master: number, gain: number): number;

/** 补偿是否被上限截掉（决定「已到上限」提示）。 */
export function isTrimTruncated(master: number, trimDb: number): boolean;

/** 越界钳 ±12，非有限回落 0（恒等）；恢复侧与写入侧共用。 */
export function normalizeVolumeTrimDb(value: number): number;
```

### `composeVolume`（V1 五条不变量原样保留）

1. 返回值恒在 `[0,1]`；2. `gain === 1` 时返回钳位后的 master（恒等）；3. 非有限分别回落 `0`(master)/`1`(gain)
（守卫不是多余：`Math.min(1, Math.max(0, NaN))` 得 `NaN`，而 `volume` setter 越界抛 `IndexSizeError`）；
4. **不重复钳 gain 的值域**（那是 `normalizeVolumeTrimDb` 在写入侧与恢复侧的事，重复钳会藏 bug）；5. **不取整**。

⇒ **线性行为的断言集合不必因引入 dB 而重写**，这是「存 dB 但换算不在 `composeVolume` 里做」的直接收益。

### `dbToLinearGain`

`10 ** (db / 20)`（**amplitude dB**，不是 power dB 的 `10^(db/10)`：`HTMLMediaElement.volume` 是幅度属性，
且调音台 / `GainNode.gain` / ffmpeg `volume` 滤镜 / 「6 dB ≈ 响度翻倍」的听感经验都用 amplitude dB）。

锚点：`−12 → 0.25119`、`−6 → 0.50119`、`0 → 1`、`+6 → 1.99526`、`+12 → 3.98107`。
非有限回落 `1`（恒等）。

⚠️ **dB 是幅度缩放，不是响度对齐。** 重度压缩的歌曲压 `−6 dB` 幅度后**听感**降幅通常大于 6 dB，反之亦然。
本设计刻意不做 LUFS 归一化（那是按内容的自动处理，另一个量级的特性）。**说明行不展开这个区别**
（会把一句能立刻理解的提示变成统计学术语），但写进本契约与 `CONTEXT.md` 的 `_Avoid_`。

### `isTrimTruncated`

判据是 `clamp(master,0,1) × dbToLinearGain(trimDb) > 1 + 1e-9`，**不是** `composed >= 1`。

**说谎反例（必须有测试钉住）**：`master = 1.0` 且 `trimDb = 0` ⇒ `composed === 1`，但**没有任何截断** ——
用 `composed >= 1` 会在恒等状态下提示"已到上限"，是错的。

它放 `utils/` 而非内联三处的理由：① 纯函数可测（含上面那个反例与 `ε` 边界）；② 截断判定本质是同一条公式的另一面，
落在同一个文件才不会出现"上限提示与钳位规则各说各话"；③ 内联会复制三份。

### 单位必须显形（prd C10）

凡存/传 dB 的名字一律带 `Db`：`songVolumeTrimDb` / `videoVolumeTrimDb` / `ttsVolumeTrimDb`（composable ref、
setter、localStorage 键、`useViewBindings` prop、`useAudioPlayer` option、`normalizeVolumeTrimDb`）。
而 `composeVolume(master, gain)` 的参数名是 `gain`，因为吃的就是线性倍数 —— 这两个名字**故意不同**，
谁把它们写成同名谁就该被类型检查与 code review 拦住。

## 5. 关键时序

### 5.1 装配顺序（`App.vue`）

`useVolumeTrim()` **必须在 `useAudioPlayer(...)` 之前**（要把 `songVolumeTrimDb` 喂进去），
且在 `useUiPreferences(...)`（`:658`，注释 `:657`「必须在它接管的 ref 全部创建之后」）之前。

```
useVolumeTrim() → useAudioPlayer({ songVolumeTrimDb, … }) → videoVolume/ttsVolume computed
  → useShadowReading({ volume: audio.songVolume }) → useGojuuonLinePlayback({ volume: audio.songVolume })
  → useVideoPlayer({ volume: videoVolume }) → useTtsPlayer({ volume: ttsVolume })
  → useUiPreferences({ …TrimDb × 3, normalizeVolumeTrimDb })
```

三个组合根 computed **各只造一次**（视频/朗读的消费者 watcher 在装配时对着当时拿到的 ref 注册一次：
`useVideoPlayer.ts:711-725` / `useTtsPlayer.ts:211`；`audio.songVolume` 由 owner 创建一次，天然满足）。

### 5.2 恢复晚于注册 ⇒ 自愈

1. 装配期：`songVolumeTrimDb = 0`（默认）⇒ 各 computed = 主控 × 1；各 watcher 用 `{ immediate: true }` 注册。
2. `onMounted`（`App.vue:1193-1203`）：`restoreUiPreferences()` 写入持久化 dB 值。
3. computed 惰性重算 ⇒ watcher 触发 ⇒ **已 attach 的元素立刻更新**；未 attach 时空转。
4. 元素随后由 `attachVideoElement` / `loadedmetadata` 落点补值（ADR-0031 决策 3）。
5. 主 `<audio>` 靠 §3.2 新增的 watcher 覆盖步骤 3；它同时保住"正在播时改补偿"这一条（prd B 的 A′）。

⇒ **不需要任何"恢复后重放"的专门代码路径。**

### 5.3 `useAudioPlayer` 内部 watcher 与三个命令式写入点的关系

三个写入点改写的是**同一个 computed**（`songVolume.value`），不是 `volume.value`。所以：
用户拖底栏 → `volume.value` 变 → computed 变 → 写入点写新值（同步，无竞态）；watcher 也会因同一次变化
再写一次同样的值。**两次写同一个相同值是无害的**（元素属性赋值幂等），但要把这一点写在注释里，
否则下一个人会以为重复了、删掉 watcher 或删掉写入点，两者都会引入真实缺陷
（删 watcher ⇒ 改补偿不实时；删写入点 ⇒ 拖底栏不生效）。

> 备选：让 watcher 成为**唯一**写入点、删掉三个命令式写入点里的 volume 那两行。更干净，但会把
> `playbackRate` 的一半留着（那两个函数同时还写 `playbackRate`），导致两个"同样性质"的设置走两套机制 ——
> 一致性反而更差，且动了 V1 认定"零回归面"的音频写入路径。**本版不做**，登记为可选后续清理。

## 6. UI 契约

**位置**：`SettingsPanel.vue` 的「音量补偿」section（V1 已落在「语音合成」之后），**新增第三行**「歌曲」，
顺序 `歌曲 → 视频 → 朗读`（基准 → 偏差，也与扇出顺序一致）。

**section 说明行**（V1 那句「底栏音量仍是主控」要改，因为歌曲现在也能偏）：
> 按媒体源微调相对电平。底栏音量是全路的共同基准，实际电平 = 底栏音量 × 补偿，上限 100%。

| 行 | 说明 | 滑杆 | 读数 | `aria-label` |
| --- | --- | --- | --- | --- |
| 歌曲 | 歌曲文件与跟读试听（单句播放）的电平。 | `min="-12" max="12" step="0.5"` | `+2.5 dB` / `0.0 dB` / `-6.0 dB` | `` `歌曲音量补偿 ${fmt(v)} dB` `` |
| 视频 | 视频条目的播放电平。 | 同款 | 同款 | 同款 |
| 朗读 | 词典与分词面板的 TTS 朗读电平。 | 同款 | 同款 | 同款 |

- 读数 = `(v > 0 ? '+' : '') + v.toFixed(1)`，容器 `class="w-[68px] text-right text-xs tabular-nums …"`
  （V1 的 `w-12` 装不下 `-12.0 dB`）。
- 「已到上限」：`isTrimTruncated` 为真时在读数后追加灰色小字 `· 已到上限`（不加按钮、不加图标 → 不碰 CTA 规则）。
- **零按钮、无 draft、无防抖**（跟随 `backgroundBlur`：补偿只写 localStorage，同步且廉价；
  TTS 语速要 300ms 防抖是因为它 `POST /api/settings/tts`）。
- 行标签用「朗读」不用「语音合成」：「语音合成」是**分区名**（引擎/声线/模型），「朗读」是用户可见的
  动作词（按钮就叫朗读）。用后者避免同一个词在两个层级指两件事。
- 「歌曲」标签保持两字（不写「歌曲与跟读」）：说明行已经交代了跟读，且**跟读不是一路独立可选项**。
- **范围对称 ⇒ `0.0 dB` 正好在滑杆中点**（V1 的 `1.00x` 落在轨道 14.3% 处，很难回零）。这是换 dB 的一个附带可用性收益。

**底栏 `PlayerControls.vue` 一行不改**：它显示主控百分比。V1 实机已验证「主控 0.5 时底栏浮层读数 `50%`」，
本版要重跑同一条（prd B 的 D′ 顺带覆盖）。

**`provide(AudioPlayerStateKey, …)` 仍提供裸 `audio.volume`**：它是「输出设置」的投影，不是某源的有效电平。

**「已到上限」的传递成本**（诚实记账）：布尔值要从组合根穿过 `useViewBindings → SettingsView → SettingsPanel`
三层，约 4 个文件各加 3 个字段。这是它唯一不便宜之处。

## 7. 为什么不新建门禁（V1 结论沿用，V2 更成立）

`check:architecture` 的宪章是架构边界（ADR-0038 四条 + 召回单一实现），塞功能级契约会稀释它；独立门禁要付
「脚本 + `package.json` 入口 + **必须验它会红** + 长期维护」四份成本。不变量由
`apps/desktop/AGENTS.md` 的回归 bullet（V1 已写、V2 按 D2/D3 修订）+ `volume-trim.test.mjs` 的纯函数用例承载 ——
这是本仓对这类契约的既有做法。

V2 让这条更站得住：**V1 最容易被破坏的不变量（影子不得收 composed）现在反转了**，说明"用一条静态门禁锁死接线形状"
本来就会随需求翻面；把它放在回归清单 + 实机静态复核（prd C6/G′）比放门禁更合适。

## 8. 否决方案与理由

### V2 新增的五条

| 备选 | 否决理由 |
| --- | --- |
| **维持两路补偿**（V1 方案），歌曲靠推低主控 | 用户的具体反驳：「歌曲听感太大但调整不了，其它两个又太小，两个可调满足不了需求」。推低主控会同时把视频/朗读压得更小 —— 一个自由度解不了三个源的配平 |
| **维持倍数显示**（V1 的 `0.50–4.00x`） | 「倍数单位太不直观」。且倍数无法表达"压低一半"这类直觉（`0.5x` vs `-6 dB`），dB 与调音台/播放器软件的既有心智一致 |
| **在 `App.vue` 造 `songVolume` 注入 `useAudioPlayer`** | **循环依赖**：computed 需要 `audio.volume`，而 `audio.volume` 要等 `useAudioPlayer` 构造完才存在。歌曲路合成必须在 owner 内部（§3.1） |
| **模板绑 `:volume="audio.songVolume"`** 代替新增 watcher | 技术可行（Vue 3 `shouldSetAsProp` 判据 `key in el`，`'volume' in audioEl` 为真）但会造出**三个竞争写入者**：绑定值不变时 Vue 不重写 ⇒ `loadedmetadata` 的重新断言仍必须留着，`onVolumeChange` 又是第三个。三条通路管一个属性，且与另外三路（都是 watcher）不同形（§3.2） |
| **存线性倍数、只在 UI 显示 dB** | 每次读回要做 `log10` 反算 + 浮点往返 + "存的不是用户看到的"。更要命的是**字段歧义不可解**：存着的 `1` 是"1 倍恒等"还是"+1 dB"？两者都合法，而 `1` 恰好就是当前 profile 里的值（V1 收尾时复位的）。⇒ 存 dB + **字段改名带 `Db`**。附带收益：`composeVolume` 仍只吃线性倍数，线性行为的断言集合不必因引入 dB 而重写 |
| **用 `composed >= 1` 判断"已到上限"** | 会说谎：`master 1.0 + 0 dB` 元素也是 `1` 但没有截断。必须比**截断前的乘积** `> 1` |

### V1 的十二条（仍然有效，此处保留结论；完整理由见 ADR-0040 备选表）

Web Audio（`AudioContext`/`GainNode`）· VOICEVOX `volumeScale`（缓存键 `ttsService.ts:197-202` 不含音量）·
每源独立绝对音量（推翻 ADR-0031，底栏分派化）· 给消费者加第二个 trim option 内部相乘（公式复制）·
trim 放进 `useAudioPlayer` 当状态所有者（混两平面）· 提高全局默认 `0.2`（ADR-0031 要求单独走）·
补偿进 `data/settings.json`（无消费者的第二真相）· 底栏显示 composed 有效电平（语义漂移 + 非线性映射）·
「恢复默认」按钮（既有两个 range 都没有，本仓第一例）· `composeVolume` 取整（为断言好看加行为）·
为可测性加 test-only getter / 把 `new Audio()` 挂 DOM（纯为测试扩生产面）· 补偿应用到 Anki ffmpeg 切片
（导出产物非媒体实例；切片缓存全失效；WAV 上 >1.0 是真削波；Anki 自带音量）。

**一条 V2 需要重新声明的触发条件**：V1 说"饱和在实际使用区间不会发生"，V2 之后**这个前提弱了** ——
有了歌曲补偿，自然动作是「压低歌曲 + 推高主控」，主控一过 `0.25`，`+12 dB`（`3.98×`）就会撞上限。
V2 的应对是**显示「已到上限」而不是引入真放大**。若用户日后频繁看到该提示，那就是真需要 Web Audio 的信号，
届时应新开一个 ADR，而**不是**偷偷提高 `VOLUME_TRIM_DB_MAX`（提上限只会更早撞钳位，是无效动作）。

## 9. 兼容性

- **老用户（含 V1 残留 profile）零迁移**：V1 的字段名 `videoVolumeTrim` / `ttsVolumeTrim` 停止读写，
  新字段 `*VolumeTrimDb` 缺失时回落 `0.0 dB` = 恒等 ⇒ **行为与 V1 之前完全一致**。
- **旧倍数键不迁移、也留不下**（此处**修正了本设计早期的一处错误陈述**）：`persistUiSettings` 每次把整个
  对象**全量重写**到 `okashi:desktop-settings`，所以不在字段清单里的键会在第一次落盘时被**自动丢弃**。
  实机核验：本机 localStorage 现在只有 `songVolumeTrimDb` / `videoVolumeTrimDb` / `ttsVolumeTrimDb`，
  V1 的 `videoVolumeTrim` / `ttsVolumeTrim` 已不存在。⇒ **不需要任何清理代码**，
  也与本仓"死键留着不清理"的先例（`okashi:playlists`）**不同**（那两个键所在的读写点没有全量重写）。
  ⚠️ 但**绝不要**写"兼容读取旧倍数键"的代码 —— 它们的 `1` 在两种单位下都合法、无法区分，读过来就是静默错 12%。
- **无 schema / IPC / HTTP / API 变化** ⇒ 不碰 `main/**`、`preload`、`packages/*`、索引、分词 ⇒ **无需重建索引**。
- `check:architecture` 五条门禁判据面全部不涉及 ⇒ 预期零改动通过、零新增豁免。
- ADR-0031 决策 3 的三个落点、决策 4 的四条"刻意不做"、四路互斥（ADR-0023–0026）、插曲 owner 引用计数
  （ADR-0034/0037）、队列模型与滚动纪律**全部不变**。
- `DESIGN.md` **零改动**：滑杆仍 `accent-[var(--ok-brand)]`；新分区零按钮 ⇒ 不触碰「每视图最多一个 CTA」。
- 浏览器联调模式**不作验收目标**，**不为它加任何第二路径**。

## 10. 回滚形状

- **歌曲路（最危险的新增）单点回滚**：把 `useAudioPlayer` 的三个写入点改回写 `volume.value`、
  删掉那条 watcher、option 留着不读 —— 主播放器行为即刻回到 V1 前语义，其余两路不受影响。
- **视频/朗读两路回滚**：`App.vue` 的两处注入改回 `audio.volume`，两路 compensation 变成不被消费的死代码。
- **完整回滚**：`git revert`。localStorage 残留的 `*TrimDb` 与旧倍数键都**无害**。
- 无数据库迁移、无 schema 变更 ⇒ **回滚不需要任何数据修复**。
- 文档侧：ADR-0031 的注记按本仓惯例是**追加**的，回滚代码应保留注记并再追加一条说明，不要删注记。

## 11. 已实测核对的前提事实

| 事实 | 证据 |
| --- | --- |
| 主控 ref 在 `:40`；写 ref 在 `:247/:265`；**写元素只有** `:249/:267/:292`；返回 `volume` 在 `:315` | `grep -n volume useAudioPlayer.ts` 全量核对 |
| `useAudioPlayer` **没有** volume watcher | 同上（三个写入点全是事件驱动） |
| **没有任何地方读主 `<audio>` 元素的 `.volume`** | `grep -rn "\.volume\b" apps/desktop/src/renderer/` 命中全是传 ref，无 DOM 读取 |
| 四个消费者 option 类型皆 `volume: Ref<number>` | `useShadowReading.ts:20` / `useGojuuonLinePlayback.ts:7` / `useVideoPlayer.ts:36-37` / `useTtsPlayer.ts:12` |
| 全仓无一处写 `options.volume.value` | `grep -rn "volume\.value *=" apps/desktop/src/renderer/` 仅命中 `useAudioPlayer.ts:247,265` |
| 影子/视频/朗读各自的 watcher 与落点 | `useShadowReading.ts:40-46,250` / `useVideoPlayer.ts:172-186,277,529,711-725` / `useTtsPlayer.ts:214-220` |
| 只有主 `<audio>` 与 `<video>` 挂 DOM | `useShadowReading.ts:37`、`useTtsPlayer.ts` 的 `ensureAudio()` 都是 `new Audio()` |
| 全屏面板在 `RouterView` 之外 ⇒ 可与设置页同屏 | `App.vue:41-43`（RouterView）vs `:92-93`（NowPlayingOverlay）；两宿主 `NowPlayingOverlay.vue:78` / `SearchView.vue:51` |
| localStorage 数值偏好的既有模式与「改满 5 处」清单 | `useUiPreferences.ts:16-45/47-77/80-112/124,128,146-147/186-207`；`.trellis/spec/frontend/state-management.md` §Persistence |
| `utils/` = 无 Vue 状态的纯函数；`composables/` = 有状态行为 | `.trellis/spec/frontend/directory-structure.md:74-76` |
| `test:renderer` 只收 `tests/*.test.mjs`（`.mts` 不被收）；V2 基线 35 个用例 | `apps/desktop/package.json`；实跑：移走本版测试文件 → 35 pass |
| `data/settings.json` 现有键与 TTS 缓存键 | `workspaceConfig.ts:33-54`；`ttsService.ts:197-202`（`{engineVersion, speakerId, speed, text}`，**不含音量**） |
| VOICEVOX 只覆写 `speedScale`，`volumeScale` 原样透传 | `voicevox-client.ts:35` 注释 + `:97` |
| CTA 规则 | `DESIGN.md:189-191`、glossary `DESIGN.md:456` |
| `package.json` version 与 change-log 序列脱钩 | root `0.9.3` / desktop `0.13.0` / `change-log/` 已到 `0.38.0` |
| ADR 共 40 份（0040 本版新建，未提交） | `ls docs/adr/` |
| 底栏音量滑杆在 `v-if` 浮层内，门控 `isVolumeHovered \|\| isVolumeFocused` | `PlayerControls.vue:86,103,164-169`；实机：窗口 hidden 时 `focus()` 不触发，需派发冒泡合成 `focusin` |

## 12. 顺带发现（登记但**不修**，改动面零重叠）

1. **五十音视频行 404 静默失败且误暂停音乐** —— 两个独立缺陷（`useGojuuon.ts:156-169` 无 mediaKind 过滤；
   `useShadowReading.ts:221-233` 先暂停后设 src 且 URL 守卫永不触发）。已单开 Trellis 任务。
   ⚠️ **V2 与它有一处新接触**：影子路现在收 `audio.songVolume`，所以那条"点视频行 → 暂停音乐"的路径
   仍会因**主播放器音量**而变化 —— 但**不改变**它的判据（那个 bug 是"该不该播"，与音量无关）。
2. **`useUiPreferences.ts:186-207` 的 persist watcher 数组漏 `searchHistoryLimit`**。
3. **关全屏面板时 `VideoPlaybackPanel` 抛 `Maximum recursive updates exceeded`** —— 已用单一变量受控实验
   证明与本版无关（把注入从 composed 换回裸 `audio.volume`，同一步骤同样复现）。
4. **`provide(AudioPlayerStateKey, …)` 疑似无 `inject` 消费者**（死面）。
5. **`useAudioPlayer` 的 watcher 与三个命令式写入点会各写一次同一个值**（§5.3）—— 本版刻意保留，
   登记为可选后续清理（把 watcher 变成唯一写入点需同时处理 `playbackRate` 的对称性）。
