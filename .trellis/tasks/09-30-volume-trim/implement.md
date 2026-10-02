# 执行计划 V2：三路音量补偿 + dB

配套 `prd.md`（验收 A/B/C/D/E 编号在此引用）· `design.md`（设计与取舍）。
带 🚦 的是复核门。**V1 的成果全部未提交**，所以本计划是在同一批文件上改到终态，不是打补丁。

V1 踩到并已沉淀的经验都编进了对应步骤（`hook-guidelines.md` 的 computed 注入 Convention、
`quality-guidelines.md` §Real-Machine Probes 的 5 条探针陷阱）。

---

## Stage 0 — 前置确认（不改文件）

- [ ] 0.1 抽查 `design.md` §11 的三条决定性事实仍成立：
      `grep -n volume apps/desktop/src/renderer/composables/useAudioPlayer.ts` 的 `:40/:247/:249/:265/:267/:292/:315`；
      `grep -rn "volume\.value *=" apps/desktop/src/renderer/` 仅两处；
      `grep -rn "\.volume\b" apps/desktop/src/renderer/` 无 DOM 读取。
      **行号漂移就回规划阶段修 design，不要边写边猜。**
- [ ] 0.2 `git status` 与 V1 交付一致（12 个 `M` + 5 个 `??`）；不一致先搞清是什么。
- [ ] 0.3 曲库仍有 12 条视频条目（实机要播视频）：`media_kind='video'` 计数（只读查库，用相对路径，
      **不要把 Windows 反斜杠路径经 shell 传给 `node -e`**）。
- [ ] 0.4 **重启 dev 实例**（V1 的后台实例已退出），确认 `9222 / 3001 / 5173` 三个端口在听。
      ⚠️ 启动前先 `netstat` 查端口 —— 已有实例直接复用，起第二个会因 userData 锁冲突半死。
- [ ] 0.5 读一眼 `.trellis/spec/frontend/hook-guidelines.md` 的新 Convention 与
      `quality-guidelines.md` §Real-Machine Probes（**Stage 8 的探针要复用 `scripts/cdp-eval.mjs`，别再手搓裸 CDP**）。

**回滚点**：只读。

---

## Stage 1 — `utils/volumeTrim.ts` 改到 dB 契约

- [ ] 1.1 常量替换：删 `VOLUME_TRIM_MIN/MAX/DEFAULT`，改为
      `VOLUME_TRIM_DB_MIN = -12` / `DB_MAX = 12` / `DB_DEFAULT = 0` / `DB_STEP = 0.5`。
- [ ] 1.2 新增 `dbToLinearGain(db)` = `10 ** (db / 20)`；**非有限回落 `1`（恒等）**。
- [ ] 1.3 `composeVolume(master, gain)` **签名与语义一字不动**（prd C1：V1 的 13 个用例要原样通过）。
      只把参数注释里的"补偿"改述为"线性倍数"，并注明**它不吃 dB**（§4）。
- [ ] 1.4 `normalizeVolumeTrim` → **`normalizeVolumeTrimDb`**：非有限回落 `0`，越界钳 `±12`。
- [ ] 1.5 新增 `isTrimTruncated(master, trimDb)` = `clampUnit(master) × dbToLinearGain(trimDb) > 1 + 1e-9`。
      ⚠️ **不能**写成 `composeVolume(...) >= 1` —— 那会在 `master 1 + 0 dB` 时说谎（design §4）。
- [ ] 1.6 文件头注释更新：两平面、三路、**存的是 dB**、单位显形纪律（prd C10）。

新增/改写 `apps/desktop/tests/volume-trim.test.mjs`：

- [ ] 1.7 **保留** V1 的 13 个 `composeVolume` / 线性行为用例（恒等、相乘、双向钳位、非有限、81 格网格、
      常量自洽、往返）—— 常量名与 `DEFAULT` 值要跟着换，**逻辑不动**。
- [ ] 1.8 新增 `dbToLinearGain` 用例（prd **C2**）：`0→1`、`+6→1.99526`、`-6→0.50119`、`+12→3.98107`、
      `-12→0.25119`（容差）、`NaN/±Infinity → 1`。
