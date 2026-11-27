# Hook Guidelines

## Scope

In this Vue renderer, stateful reusable logic lives in composables under `composables/use*.ts`.

## Existing Composable Domains

- Search: `useSearch`
- Playback: `useAudioPlayer`
- Lyrics pipeline: `useLyricsTimeline`, `useLyricsDisplay`, `useLyricsMetadata`
- Library/settings: `useSongList`, `useSettings`
- NLP UI helpers: `useTokenization`, `useShadowReading`, `useAnki`

## Composable Conventions

- Keep orchestration logic in composables, and consume it from panel components.
- Expose explicit inputs/outputs from composables; avoid hidden global state mutation.
- Keep composables renderer-safe (no Node runtime assumptions).

## Code Examples

### Options Interface and Return Shape

Every composable accepts a typed options object and returns a flat object of refs + functions:

```ts
import { ref, computed, type Ref } from 'vue';
import type { GroupedSearchResult, SearchQueryMeta } from '@shared/types/search.js';

interface UseSearchOptions {
  isSearchLocked: Ref<boolean>;
  setError: (message: string) => void;
  clearError: () => void;
}

export function useSearch(options: UseSearchOptions) {
  // Mutable state — always ref(), never reactive()
  const searchQuery = ref('');
  const results = ref<GroupedSearchResult[]>([]);
  const isSearching = ref(false);

  // Derived state — computed()
  const shouldShowEnglishGloss = computed(() => { /* ... */ });

  // Actions
  const handleSearch = async () => { /* ... */ };

  return {
    searchQuery,        // ref
    results,            // ref
    isSearching,        // ref
    shouldShowEnglishGloss, // computed
    handleSearch,       // function
  };
}
```

### Key Rules from Examples

- **`ref()`** for all mutable state. **`reactive()` is never used** in this codebase.
- **`computed()`** for derived values.
- **`watch()`** with explicit source refs for side effects.
- Internal non-reactive state (timers, abort controllers, caches) uses plain `let`:
  ```ts
  let fetchAbortController: AbortController | null = null;
  const tokensCache = new Map<string, LineTokensResponse>();
  ```
- Lifecycle hooks (`onMounted`, `onBeforeUnmount`) may be used directly inside composables.

### Convention: 多触发源共享的「暂停—恢复」机制 = owner 引用计数

**问题**：一个可恢复的暂停（`usePlaybackInterlude`：暂停正在响的那一路、事后恢复）如果有**多个触发源**
（释义弹窗、TTS 朗读……），用「单条记录」存被暂停的那一路必然出错 —— 后收尾的那个触发源会把别人的记录消费掉。

**实测故障**（0.36.x，TTS 朗读接入时）：弹窗打开 → 音乐暂停（记录 = audio）→ 点朗读 → 朗读结束调 `endInterlude`
→ 记录被消费、音乐恢复，**而弹窗还开着**（用户还在读释义）。ADR-0034 的「关窗才恢复」被破坏。

**契约**（`usePlaybackInterlude`，ADR-0037）：

```ts
beginInterlude(owner: string): void;   // 无记录 → 暂停正在响的一路并登记 owner；已有记录 → 只登记（幂等，Set）
endInterlude(owner: string): void;     // owners 不含该 owner → 完全无操作；删除后 owners 非空 → 不恢复；空了才恢复
abandonInterlude(owner: string): void; // 只注销该 owner，不恢复；owners 空了才清记录
```

不变式：**`owners ≠ ∅ ⟺ 记录 ≠ null`**。恢复只在「最后一个持有者松手」时发生，且仍要过 ADR-0034 那道
「别路已在响 → 放弃恢复」的闸。

**装配**：owner 字符串由组合根（`App.vue`）在注入时固定（`'popup'` / `'tts'`），composable 内部不认识具体触发源。
新增触发源 = 加一个 owner 名 + 三个回调，**不要**加 lane、也不要在别处写「先问另一个触发源是否在忙」的守卫
（那种守卫正是单记录机制的补丁，owner 化后必须删掉）。

**测试**：`tests/check-playback-interlude.mjs`（`pnpm check:playback-interlude`，环境无关）已钉住嵌套持有、
反序嵌套、非持有者 end 无操作、按 owner abandon、别路在响放弃恢复、无 sounding lane 不登记、同 owner 重复 begin 幂等。
改这个 composable 必须跑它。