- [ ] 1.9 新增 `isTrimTruncated` 用例（prd **C3**）：**必须含说谎反例** `master 1 + 0 dB → false`；
      `master 0.5 + 12 dB → true`；`master 0.2 + 12 dB → false`（乘积 0.796 未截断）；
      `master > 1` 先钳位；非有限输入不抛不 NaN。
- [ ] 1.10 新增 `normalizeVolumeTrimDb` 用例（prd **C4**）：范围内透传、`-99 → -12`、`+99 → +12`、
      非有限 → `0`、`Number('abc')/Number(undefined) → 0`、`Number(null) → -12`（0 钳到下限）。
- [ ] 1.11 断言一律走容差 helper（prd **C5**）；不得为断言好看改生产函数。

**验证**：`pnpm check:renderer`（预期基线 35 + 本版用例全绿）
**回滚点**：`git checkout -- apps/desktop/src/renderer/utils/volumeTrim.ts apps/desktop/tests/volume-trim.test.mjs`（回到 V1 态）。

🚦 **复核门 1**：`dbToLinearGain` / `isTrimTruncated` 的实现 + 三个锚点数值给人看一眼。
dB 口径错一次（写成 `10^(db/10)`）整条链都会偏一倍，且**不会被任何类型系统拦住**。

---

## Stage 2 — `useVolumeTrim.ts` 扩到三路

- [ ] 2.1 三个 ref：`songVolumeTrimDb` / `videoVolumeTrimDb` / `ttsVolumeTrimDb`，默认 `VOLUME_TRIM_DB_DEFAULT`。
- [ ] 2.2 三个 setter 走 `normalizeVolumeTrimDb`。**option/ref/setter 全部带 `Db` 后缀**（prd C10）。
- [ ] 2.3 文件头注释更新：三路；**影子强制跟随歌曲**（不是"影子没有补偿"了）。
- [ ] 2.4 确认该文件仍**不注册任何 watcher**（持久化订阅归 `useUiPreferences`）。

**验证**：`pnpm typecheck`
**回滚点**：单文件 checkout。

---

## Stage 3 — `useUiPreferences.ts` 的 5 处（字段改名）

- [ ] 3.1 `StoredUiSettings`：**删** `videoVolumeTrim?` / `ttsVolumeTrim?`，**加** `songVolumeTrimDb?` /
      `videoVolumeTrimDb?` / `ttsVolumeTrimDb?`，各带一行注释「dB，0 = 恒等」。
      ⚠️ 刻意**不**为旧倍数键写兼容读取或清理 —— 旧键会成惰性残留（design §9，本仓死键先例）。
- [ ] 3.2 `UseUiPreferencesOptions`：三个 `Ref<number>` + `normalizeVolumeTrimDb`（替换 V1 的两 ref + 一个 normalizer）。
- [ ] 3.3 `persistUiSettings`：写三个新字段。
- [ ] 3.4 `restoreUiPreferences`：三行 `Number(parsed.<key> ?? 0)` → 经 `normalizeVolumeTrimDb`。
- [ ] 3.5 persist `watch([...])` 数组：三个新 ref 加进去。
      ⚠️ 仍**不要**顺手补 `searchHistoryLimit`（design §12.2，范围外）。

**验证**：`pnpm typecheck`（会因 App.vue 还在传旧参数而红 —— 那就顺手把 4.3 一起做完再跑，或接受此处红）
**回滚点**：单文件 checkout。

---

## Stage 4 — `useAudioPlayer.ts`：歌曲路合成（**本任务风险最高的一步**）

严格守 prd **C7/C11** 的改动面白名单。

- [ ] 4.1 `UseAudioPlayerOptions` 新增**必填** `songVolumeTrimDb: Ref<number>`。
      必填是刻意的（ADR-0031 决策 2 的同一逻辑：漏接在编译期暴露）。
- [ ] 4.2 import `composeVolume` / `dbToLinearGain`（从 `../utils/volumeTrim.js`）。
- [ ] 4.3 在 `volume` ref 之后创建**一次**：
      ```ts
      const songVolume = computed(() =>
        composeVolume(volume.value, dbToLinearGain(options.songVolumeTrimDb.value)));
      ```