### Convention: resize / ResizeObserver 几何处理器 = rAF 合帧 + 读前置写后置

**What**：任何由 `window resize` / `ResizeObserver` 驱动、需要「读几何 → 写响应式或 DOM」的处理器，
回调本身只做**调度**；实际工作放进 `requestAnimationFrame`，且一轮内**先集中读、后集中写**。
现有实现：`useLyricsTimeline`（spacer 重算）、`SongListPanel` / `VideoPlaybackPanel` / `SearchInputHistoryPanel`（0.35.1）。

**Why**：拖拽缩放时每个尺寸步都派发事件/RO 回调。若每步各跑一轮「读→写→(Vue flush)→再读」，
读写交替 = 每帧多次强制同步布局（layout thrash），表现为缩放卡顿。合帧后每帧至多一轮批量读→批量写。

**Rules**：
- 后一次调度**覆盖**前一次（`cancelAnimationFrame` 后再排），不许排队堆积。
- 每个 rAF 都有**成对 cancel**：卸载 / 作用域销毁 / 容器重挂（RO `disconnect` 时一并 cancel）。
- ⚠️ 两级调度（`nextTick` → rAF）要在异步回调入口加 `unmounted` 守卫——否则卸载先于 nextTick 回调时，
  cancel 跑完之后 nextTick 仍会排一个**无人取消**的孤儿 rAF（0.35.1 trellis-check 实际抓到过）。
- 写之前比较现值，**值未变则不写**（避免冗余 Vue 更新触发下游重算）。
- **不抽公共 hook**：各链路语义不同（spacer / 虚拟列表窗口 / 居中 / 条数折叠），就地各写各的调度；
  三行相似的调度代码好过一个过早抽象。
- 只改**调度方式**，不改**行为结果**：改后用实测几何对拍（判据见 `quality-guidelines.md` 实机探针节）。

**Related**：外壳尺寸契约（禁 `transition-all`、同帧收敛、离散跳变缓动）在 `DESIGN.md` 的「Components → Contrast and Motion Evidence」与 ADR-0036，不在此重复。

### Convention: 给已有 `Ref<T>` 选项加派生值 = 注入只读 computed，**不**给消费者加第二个 option

**场景**：某个 composable 的 option 是 `Ref<T>`（如 `volume: Ref<number>`），现在要让它收到的值变成
"另一个状态 × 一个系数"这类**派生结果**。

**做法**：在组合根（`App.vue`）造一个 `computed`，注入**同一个** option；派生公式落在 `utils/` 的纯函数里
（判据见 `directory-structure.md:74-76`：无 Vue 状态的纯函数归 `utils/`，顺带让单测不必拉起 Vue）。
**不要**给消费者加第二个 option（如再加一个 `trim: Ref<number>`）然后在它内部相乘。

**为什么**：

- 消费者**零改动** ⇒ 对已验收链路零回归面；派生公式也**只会有一份**。
- 消费者内部若有**多个写入落点**，加第二个 option 就要在每个落点各算一次 ⇒ 公式立刻变成 N 份，漏一处就是
  "切个页面值就没了"这类 bug。参照：`useVideoPlayer` 写 `element.volume` 有两处落点
  （输出设置 watcher / `loadedmetadata`），而 ADR-0031 那次 bug 的成因正是"少接了一路"
  （当时元素随宿主重建，还需要 `attachVideoElement` 回填；ADR-0061 单元素化后该落点已消失）。
- 注入 computed 后那些落点**自动继承**派生值，因为它们都在写入时刻读 `.value`。
- **不给"不需要这个派生"的消费者注入一个恒等系数**（乘 `1` / 加 `0`）—— 那会凭空造出一个"它的系数能被改"的假旋钮。
  ⚠️ 但**判据是"这个实例播放的素材是否与被派生出来的那一路相同"，不是"它有没有旋钮"**：素材相同就必须
  **共享同一个 computed 对象**（例：影子播的是同一首歌的片段 ⇒ 收 owner 导出的 `audio.songVolume`），
  各自收裸 ref 会让同一份素材出现两个电平；只有**素材不同源**才各用自己的派生（视频、朗读）。