- [ ] 4.4 把三个**既有**元素写入点改为写 `songVolume.value`：`:249`（`onVolumeChange`）、`:267`（`setVolume`）、
      `:292`（`handleLoadedMetadata`）。**不新增第四个命令式写入点。**
- [ ] 4.5 **新增 watcher**（这是补偿对正在播放的内容实时生效的唯一通路，design §3.2）：
      ```ts
      watch(songVolume, (v) => {
        if (audioPlayer.value) audioPlayer.value.volume = v;
      });
      ```
- [ ] 4.6 注释必须解释清楚 §5.3 的"同一次变化会被写两次相同值，这是无害且两处都不能删"——
      否则下一个人一定会"顺手去重"，而删任一边都是真实缺陷。
- [ ] 4.7 返回值新增 `songVolume`（`:315` 那一带）。`volume` **照旧返回**（底栏与 provide 仍用主控）。
- [ ] 4.8 确认 `playbackRate` 的三处完全没被碰。

**验证**：`pnpm typecheck` + `pnpm --filter @okashi/desktop build`
**回滚点**：单文件 checkout ⇒ 歌曲路回到 V1 前语义，其余两路不受影响（design §10）。

🚦 **复核门 2**：`git diff apps/desktop/src/renderer/composables/useAudioPlayer.ts` 给人看。
这是主播放器 —— 本任务唯一动了"已验收音频链路"的地方。**diff 应该很小**；变大就是走偏了。

---

## Stage 5 — `App.vue` 组合根接线

- [ ] 5.1 `useVolumeTrim()` **移到 `useAudioPlayer(...)` 之前**（V1 它在 `gojuuonLine` 之后 —— 位置现在错了，
      因为要把 `songVolumeTrimDb` 喂进 `useAudioPlayer`），且仍在 `useUiPreferences`（`:658`）之前。
- [ ] 5.2 `useAudioPlayer({ ..., songVolumeTrimDb: volumeTrim.songVolumeTrimDb })`。
- [ ] 5.3 两个**新**的朗读/视频 computed 改用 dB：
      ```ts
      const videoVolume = computed(() => composeVolume(audio.volume.value, dbToLinearGain(volumeTrim.videoVolumeTrimDb.value)));
      const ttsVolume   = computed(() => composeVolume(audio.volume.value, dbToLinearGain(volumeTrim.ttsVolumeTrimDb.value)));
      ```
      各只造一次（同 V1 的硬约束）。
- [ ] 5.4 影子两路（`:408` / `:417`）改为 `volume: audio.songVolume` —— **同一个对象**，不是新建 computed。
- [ ] 5.5 `provide(AudioPlayerStateKey)`（`:1234`）**仍提供裸 `audio.volume`**（design §6）。
- [ ] 5.6 `useUiPreferences({...})` 传三个新 ref + `normalizeVolumeTrimDb`。
- [ ] 5.7 上限提示的三个 computed（**各只造一次**）：
      `songTruncated = computed(() => isTrimTruncated(audio.volume.value, volumeTrim.songVolumeTrimDb.value))`，
      video / tts 同款。
- [ ] 5.8 更新 V1 留在 `:451` / `:634` 的两行注释（仍成立），并给影子两路各补一行说明
      「与主 `<audio>` 共享同一个 computed ⇒ 不可能取值不同」。

**验证**：`pnpm typecheck` + build + prd **C6**（四个消费者文件零 diff）+ prd **G′**（两处影子注入的是同一个对象）
**回滚点**：`git checkout -- apps/desktop/src/renderer/App.vue`。

---

## Stage 6 — 设置页三行 + 提示的三层绑定链

四段绑定链**一段都不能漏**（漏则"看起来生效、重启回默认"或 `Missing required prop` **连带整片 RouterView 空白**）：

- [ ] 6.1 `useViewBindings.ts` 的 `case 'settings'`：三个值（`songVolumeTrimDb` / `videoVolumeTrimDb` / `ttsVolumeTrimDb`）
      + 三个写回 handler（调 setter）+ 三个截断布尔（`songTrimTruncated` 等）。
- [ ] 6.2 `SettingsView.vue`：props + emits + 模板透传（kebab↔camel 逐字核对；V1 的两条已在，加第三条与三个布尔）。
- [ ] 6.3 `SettingsPanel.vue`：Props + `onUpdate*` handler props + **新增「歌曲」行放在第一行**。
- [ ] 6.4 三行滑杆一律 `min="-12" max="12" step="0.5"`；读数 `(v > 0 ? '+' : '') + v.toFixed(1)` + ` dB`；
      容器 `w-[68px]`（V1 的 `w-12` 装不下 `-12.0 dB`）。
- [ ] 6.5 `aria-label`：`歌曲音量补偿 +2.5 dB` 等（随值更新）。
- [ ] 6.6 截断提示：`v-if` 灰字 `· 已到上限`，**不加按钮/图标**（CTA 规则）。
- [ ] 6.7 section 说明行改成 design §6 的终稿（「底栏音量是全路的共同基准」）。
- [ ] 6.8 逐字核对三行的标签与说明（design §6 表）：`歌曲` / `视频` / `朗读`。
- [ ] 6.9 零按钮、无 draft、无防抖（跟随 `backgroundBlur`）。

**验证**：`pnpm --filter @okashi/desktop build`；dev 实例肉眼 + prd **A1–A6**。
**回滚点**：`git checkout --` 这三个文件。

---

## Stage 7 — 静态门禁

- [ ] 7.1 `pnpm typecheck` · 7.2 `pnpm --filter @okashi/desktop build` ·
      7.3 `pnpm check:renderer` · 7.4 `pnpm check:architecture`（**零新增豁免**，出现要 `arch-gate:allow` 就**停下问**）·
      7.5 `pnpm check:app-shell` · 7.6 `pnpm check:playback-interlude`
- [ ] 7.7 prd **C6**：四个消费者 `git diff --stat` 为空。prd **C7**：`useAudioPlayer.ts` 的 diff 只在白名单内。
- [ ] 7.8 prd **C8**：`grep -rn "\.volume = " apps/desktop/src/renderer` —— 写入点应仍是 7 处
      （主 audio 3 + 影子 2 + TTS 1 + video 1），**只是主 audio 那三处读的值变了**，不是新增。
- [ ] 7.9 单位显形抽查（prd C10）：`grep -rn "VolumeTrim" apps/desktop/src/renderer | grep -v Db`
      应只剩 `utils/volumeTrim.ts` 的文件名/注释与 `useVolumeTrim` 的 composable 名。
- [ ] 7.10 **不新增门禁**、**不跑打包产物**。
- [ ] 7.11 Prettier + ESLint 预跑（husky `pre-commit` 跑 `lint-staged --no-stash`）。

**回滚点**：只读。

---

## Stage 8 — 实机 CDP

⚠️ **复用 `scripts/cdp-eval.mjs`**（V1 教训：spec 早就写明有它，我却手搓了裸 CDP 连接层）。
若它不够用，再补一次性 `scripts/probe-*.mjs`，**验完即删**。窗口 `hidden` 时同步 DOM 读取仍有效，
本任务全部断言都是同步读属性，不需要产帧。

**必跑的 V2 新增项**（其余按 prd §B 全清单）：

- [ ] 8.1 **A′ 新机制**：播一首歌 → 不暂停不换源 → 把「歌曲」推到 `-6.0 dB` → 主 `<audio>.volume`
      由 `0.2` 变 `≈0.10029`（容差）。**这条是 V2 唯一验证 watcher 的断言，最容易漏。**
- [ ] 8.2 **D′ 截断提示 + 说谎反例**：主控 `0.5` + 视频 `+12.0 dB` → 元素 `=== 1` **且**出现「已到上限」；
      主控 `1.0` + 视频 `0.0 dB` → 元素 `=== 1` 但**不**出现提示。
- [ ] 8.3 **H′ 三路互不串扰**：只改「朗读」→ 主 `<audio>` 与 `<video>` 的元素音量都不变。
- [ ] 8.4 **E′ 单位串味**：reload 后三个 `*TrimDb` 落盘且读回是 dB；旧倍数键 `videoVolumeTrim: 1`
      被忽略（三路都恒等 `0.0 dB`）。