**五个前提（必须先核对，不是假设）**：

1. option 类型是 `Ref<T>` ⇒ `ComputedRef<T>` 结构上可赋值（TS 不因 `readonly` 修饰符拒绝赋值）。
2. **全仓无一处写 `options.<name>.value`** —— 只读 computed 被写会静默失效。核对手法：
   `grep -rn "<name>\.value *=" apps/desktop/src/renderer/`，结果**只应命中该状态的 owner**。
3. computed 在组合根**只造一次**：消费者的 watcher 通常在装配时对着当时拿到的 ref 对象注册一次
   （"装配一次、不覆盖"语义），重造 computed 会**分裂身份**。
4. **派生值是否只依赖"注入进来的"状态** —— 这是能不能建在组合根的分水岭。若它还依赖 **owner 自己持有的状态**
   （例：派生值要用 `useAudioPlayer` 内部的 `volume`），在组合根造就会**循环依赖**：owner 要先构造好才有那个 ref，
   而它构造时又需要派生值。此时合成必须**落在 owner 内部**，由 owner 造 computed、自己用、再把它**导出**，
   组合根只负责把导出的同一个对象扇给别的消费者。
5. **该消费者是否已有 watcher 盯着这个 option** —— 若某实例的元素属性只在**事件驱动**的时机写入
   （用户动控件 / 换源时重新断言，文件里没有 watcher），那"外来输入的变化"永远到不了它。
   这种情况**必须补一条 watch**，否则会出现"设置了值但正在播的内容毫无反应"。补了之后它与既有写入点
   会因同一次变化各写**同一个值**（DOM 属性赋值幂等，无害）—— ⚠️ **两边都不许"去重"**：
   删 watcher ⇒ 外来变化不再实时；删写入点 ⇒ 用户动控件不生效。

**派生值晚于装配才就绪也没关系**：若派生依赖的某个状态是在 `onMounted` 里才恢复的（如 localStorage 偏好），
computed 的惰性 + 消费者 watcher 会让值自动补上；元素尚未 attach 时写入落点空转，随后由 attach /
`loadedmetadata` 落点补值 —— **自愈，不需要新增"恢复后重放"的代码路径**。

实例：音量补偿（ADR-0040）。视频与朗读两路走"组合根造 computed 注入"的正路 —— `App.vue` 造
`videoVolume` / `ttsVolume` 注入 `useVideoPlayer` / `useTtsPlayer`，四个消费者文件零改动。
歌曲路走的是前提 4 + 5：合成落在 `useAudioPlayer` 内部（派生值要用它自己的 `volume`），owner 新增一条
`watch(songVolume, …)`（它原本三个写入点全是事件驱动的），并把 `songVolume` 导出；影子
共享那**同一个** `audio.songVolume` 对象（同源同响度，不各造 computed、也不给独立旋钮）。

### Convention: 异步起播的**跨路副作用时序** = 可能失败的路必须把副作用压到确认出声之后

**适用**：任何"启动本路播放 + 同时静默/暂停别的路"的 composable（本仓现有两例：`useShadowReading`、`useVideoPlayer`）。

**规则**：不变量是「**任何一路真正出声之前必须已经静默其它路**」（ADR-0026），**不是**「点击之前」。
据此分两种形状，别互相"统一"：

- **能保证出声的路** ⇒ 可以在第一个 `await` 之前认领互斥（`useVideoPlayer.startVideoPlayback` 就是这样，
  它从认领到 `play()` 之间没有"可能失败且不该生效"的分叉；失败只是回滚乐观落点）。
- **可能失败且失败后不该生效的路** ⇒ `pauseMainAudio()` / `stopOtherPlayback()` 这类**跨路副作用必须排在
  就绪探测之后**（`useShadowReading` 的「探测段 / 提交段」两段式）。探测段只动自己的元素：清自己的状态、
  设 `src`、设 `volume`、等 `loadedmetadata`。