- [ ] 8.5 **B′ 换算实测**：视频 `+6.0 dB` → `0.2 × 1.99526 ≈ 0.39905`（容差）。
- [ ] 8.6 重跑 V1 的十项（前提 / 恒等 / 实时生效且不离开设置页 / 歌曲路未被他路污染 / 钳位 /
      宿主双向切换继承 / reload 平面分离 / 四路互斥 / 控制台零 error）。
- [ ] 8.7 **G′ 影子跟随**：静态为主（注入同一个 computed 对象）；另做一次人工听感（影子元素不挂 DOM）。
- [ ] 8.8 探针要点（V1 已踩过，别再踩）：
      `<button>` 无 `type` 时 `button.type === 'submit'` ⇒ **别用它选搜索按钮**（会命中侧栏）；
      选按钮用文案 + `!b.closest('aside')`；range 要用**原生 value setter + dispatch `input`**；
      底栏音量滑杆要先向 trigger 派发**冒泡的合成 `focusin`** 才会进 DOM；
      主 `<audio>` 空 src 时元素 volume 停在**默认 1** ⇒ 断言歌曲路必须先真的载入（且**点歌级按钮**
      `aria-label^="从开头播放"`，音频的**命中行走影子播放不挂 DOM**）；
      受控实验/改 composable 后**必须整页 reload**（HMR 会让模块级单例指向旧实例）。
- [ ] 8.9 **收尾**：三路补偿恢复 `0.0 dB`，等一拍后核验 localStorage 三个字段都是 `0`，**不留验证残留**。

**回滚点**：此阶段不改代码；某步红 → 回对应 Stage 改设计，不在验证阶段打补丁。

🚦 **复核门 3**：把各步的**实测数值**（不是"通过"两个字）贴给人看 —— 这是唯一的运行时证据。

---

## Stage 9 — 文档批次（按 prd §E 与 D1–D7）

先 ADR，再改引用它的地方。

- [ ] 9.1 `docs/adr/0040-volume-trim.md` **改写成 V2 终态**（不留 V1 痕迹）：背景加一句 provenance
      （第一版两路 + 倍数被「歌曲压不下来 / 倍数不直观」否掉）；决策 4 整节重写
      （**删掉**「trim ≡ 1 用不做乘法表达」，改为「三路各有补偿，影子强制跟随歌曲」）；决策 5 换 dB 与范围；
      新增一条决策讲 `useAudioPlayer` 内部的合成与 watcher（含"为什么不能在组合根造"的循环依赖理由）；
      决策 7 的「刻意不做」保留并加一条"不做 LUFS 归一化"；否决表并入 design §8 的全部 17 条；
      **改「饱和」那条**：V1 的"实际区间碰不到"前提在 V2 弱了 ⇒ 应对是显示提示，并写明频繁出现该提示
      才是引入 Web Audio 的信号（提 `DB_MAX` 是无效动作）。
- [ ] 9.2 **ADR-0031 的四条注记保持不动**。核验 `git diff --numstat docs/adr/` 中 0031 仍是 **1 删且只删状态行**。
- [ ] 9.3 `CONTEXT.md`「音量补偿」词条按 design §2 原文重写（主控 = **全路共同基准**；三路；影子强制跟随；
      `0.0 dB` 恒等；`_Avoid_` 含 LUFS）。
- [ ] 9.4 `docs/glossary.md` / `DESIGN.md` 确认**零改动**。
- [ ] 9.5 `apps/desktop/AGENTS.md` 两处（D2/D3）：**②整条翻转**为「影子必须与主 `<audio>` 收同一个
      `audio.songVolume`，别各自再合成一次」；①③④⑤ 按 V2 更新；
      **加一条新的易踩点**：主 `<audio>` 的补偿实时生效依赖 `useAudioPlayer` 内那条 watcher，
      **不要与三个命令式写入点"去重"**（删任一边都是真缺陷）。
- [ ] 9.6 `.trellis/spec/frontend/hook-guidelines.md:151` 的例子句按 **D4** 重写（V1 那句已不成立）。
      ⚠️ 该 Convention 的正文（"注入 computed 而非第二个 option"）**依然成立**，只是举例里的
      "影子刻意不注入"要改成"影子共享 owner 导出的同一个 computed"，并补一句
      **"若该状态的 owner 自己也要用派生值，合成必须落在 owner 内部（组合根造会循环依赖）"** —— 这是 V2 新学的。
- [ ] 9.7 `change-log/0.39.0.md` **重写**（V1 版从未提交，直接改到终态）：三路 / dB / 字段名 /
      「已到上限」/ V2 新增断言与实测数值 / V1 被否的 provenance / 债务清单不变 + 新一条
      （V1 遗留的 localStorage 死键 `videoVolumeTrim` / `ttsVolumeTrim`，刻意不清理）。
      ⚠️ **不动 `package.json` 的 version**。
- [ ] 9.8 根 `AGENTS.md` 入口表**维持 V1 的扩行**，无需再改。
- [ ] 9.9 **E8 全量复核**：本版新增/修改的持久文档与源码注释 `grep -rn "\.trellis/tasks"` → 零命中。
      （既有 ADR-0011/0012/0013/0014/0015/0019/0020/0035/0036 的 10 处历史引用**不属本版范围，刻意不改**。）

**验证**：`git diff --numstat docs/adr/` + 9.9 的 grep
**回滚点**：文档可独立 revert。

🚦 **复核门 4**：ADR-0040 的决策 4/7 与 hook-guidelines 的例子句给人过目 —— 前者防"砍回两路"，
后者防"下次有人照 V1 的例子把影子接回裸 ref"。

---

## Stage 10 — 收口

- [ ] 10.1 重跑 Stage 7 全部门禁。
- [ ] 10.2 `git status` 复核：改动集 = V1 的 12+5，外加 `useAudioPlayer.ts`（V2 新增的一个 `M`）。
      不该出现 `package.json` / `data/settings.json` / `docs/glossary.md` / `DESIGN.md` /
      四个消费者 composable / `main/**` / `preload.ts` / `packages/*`。
- [ ] 10.3 prd 的 A/B/C/D/E 复核，未达成**保留未勾**并说明。
- [ ] 10.4 提交（**等用户明确要求**）：建议仍分三批
      `feat(desktop)` / `docs(adr)` / `docs`，**不 push**。
- [ ] 10.5 提醒用户：B8 与 G′ 的人工确认只能由他做 —— dev 实例留着别关。

---

## 全程纪律

- **优先修根因**：Stage 8 某步红 → 回 Stage 改设计，不在验证阶段打补丁。
- **范围纪律**：design §12 那四条顺带发现**一律不修**（含与 V2 有一处新接触的五十音 bug —— 它仍与本改动零重叠）。
- **不引入无 ADR 依据的抽象**：新概念只有「音量补偿」，由 ADR-0040 承载；不新建分层/工具类/事件通道。
- **产物放置**：不建 `outputs/` 式平行目录；单测进 `apps/desktop/tests/`；一次性探针进 `scripts/` 且验完即删。
- **不让子 agent commit**；派子 agent 的结论必须自己复核后再采信（V1 它抓出我一处数字错、
  我复核其结论时发现它自己的修法比我的计划片段更正确 —— 两边都要看）。

---

# V2 执行记录（2026-10-01，Stage 0–9 全部完成）

上方 Stage 0–9 的 `[ ]` 未逐个勾选，**以本节为权威**。

## Stage 0 — 前置确认

- 0.1 `useAudioPlayer.ts` 行号抽查全部命中（`:40` 主控 / `:247,265` 写 ref / `:249,267,292` 写元素 / `:315` 返回）。
- **新增两条决定性核对**：① 该文件**没有** volume watcher（三个写入点全是事件驱动）；
  ② 全仓**没有任何地方读**主 `<audio>` 元素的 `.volume`（`grep -rn "\.volume\b"` 的命中全是传 Vue ref）。
  ①直接导致 Stage 4 必须新增 watcher；②证明把元素值换成 composed 没有隐藏读者。