**为什么值得单独立一条**：同步写出来的"守卫"看起来什么都没漏 —— `if (!url) return` 里 `url` 是
模板字符串拼出来的，**恒非空**，于是那条分支从未触发过，而它守的正是"取不到源时不许暂停别的路"。
这类缺陷的特征是：**代码有分支、注释有意图、行为从不发生**，读代码看不出来，只有跑一次 404 才现形。

**实施要点（缺一不可）**：

1. 探测段**先把本模块的播放状态清空**再等就绪。不清 ⇒ 探测窗口内 UI 说"在播旧的那句"而实际无声，
   失败后这句谎一直挂着。清了 ⇒ 窗口内读数是"什么都没在播、主音频仍在播"，两句都是真话。
2. 因为两个提交态 ref 推迟到探测成功后才写，"同 key 再点 = 停止"那条判定看不见在途请求 ⇒
   **必须有每个实例一份、与世代号同生命周期的在途身份**；`useShadowReading` 将其公开为
   `shadowPendingKey`，让 UI owner 能在提交态变化前区分仍在探测、失败与已被取代。
   否则探测期间的重复点击会被误判成"切换目标"而再起一次探测，UI 也可能永久停在「准备试听」。
3. 作废路径要与世代自增**同拍**清在途身份（`stopShadowReading`），否则残留的 `shadowPendingKey` 会把
   停止后"再点同一行"永久误判成"取消在途"，那一行再也播不起来。
4. 提交段里跨路副作用保持**相邻**（`pauseMainAudio()` → `stopOtherPlayback?.()`，ADR-0026 决策 1 表格）。
5. 音量/倍速这类**只动自己元素**的写入可以留在探测段（不构成跨路副作用），且必须原样写注入值，
   不许在消费者里再乘一次（见上一条 Convention 与 ADR-0040）。
6. 媒体元素的错误是终态：同一 `src` 重试前必须显式 `load()` 重开加载算法，否则浏览器不会再次派发
   `loadedmetadata` / `error`，表现为第二次点击永久等待。UI 侧仍需有有界超时兜底，不能只靠事件。
7. 依赖影子播放驱动左栏分词时，必须同时公开**请求目标起点**
   `shadowRequestedSegmentStart`：它在探测前同步写入，`shadowCurrentSegmentStart` 只在真正
   seek 后写入。块试听还要公开 `shadowPlaybackTime`（`timeupdate` 更新），把时间量化为
   “最后一个 `time <= 播放时间` 的歌词行”后驱动分词；优先级为当前播放行 → 实际段起点 →
   请求起点 → 最近钉住行。否则用户点击后要等 `loadedmetadata` 才切换语言上下文，而且块播放
   越过下一句时左栏与右侧原文不会同步推进。
   ⚠️ **发布值必须严格落在 `[segment.start, segment.end)` 内**：`timeupdate` 到达/越过终点时，
   真实 `currentTime` 可能已经等于下一句时间；不得把原始值直接发布给歌词消费者，否则它会先钉住
   下一句，随后 `cleanup()` 清空播放时间也不会回退。只钳制**发布值**，真实媒体时间与终点判定
   仍用原值。片段结束后的最后歌词行由 `useTokenizationSync` 的“最近钉住行”保留；语法详情若要
   在试听结束后继续显示当前句，必须复用同一份钉住行，不得另算一份尾部规则。

**验证**：跨路副作用的**调用次序**用序号断言，不用"调用过"断言 —— `tests/shadow-reading.test.mjs`
用一条全局事件序列证明 `loadedmetadata < pauseMainAudio` 且 `stopOtherPlayback === pauseMainAudio + 1`。
真实元素是否真的会派发 `error`（而不是 `stalled` / 静默挂起）**单测替代不了**，要在实机用裸
`new Audio()` 打一发 404 量一次。

## Data Fetching Rules

- Network and bridge calls should be centralized in composables rather than duplicated across components.
- If backend payload shape changes, update consumer composables and `env.d.ts` in the same change.
- For expensive flows (search/playback-linked fetch), preserve non-blocking UX behavior introduced by prior performance refactors.

## Naming and File Rules

- File names must use `useXxx.ts`.
- Keep one primary domain per composable file; split when responsibilities become mixed.

## Common Mistakes to Avoid

- Duplicating the same fetch/transform logic in multiple components.
- Re-implementing language normalization or token shaping in UI when backend already provides it.