- 0.3 曲库仍有 12 条视频条目（`media_kind='video'`，`Oniichan ha Oshimai!` 01–12，4361 行字幕）。
- 0.4 dev 实例重启，`9222 / 3001 / 5173` 均在听（复用既有实例、未起第二个）。

## Stage 1–6 — 实现

- **Stage 1** 纯函数层改到 dB 契约：`composeVolume` 仍只吃**线性倍数** ⇒ 线性行为的断言集合不必因引入 dB 而重写。
  🚦 复核门 1 自查：我第一版测试把四处期望值**截断得太早**（`0.3535` / `0.2512` / `3.9811` / `0.796214`），
  被自己写的 `1e-9` 容差打红 —— 容差纪律反过来抓住了我自己的手算。补够位数后绿。
- **Stage 4 是全任务风险最高的一步**，diff 严格落在 prd C7 白名单内（option / computed / 三个写入点只改读写入值 /
  一条 watcher / 一个导出），`playbackRate` 未碰，**没有**新增第四个命令式写入点。🚦 复核门 2 已看完整 diff。
- **Stage 5 顺序修正**：`useVolumeTrim()` 从 V1 的位置（`gojuuonLine` 之后）**前移**到 `useAudioPlayer` 之前 ——
  否则喂不进 option。这是 V2 相对 V1 的结构性变化。
- **Stage 6** 设置页三行改用 `v-for` 共用一段 markup（**偏离** `design.md` §6 的"三行各自展开"，理由已回写：
  三行的滑杆规格、读数格式、上限提示必须一致，`v-for` 把这份一致性变成**结构约束**而不是复制粘贴约定）。

## Stage 7 — 静态门禁全绿

typecheck 9/9 · build ✓ · `check:renderer` **60/60**（基线 35 + 本版 **25**）·
`check:architecture` 五条 **violations=0 exemptions=0** · `check:app-shell` 5/5 · `check:playback-interlude` **18/18**。
C6 四个消费者 `git diff` 为空 ✅；C8 写入点 **7 → 8 处**（新增的正是那条必要 watcher）✅；C10 单位显形无漏网 ✅。
⚠️ 此处**修正了 prd 自身的一处矛盾**：C8 原文写"写入点应仍是 7 处"，与 C11 允许的"新增一处 watcher"冲突，已改。

🚨 **主会话在此处报过一次假绿，由 `trellis-check` 抓出**：我把 prd **D8（Prettier + ESLint 预跑干净）记成 ✅**，
但那次检查是在 **V1 期间**跑的，V2 改写后**从未重跑**。实际状态：`volume-trim.test.mjs` 里
`3.9810717055349655` 触发 **`no-loss-of-precision`（ESLint error，且不可 `--fix`）**，
另有 4 个文件 Prettier 脏 —— husky 的 `lint-staged --no-stash` 会当场拦下提交。
⇒ 教训：**门禁必须在最后一次代码改动之后重跑**，"我之前跑过"不等于绿灯。已由复核方修复并复跑确认干净。
同类问题一并修掉的还有 5 处文档陈旧（ADR-0031 注记里残留的 `1.00x` 单位、"两路补偿"、三处漂移的 `file:line`；
`hook-guidelines` 标题写"三个前提"实为 5 条）。
`trellis-check` 另做了 4 项变异测试，**全部被现有用例抓到**（power-dB 口径 → 6 个用例红；
`isTrimTruncated` 改成说谎版 `>= 1` → 3 个；normalize 恒等回落改 1 → 2 个；去掉乘积钳位 → 4 个）。

## Stage 8 — 实机 CDP（复用 `scripts/cdp-eval.mjs`，未再造连接层）

一次性探针共 4 个（phase1 / phase2 / phase3 / UI 形状），**全部验完即删**，`git status scripts/` 为空。

- **界面形状 A1–A6 全实测通过**，其中两条是**规划期只写在纸上、从没机器验过**的：
  A5 说明行三个判据（共同基准 / 相乘 / 上限 100%）全 true；**A6 分区内 `button` 数 = 0、品牌填充元素数 = 0**。
- **音量链路全部通过且逐位精确**，最关键的三条：
  **A′**（本版新机制）主 `<audio>.volume` 由 `0.5` → `0.2505936168136361` = `0.5 × 10^(−6/20)`；
  **D′ 说谎反例** 主控 `1.0` + 视频 `0.0 dB` ⇒ 元素 `1` 而提示 `false`；
  **B6b** reload 后 `0.10023744672545445` = 回默认的主控 `0.2` × 持久化的 `−6.0 dB`
  —— 一条断言同时证明"主控不持久化"与"补偿持久化"两个相反性质。
- **B9 唯一红项 = 既有的 `VideoPlaybackPanel` 递归更新**（2 次，因宿主切换做了两轮），定性沿用 V1 的
  **单一变量受控实验**结论（换回裸 ref 同样复现）；实验后已还原并核对 diff 逐字节一致。
- **探针编排被实机纠正两次**（都是本仓既有陷阱，已写进 spec）：① 补偿滑杆只在设置页 DOM 里，
  我第一版在搜索页 `setNative` 它们 ⇒ 拿到 `undefined` ⇒ `Illegal invocation`；
  ② 从设置页回搜索页会丢「命中选中」⇒ 第一次 B5 假失败，改成"在 `#/search` 内一气呵成"后通过。
- 收尾已核验：三路归 `0`、localStorage `{song:0, video:0, tts:0}`，**不留验证残留**。

## Stage 9 — 文档批次

E1 `CONTEXT.md` 词条重写（主控语义 → **全路共同基准**）· E2 ADR-0040 改写成终态（provenance + 21 条否决）·
E3 ADR-0031 四条注记**保持不动**，复核 `git diff --numstat` 仍是 `27 增 1 删` 且唯一删除行 = Status 行 ·
E4/E5 `docs/glossary.md` / `DESIGN.md` 零改动 · E6 两份 AGENTS 修订 + `hook-guidelines.md` 例子重写
（Convention 的前提从 3 条长到 5 条）· E7 change-log 重写、`package.json` version 未动 ·
E8 本版文件的 `.trellis/tasks` 引用 **0 命中**（既有 ADR-0011–0036 的 10 处历史引用不属本版范围，刻意不改）。

## Stage 10 — 收口

- 全门禁重跑：绿（见 Stage 7）。
- 改动集 = V1 的 12 个 `M` + **`useAudioPlayer.ts`** = 13 个 `M`，加 5 个新文件 + 2 个任务目录。
  **未出现** `package.json` / `data/settings.json` / `docs/glossary.md` / `DESIGN.md` / 四个消费者 composable /
  `main/**` / `preload.ts` / `packages/*` / `PlayerControls.vue`。
- prd 验收：**A1–A6 ✅ · B（A′/B′/D′/E′/H′ 五项新增 + V1 十项重跑）✅ · B7 ✅ ·
  B9 既有问题已定性 · C1–C8 ✅ · D1–D8 ✅ · E1–E8 ✅**。
  仍开着的只有**人工项**：B8 朗读听感 + G′ 跟读跟随的一致性（相关元素都不挂 DOM，按 C7 不为可测性扩生产面）。
- **未 commit**（等用户明确要求）。dev 实例**保留运行**，供用户现场调音与做这两项人工确认。

## V1→V2 期间被实机/规范推翻的五处（都已回写产物）

1. `directory-structure.md:74-76` ⇒ 纯函数从 composable 移到 `utils/`。
2. 主 `<audio>` 空 src 时 volume 停在默认 1 ⇒ 原 B3 判据必然假失败。
3. 音频命中行走影子播放、不挂 DOM ⇒ 验歌曲路必须点**歌级**按钮。
4. **"影子必须收裸 `audio.volume`"这条我自己刚写进 AGENTS 的不变量被需求反转** ⇒
   同时反证了"给这种接线形状建静态门禁"的价值（ADR-0040 决策 8）。
5. **原设计把歌曲路 computed 建在 `App.vue` ⇒ 循环依赖**，合成必须落在 owner 内部；连带发现 owner 没有 watcher、
   补偿必须有新通路。（这条最贵：它同时改变了 `useAudioPlayer` 要不要动、动多少，以及新增一条实机必测断言 A′。）
