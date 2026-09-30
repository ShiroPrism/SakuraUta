# 2026-09-23 探针对拍记录：probe-35-window-resize

> 环境：用户交互式终端里跑着的 dev 实例，CDP `127.0.0.1:9222`，渲染层 `http://127.0.0.1:5173/#/gojuuon`。
> 工具：`node scripts/probe-35-window-resize.mjs`（根 `package.json` 入口 `pnpm probe:window-resize`）。
> 沙箱内起不来 Electron（GPU 崩溃，历史已确认）→ 一律 attach 用户实例。
>
> 实测环境快照（每次运行都会打印）：`prefers-reduced-motion=false`、主题 `light`、**`document.hidden=true`（窗口被遮挡）**。
> 遮挡这一条对口径有决定性影响，见 §3；`Emulation` 会真的改窗口尺寸这一条对**收尾**有决定性影响，见 §3.3。

---

## 1. 对拍结论（AC7）

| 断言 | 旧行为（`transition-all`） | 新行为（`transition-[width]` / `[max-width]`） |
|---|---|---|
| AC1 同帧收敛 | ✖ 红 | ✔ 绿 |
| AC1-b `aside` 过渡属性不含 `height`/`all` | ✖ 红 | ✔ 绿 |
| AC4 拖拽语义无中间值 | ✖ 红 | ✔ 绿 |
| AC2-a 无 duration 非 0 的 `transition-property: all` | ✖ 红（9 条） | ✔ 绿（0 条） |
| AC2-b 尺寸驱动几何过渡仅两条例外 | ✔ 绿 | ✔ 绿 |
| AC3-a 页面 `--ok-base` 与底色表一致 | ✔ 绿 | ✔ 绿 |
| AC0 探针不残留（视口回到进入尺寸） | ✔ 绿 | ✔ 绿 |
| AC3 窗口底色跟随主题 | ✖ 红（API 未暴露） | ✖ 红（**只差一次 dev 重启**，见 §4） |
| 汇总 | **✖ 7 项失败 / 共 10 项** | **✖ 3 项失败 / 共 10 项** |

**对拍成立**：AC1 / AC1-b / AC4 / AC2-a 四条在未改动生产代码时**确实变红**，放回修复后**确实转绿**。
AC0 / AC2-b / AC3-a 在两侧都是绿的 —— 它们是「不许回归」的守卫断言，不是本缺陷的探测器。

> ⚠️ 这份对拍是用**最终版探针**（含 `dontSetVisibleSize: true` 与 AC0）跑的；中途换过一次激励方式，
> 换法之后**重跑过完整红/绿两轮**（见 §3.3 末尾）。

### 对拍的操作序列（可复现）

```bash
# 1) 旧行为：临时撤掉 SidebarNav.vue 的收窄（只撤这一个文件）
git stash push -- apps/desktop/src/renderer/components/navigation/SidebarNav.vue
node scripts/cdp-eval.mjs --expr "location.reload()"   # HMR 承不住类名变更，必须硬刷
sleep 7
node scripts/probe-35-window-resize.mjs                # → 红（见 §2.1）

# 2) 放回修复
git stash pop
node scripts/cdp-eval.mjs --expr "location.reload()"
sleep 7
node scripts/probe-35-window-resize.mjs                # → 绿（见 §2.2）
```

> 更早一次（改动生产代码**之前**、探针第一版）的红也是在同样的未改动状态下取到的，结论一致。

---

## 2. 原始输出

### 2.1 旧行为（红）

命令：`node scripts/probe-35-window-resize.mjs`（`SidebarNav.vue` 为 `transition-all duration-200 ease-in-out`）
退出码：`1`

```text
→ attach: http://127.0.0.1:5173/#/gojuuon

→ 基线：viewport 1536×703（innerHeight=703）  aside 220.0×703.2  transition-property=all duration=0.2s

ⓘ 环境：路由 #/gojuuon  主题 light  prefers-reduced-motion=false  document.hidden=true  windowSetBackgroundColor 已暴露
✖ AC1 视口高度 703→943 后【同一 tick】aside.height 与 clientHeight 差 ≤ 1px  — 同步首读 aside=703.20 client=943 差=239.80px；rAF 未产帧（窗口被遮挡），第一帧样本不参与判定
✖ AC1-b aside 的 transition-property 不含 height / all  — transition-property=all duration=0.2s
✖ AC4 拖拽语义无缓动：连续 5 次相邻尺寸变化，每次几何即等于目标（无中间值）  — →743: 同步首读 aside=703.20 稳定=703.20 首读≠目标!  →783: 同步首读 aside=703.20 稳定=703.20 首读≠目标!  →823: 同步首读 aside=703.20 稳定=703.20 首读≠目标!  →783: 同步首读 aside=703.20 稳定=703.20 首读≠目标!  →743: 同步首读 aside=703.20 稳定=703.20 首读≠目标!
✖ AC2-a body 内不存在 duration 非 0 的 `transition-property: all`  — ASIDE.border-[var(--ok-border)].bg-[[all] | DIV.max-w-[140px].opacity-100[all] | SPAN.max-w-[150px].op[all] | SPAN.max-w-[150px].op[all] …共 9 条
✔ AC2-b 会被窗口尺寸驱动的几何属性过渡仅 DESIGN.md §6 的两条例外（ok-progress / ok-sentence-collapse）  — 0 违规命中
ⓘ AC2 透明报告（不计失败）：2 条 width/max-width/文本度量/间距类过渡未被硬判据覆盖 —— DIV.ok-progress__track[margin-top] | DIV.ok-progress__thumb[width]。理由见脚本里 AC2_SCAN 的注释：侧栏折叠动效就走 width / max-width，且它们不被窗口尺寸驱动；外壳是否跟手由 AC1 / AC4 的实测几何覆盖。
✔ AC3-a 页面实时 --ok-base 与主题底色表一致  — 主题=light --ok-base=#fafafa 期望=#fafafa
✖ AC3-b light 主题底色 #fafafa == 主进程回读（getBackgroundColor）  — 入参=#fafafa 调用失败=Error invoking remote method 'window-set-background-color': Error: No handler registered for 'window-set-background-color'（preload 已生效但主进程没有该 handler ⇒ 运行中的 Electron主进程仍是重启前的代码，**重启 dev** 即可）
✖ AC3-b dark 主题底色 #111113 == 主进程回读（getBackgroundColor）  — 入参=#111113 调用失败=Error invoking remote method 'window-set-background-color': Error: No handler registered for 'window-set-background-color'（preload 已生效但主进程没有该 handler ⇒ 运行中的 Electron主进程仍是重启前的代码，**重启 dev** 即可）
✖ AC3-c 白名单：非法入参被忽略，回读仍是当前生效值（#111113）  — 入参=#00ff00 调用失败=Error invoking remote method 'window-set-background-color': Error: No handler registered for 'window-set-background-color'（preload 已生效但主进程没有该 handler ⇒ 运行中的 Electron主进程仍是重启前的代码，**重启 dev** 即可）
ⓘ 已把窗口底色恢复成当前主题（light）的 #fafafa，回读失败：Error invoking remote method 'window-set-background-color': Error: No handler registered for 'window-set-background-color'
✔ AC0 探针不残留：结束时视口几何回到进入时的尺寸  — 进入 1536×703 → 结束 1536×703（clearDeviceMetricsOverride）

✖ 7 项失败（共 10 项）
```

**根因的直接读数**：`AC1` 那一行 —— 视口从 703 改到 943 之后**同一 tick 内**
`aside` 仍停在 `703.20`，而 `documentElement.clientHeight` 已经是 `943`，**差 239.80px**。
`AC4` 更直白：连续 5 次相邻变化里 `aside` **一次都没跟上**（一直 703.20）。
这就是「内容区同帧、侧栏滞后 200ms」的实测形态。

### 2.2 新行为（绿）

命令：`node scripts/probe-35-window-resize.mjs`（收窄后）
退出码：`1`（仅因 AC3 的主进程未重启，见 §4）

```text
→ attach: http://127.0.0.1:5173/#/gojuuon

→ 基线：viewport 1536×703（innerHeight=703）  aside 220.0×703.2  transition-property=width duration=0.2s

ⓘ 环境：路由 #/gojuuon  主题 light  prefers-reduced-motion=false  document.hidden=true  windowSetBackgroundColor 已暴露
✔ AC1 视口高度 703→943 后【同一 tick】aside.height 与 clientHeight 差 ≤ 1px  — 同步首读 aside=943.20 client=943 差=0.20px；rAF 未产帧（窗口被遮挡），第一帧样本不参与判定
✔ AC1-b aside 的 transition-property 不含 height / all  — transition-property=width duration=0.2s
✔ AC4 拖拽语义无缓动：连续 5 次相邻尺寸变化，每次几何即等于目标（无中间值）  — →743: 同步首读 aside=743.20 稳定=743.20  →783: 同步首读 aside=783.20 稳定=783.20  →823: 同步首读 aside=823.20 稳定=823.20  →783: 同步首读 aside=783.20 稳定=783.20  →743: 同步首读 aside=743.20 稳定=743.20
✔ AC2-a body 内不存在 duration 非 0 的 `transition-property: all`  — 0 命中
✔ AC2-b 会被窗口尺寸驱动的几何属性过渡仅 DESIGN.md §6 的两条例外（ok-progress / ok-sentence-collapse）  — 0 违规命中
ⓘ AC2 透明报告（不计失败）：11 条 width/max-width/文本度量/间距类过渡未被硬判据覆盖 —— ASIDE.border-[var(--ok-border)].bg-[[width] | DIV.duration-[var(--ok-motion-base)].ease-[var([max-width] | SPAN.duration-[var(--ok-motion-base)].[max-width] …共 11 条。理由见脚本里 AC2_SCAN 的注释：侧栏折叠动效就走 width / max-width，且它们不被窗口尺寸驱动；外壳是否跟手由 AC1 / AC4 的实测几何覆盖。
✔ AC3-a 页面实时 --ok-base 与主题底色表一致  — 主题=light --ok-base=#fafafa 期望=#fafafa
✖ AC3-b …（主进程未重启，同 §2.1）
✖ AC3-b …（同上）
✖ AC3-c …（同上）
ⓘ 已把窗口底色恢复成当前主题（light）的 #fafafa，回读失败：Error invoking remote method 'window-set-background-color': Error: No handler registered for 'window-set-background-color'
✔ AC0 探针不残留：结束时视口几何回到进入时的尺寸  — 进入 1536×703 → 结束 1536×703（clearDeviceMetricsOverride）

✖ 3 项失败（共 10 项）
```

**对照**：`aside` 的 `transition-property` 从 `all` 变成 `width`，
同一 tick 的读从 `703.20` 变成 `943.20`（与 `clientHeight` 差 0.20px）——
0.20px 是 `aside` 自身 `703×1.000284` 的亚像素取整差（`devicePixelRatio=1.25`），远在 1px 门限内，两侧一直如此。

折叠动效未被砍掉（实机回读）：`transition-property=width` / `duration=0.2s` /
`timing=cubic-bezier(0.32, 0.72, 0, 1)`（= `--ok-ease`），`aside` 的 `w-[71px] ↔ w-[220px]`
与标签的 `max-width` 仍在过渡列表里。


---

## 3. ⚠️ 采样口径：为什么不用「等一会儿再读」，也不用 rAF 第一帧

这是本次取证最值得留档的一条 —— 第一版探针就是因为口径不对而**恒绿**（对拍失效）。

### 3.1 「等一小会儿再读」会洗掉缺陷

第一版在表达式里 `requestAnimationFrame` + `setTimeout(40)` 兜底取样，旧代码下：

```text
✖ AC1-b … — transition-property=all duration=0.2s
✔ AC1 … — 首帧 aside=943.20 client=943 差=0.20px（口径=setTimeout(40) 兜底）；对照：表达式内同步首读 aside=703.20 client=943
```

注意最后那句**对照**：`setTimeout(40)` 之后读到的已经是**终值**（绿），而同一表达式里
**第一条语句的同步读**读到的是 `703.20`（红）。40ms 就足够把 200ms 过渡洗到终值，
`await delay(200)` 更不用说。⇒ **只有「同一 tick 的同步读」是可用的。**

### 3.2 rAF 第一帧在这些机器上根本不触发

诊断实测（`document.hidden === true` 时 Chromium 不产帧）：

```text
before: {"computedHeight":"703.2px","rectHeight":703.2,"clientH":703,"dpr":1.25,"docHidden":true,"visibility":"hidden","animations":[{"prop":"height","currentTime":0,"playState":"running"}]}
rAF 200ms 内帧数: {"frames":0,"elapsed":1282}
```

- `document.hidden=true`（窗口被遮挡/最小化）⇒ **1.28 秒内 0 帧**，`requestAnimationFrame` 回调不触发；
- 那条 `height` 过渡**冻在 `currentTime: 0`**（playState 仍是 `running`），
  几何因此停在过渡起始值。

⇒ 结论：`rAF` 只在窗口**前台可见**时才产帧，把它当主判据会让探针在「被遮挡」的机器上完全失效。
最终口径 = **`Emulation.setDeviceMetricsOverride` 的响应回来后的同一 tick 发一次 `Runtime.evaluate`，
取第一条语句的同步读**（`getBoundingClientRect()` 自身会强制 style/layout flush，
过渡就在那次 flush 里启动，读到的即过渡的起始值）。
`firstFrame`（rAF 第一帧）仍然采一份：`frames > 0` 时作为**附加判据**一起断言，
帧没产出时只打印一行环境提示、不参与判定。

> 副作用（诚实记录）：`document.hidden=true` 时过渡不推进，探针跑完可能在页面上留下
> 一条**冻结**的过渡（窗口切回前台后自行补完）。窗口可见时不存在这个现象。
> 另：本次调试中一个临时诊断脚本曾在 `aside` 上留下 `style="height: 600px"`，
> 已用 `aside.style.height = ''` + 动画 `cancel()` 清掉并复核（`computed 703.2px` / `clientH 703`），
> 之后所有对拍都是在这个干净基线上跑的。

### 3.3 ⚠️ 第二个更危险的坑：`setDeviceMetricsOverride` 默认会**真的 resize 窗口**

`Emulation.setDeviceMetricsOverride` 的 `dontSetVisibleSize` 默认是 `false` —— 也就是
**「可见尺寸也跟着改」**。在本机 Electron 42 上这不是"改视口"，而是**真的把窗口 resize 成被模拟的尺寸**，
并且 `Emulation.clearDeviceMetricsOverride` 会把它还原成「启用 emulation 那一刻记录下来的尺寸」，
而不是进入前的尺寸。后果：**探针把用户的窗口留在了被改过的尺寸上**。

实测（同一 CDP 连接内连续观察，`innerHeight`）：

```text
开始                : 703
clearDeviceMetricsOverride →  [943,943,943,943,943]      ← 还原到"记录值"，不是 703
setDeviceMetricsOverride(1536,703) → [703,703,703,703,703]
clearDeviceMetricsOverride →  [943,943,943,943,943]      ← 又回到 943
Page.reload               →  703                          ← 只有导航才回到真实尺寸
```

（`943` 正是 AC1 用的目标高度 `703+240` —— 说明它来自**我自己的一次 override**，
不是窗口的自然尺寸；窗口的自然高度是 `703`，`screen.height = 864`。）

**修法**：所有 `setViewport` 一律带 `dontSetVisibleSize: true` ——
只覆盖 layout viewport、窗口本身不动。实测加上之后 `clear` 干净地落回真实尺寸且长期稳定：

```text
start                   : 703
set943(dontSetVisible)  : [943,943,943,943,943,943]
clear                   : [703,703,703,703,703,703]     ← 正确落回，且连续 6 次采样都稳定
set943(dontSetVisible)  : [943,943,943,943,943,943]
set703(dontSetVisible)  : [703,703,703,703,703,703]
clear                   : [703,703,703,703,703,703]
```

另外补了两点：
1. **收尾要等稳定再读**：Emulation 的生效/还原是**异步**的，单次读（哪怕 +360ms）可能落在中间态上
   —— 实测过一次「+360ms 读到 703、随后稳定在 943」，正是它让第一版 AC0 假绿。
   现在 `readSettledGeo()` 轮询到「连续两次读到同一尺寸」为止（最多 ~2.4s）。
2. **新增断言 `AC0 探针不残留`**：结束时视口几何必须回到进入时的尺寸，不符先显式重设兜底、
   再把结果本身判红/绿 —— 收尾失败会体现在退出码里，不会再静默污染用户的窗口。

> 因为激励方式从「默认（真的 resize 窗口）」换成了 `dontSetVisibleSize: true`，
> **换法之后把红/绿两轮完整重跑了一遍**（§2 的两份输出就是最终版探针的），对拍结论不变。
> 用户窗口的当前状态已复原为进入前的 `1536×703`（`AC0` 每次运行都会复核）。


---

## 4. AC3 的现状：只差一次 dev 重启（不是代码缺陷）

证据链三段，逐段都取到了：

1. **主进程/预加载代码已就位（构建产物级）**：
   ```text
   $ grep -c "window-set-background-color" apps/desktop/out/main/main.js apps/desktop/out/preload/preload.cjs
   out/main/main.js:2
   out/preload/preload.cjs:1
   $ grep -o 'backgroundColor: "#111113"' apps/desktop/out/main/main.js
   backgroundColor: "#111113"
   $ grep -o "windowSetBackgroundColor" apps/desktop/out/preload/preload.cjs
   windowSetBackgroundColor
   ```
2. **preload 通道真的生效了**：改完 preload 后 reload 一次渲染层，API 就暴露出来
   （`typeof window.okashi.windowSetBackgroundColor === "function"`）。
3. **但运行中的 Electron 主进程仍是重启前的代码**，所以 invoke 被 reject：
   ```text
   Error invoking remote method 'window-set-background-color':
   Error: No handler registered for 'window-set-background-color'
   ```
   这**恰好证明**渲染层 → preload → IPC 这条链路是通的，缺的只是主进程侧的 handler 注册。

⇒ `main/**` / `preload` 的改动 HMR 无效、且本机 dev 实例**不会**因文件变更自动重启（已轮询确认：
CDP target id 与进程都没变）。**请用户重启 `pnpm dev:desktop` 后重跑 `pnpm probe:window-resize`**，
AC3 的 3 条即可转绿；届时窗口底色才会真的跟随主题。

---

## 5. 已知的判据边界与遗留风险（不粉饰）

1. **AC2-a 是全 `body` 扫描，会抓到改动面之外的既有写法。**
   仓库里还剩两处**源码级** `transition-all`：
   `components/ui/button/index.ts`、`components/ui/accordion/AccordionTrigger.vue`（shadcn 原语）。
   当前路由没挂载它们（0 命中），但一旦打开分词页的 Button 或五十音词卡手风琴，AC2-a 就会变红。
   **那是真阳性**（同一反模式，DESIGN §6 / R4 同样禁止），不是本版改动的回归；
   本任务明文「不要扩大范围」，故未改这两处，留待后续任务决定。
2. **AC2-b 的属性集合不含 `width` / `max-width`**（脚本内有长注释说明理由）：
   侧栏折叠动效就走这两个属性、且它们是折叠状态驱动的固定 px 值、不被窗口尺寸驱动。
   把它们纳入会让本次按 design.md §2 收窄出来的 `transition-[width]` 被自己判红。
   横向是否跟手由 AC1 / AC4 的**实测几何**覆盖（行为判据优于属性名单）。
3. **AC5（R3 离散跳变缓动的条件门）本次未实现** —— design.md §4 的「阶段 4 条件门」明确不在本次范围，
   探针里没有帧间隔 / longtask 的代价采样。
4. **`Emulation` 与真实 OS 缩放不等价**：本探针只证明「布局视口变化时外壳同帧跟随」，
   真实窗口边框的拖拽手感仍需实机人工复核（`design.md §8` 已列为已知边界）。
5. **AC1 的 0.20px 常数**来自 `aside` 自身的亚像素取整（`devicePixelRatio=1.25`），
   不是误差累积；门限 1px 不变。

---

## 6. 本次交付的命令与门禁结果

```bash
node scripts/probe-35-window-resize.mjs   # 10 项断言：AC0 / AC1 / AC1-b / AC4 / AC2-a / AC2-b / AC3-a 绿；
                                          #   AC3-b×2 + AC3-c 红（待用户重启 dev —— 见 §4）
pnpm --filter @okashi/desktop build       # ✔ 通过（含 tsc -p tsconfig.json --noEmit）
pnpm lint                                 # ✖ 2217 problems，分布在 46 个文件 —— **全部来自 git-ignored 的
                                          #   本机垃圾目录**（.agents/ .playwright-mcp/ .qoder/ .trae/
                                          #   .github/skills/），与本次改动无关，且这些文件不被 git 跟踪；
                                          #   排除这些目录后整仓扫描：0 problem
npx eslint <本次改动的 6 个文件>            # ✔ 0 problem
npx prettier --check <本次改动的 6 个文件>  # ✔ 已格式化
```

> ⚠️ 探针只 attach 已运行的实例，**不会**重启 dev。改 `main/**` / `preload` 后必须先重启 `pnpm dev:desktop`
> 再跑探针，否则 AC3 那 3 条永远是红的（已实测 dev 实例不会因文件变更自动重启）。


---

## 7. 2026-09-23 `trellis-check` 复核：发现 → 是否修 → 证据

> 环境同上（`127.0.0.1:9222` 的 dev 实例，`#/gojuuon`，`prefers-reduced-motion=false`、主题 `light`、
> `document.hidden=true`）。**探针在本轮被改了两处**（见 7.2 / 7.3）⇒ §2 的原始输出里
> 「外壳链路（17 个元素）」「共 10 项」两处数字已过时（现为 **21 个元素 / 11 项**），其余结论不变；
> 下面的数字是本轮实测的。对拍两轮的**注入面 = 旧声明的完整还原**：`aside` + 主标题栏 + 两处标签元素。

### 7.1 旧行为对拍：独立复现（AC7）

不改工作树，用 CDP 把旧声明**原样注回** `aside`（等价于把 `transition-all duration-200 ease-in-out` 放回去）：

```js
aside.style.transitionProperty = 'all';
aside.style.transitionDuration = '0.2s';
aside.style.transitionTimingFunction = 'cubic-bezier(0.4, 0, 0.2, 1)';
```

同一份声明同时注入主标题栏（验 7.2 的收窄问题）与两处标签元素（验 7.4 的 `opacity` 副作用）。
`node scripts/probe-35-window-resize.mjs` → **退出码 1，8 项失败（共 11 项）**，四条缺陷类断言全红：

```text
✖ AC1    同步首读 aside=703.20 client=943 差=239.80px
✖ AC1-b  transition-property=all duration=0.2s
✖ AC4    →743: 同步首读 aside=703.20 稳定=703.20 首读≠目标! （5 次全同）
✖ AC2-a  外壳链路（21 个元素）… — ASIDE.border-[var(--ok-border)].bg-[[all] | HEADER.border-b.border-[var([all]
```

**结论：AC1 的「同一 tick 同步读」口径确实抓得住旧行为**，读数与 §2.1 完全一致（239.80px / 恒 703.20）。

- 方法说明：用 CDP 内联注入而不是 `git stash`，是为了**不碰工作树**（避免 `stash pop` 失败/漏还原这类二次风险）。
  注入前回读 `all | 0.2s | cubic-bezier(0.4,0,0.2,1)`、撤除后回读
  `width | 0.2s | cubic-bezier(0.32,0.72,0,1)`（= `--ok-ease`）+ `getAnimations().length === 0`、
  `style` 属性为空串 —— 页面已确认干净（无残留内联 style、无冻结过渡）。

### 7.2 发现 1（**已修**）：AC2-a 的「外壳链路」漏掉主标题栏

**证据**（注入式对拍，同一表达式里两处对照）：

```text
注入 transition-property: all 到 main                        → shellHits:  ["MAIN.ok-scroll.relative.min-h-0"]
注入 transition-property: all 到 [data-testid=custom-title-bar] → otherHits: ["HEADER.flex.h-[38px].flex-shrink-0"]  ← 只落透明报告
```

主标题栏是 `bg-[var(--ok-surface-1)]`、宽度跟着右主列的**可见表面** ⇒ 它若被加回 `transition-all`，
窗口横向缩放时表面会滞后于窗口边缘（右侧露出一条底色）—— 与 R1 同一缺陷类，只是不在 prd R1 的枚举里。
**未纳入的**：`h-[84px]` 底栏占位（空元素、无可见表面）、`main` 内的深层层级（View 内容 / shadcn 原语，
纳入会在其他路由假红）。

**修法**：`AC2_SCAN` 的锚点数组补 `document.querySelector('[data-testid="custom-title-bar"]')`，
并在脚本注释里写明「纳入理由 / 明确排除清单」。

**修后**：`shellSize 17 → 21`；上面两处注入**双双命中**（`ASIDE…[all] | HEADER…[all]`）；
正常态 `0 命中`（主标题栏子树里没有 `all`，其按钮用的是 `transition`+颜色类，不产生新命中/新假红）。

### 7.3 发现 2（**已修**）：AC3 的收尾复原只打 `ⓘ`、不是断言

探针自己会把窗口底色切到 `dark` / 非法值，最后复原成当前主题色；原实现只在失败时打一行 `ⓘ`
—— 「主题是亮色、窗口底色却停在 `#111113`」这种残留会**静默溜过**（而那正是 R2 要治的观感）。
与 `AC0` 的既定原则（「收尾失败必须体现在退出码里」）不一致 ⇒ 改为断言 **AC3-d 收尾：窗口底色已复原成当前主题色**。

**影响**：断言数 `10 → 11`；当前红项 `3 → 4`（`AC3-b`×2 / `AC3-c` / `AC3-d`，**同一个原因**：主进程未重启，见 §4）。
重启 dev 后这 4 条应一起转绿。

### 7.4 发现 3（**已修**）：收窄 `all` 时把两个标签元素的 `opacity` 淡出也一并摘掉了

`aside` 里那两处标签（Logo 文案容器 / 导航项 span）除了 `max-width` 之外还切 `opacity-0 ↔ opacity-100`
—— 旧写法 `transition-all` 顺带把 `opacity` 也做成了过渡，收窄成 `transition-[max-width]` 后
**淡出/淡入变成瞬时**。design.md §2 只讨论了 width/max-width，没写 opacity，属"收窄的连带副作用"，
而 design.md §8 恰好把「收窄过渡属性时误删折叠动效」列为已知风险（缓解 = 实机看，探针覆盖不到）。

**证据（实测，窗口被遮挡也能读；`getAnimations()` 在 `document.hidden` 下仍会列出冻结的过渡）**：

```text
对照（同一元素，注入属性后改值）：
  transition-property: width   + width 140→100   → getAnimations(): ["width"]     ← 探针口径可用
  transition-property: opacity + opacity 1→0     → getAnimations(): ["opacity"]
  transition-property: all     + opacity 1→0     → getAnimations(): ["opacity"]   ← **旧行为确实在过渡 opacity**
收窄后（现网 class）：
  transition-property: max-width + opacity 1→0   → getAnimations(): []             ← 已无过渡（CSS 语义：不在列表里就不动）
```

**修法**：两处 class 改为 `transition-[max-width,opacity] duration-[var(--ok-motion-base)] ease-[var(--ok-ease)]`
（回读确认：`max-width, opacity | 0.2s | cubic-bezier(0.32, 0.72, 0, 1)`）。
`opacity` 不在 AC2-b 的 LAYOUT 集合里、也不是 `all` ⇒ 探针维持 0 命中（只多了透明报告里的一行 `max-width`）。
选「补回」而不是「报告待定」的理由：本任务明文的取舍是**不砍既有折叠反馈**（design.md §2 已否决"直接删过渡"），
而 opacity 淡出是它历史上一直有的行为；把它留着不动的唯一代价是折叠时文字突兀消失。

### 7.5 本轮门禁与终态（实测）

```text
node scripts/probe-35-window-resize.mjs   # 绿态：11 项 / 4 红（AC3-b×2 + AC3-c + AC3-d，皆「主进程未重启」）
                                          #   AC0 ✔ / AC1 ✔（差 0.20px）/ AC1-b ✔ / AC4 ✔ / AC2-a ✔（21 元素 0 命中）/ AC2-b ✔ / AC3-a ✔
                                          # 注入态：11 项 / 8 红（AC1 / AC1-b / AC4 / AC2-a + 上述 4 条）
                                          # （红/绿两轮都在**最终代码**上重跑过：注入 → 判红 → 撤除 → 判绿 → 页面复核干净）
pnpm --filter @okashi/desktop build       # ✔ 通过（exit 0；SidebarNav 的 opacity 改动后又重跑一次，仍 exit 0）
npx eslint <改动 6 文件 + scripts/probe-35-window-resize.mjs>   # ✔ 0 problem（用 --format json 逐个复核 messages=0，确认不是「被 ignore 而静默通过」）
npx prettier --check <同上 7 文件>          # ✔ All matched files use Prettier code style
pnpm lint                                 # ✖ 2217 problems / 47 文件 —— 全部落在 .agents/ .github/skills/ .playwright-mcp/ .qoder/ .trae/
                                          #   `git ls-files` 对这五个目录命中数 = 0（一个都没被跟踪）；`.*/`（.gitignore:12）+ .agents/ .playwright-mcp/ 显式条目覆盖
                                          #   ⇒ 与本版改动无关，未动这些目录（.github 整体未被忽略，被忽略的只有未被跟踪的 .github/skills/）
```

**opacity 那处改动的产物复核**：产物 CSS 里确实生成了该规则（`out/renderer/assets/index-*.css`）：

```css
.transition-\[max-width\,opacity\] { transition-property: max-width, opacity; … }
```

（CSS 里逗号在**类名选择器**中转义成 `\,`，按 `transition-property:max-width,opacity` 直接 grep 会漏 —— 记录一下这个坑。）

**AC3 的推理链复核（构建产物级，非实机）**：

```text
apps/desktop/out/main/main.js
  backgroundColor: "#111113"                                   ✔
  ipcMain.handle("window-set-background-color", (_event, color) => { … WINDOW_BACKGROUND_COLORS.includes(color) … return target?.getBackgroundColor() ?? "" })
  registerWindowControlHandlers() 在 app.on('ready') 内、createMainWindow() 之后被调用（src/main/index.ts:94）  ✔ 在启动路径上
apps/desktop/out/preload/preload.cjs                            windowSetBackgroundColor ✔
```

⇒ 「重启 dev 后 AC3 能通」的推理链成立：**handler 注册点在启动路径上、白名单与回读都在构建产物里**。

### 7.6 核对到但**未修** / 判断不了的地方（不粉饰）

1. **`aside` 的 `width` 与两处标签的 `max-width` 仍是「duration 非 0 的布局属性过渡」**。
   prd AC2 的字面（「除 DESIGN.md §6 两条例外外，不存在 duration 非 0 的布局属性过渡」）与
   DESIGN §6 的「禁止：布局属性动画」**严格读都仍被违反** —— 只是从 `all`（超集）收窄成
   `width`/`max-width`（侧栏折叠所必需，design.md §2 已论证；AC2-b 也在脚本里明文豁免）。
   本任务明文「不新增第 3 条例外、不动 DESIGN/ADR」，故**未修**。**这是本轮唯一一处「契约字面 vs 实现」的残留张力**，
   需要后续任务二选一：把「折叠动效（width/max-width）」登记成第 3 条例外，或把折叠改成非布局属性动画。
2. **`SidebarNav.vue:26` 仍有内联时长** `transition duration-150`（既存，本次 diff 未触碰）。
   DESIGN §6 要求走 token（120/200/320），150ms 不在表内 ⇒ 字面违规。**未修**：它与本缺陷类无关
   （导航项不随窗口改尺寸），改它会把 150ms 变成 120ms（改观感）且与「不要扩大范围」冲突 ⇒ 登记待后续。
3. **AC3「创建时即为当前主题色」只在默认暗色下成立**：亮色用户的首帧窗口底色仍是 `#111113`，
   要等渲染层挂载后经 IPC 覆写（本次实测在同一任务内、首帧之前完成，但严格说不是「创建时」）。
   要真满足需主进程能读到持久化主题（另一条数据通道）⇒ 超出本任务范围，未修。
4. **`void window.okashi?.windowSetBackgroundColor?.(...)` 没有 `.catch`**：主进程未就绪时会产生一个
   unhandled rejection（当前 dev 状态每次挂载/切主题都会打一次）。判断：这**恰好是**「主进程仍是旧代码」的可见信号，
   加 `.catch` 会把它静音；而仓内 fire-and-forget 的惯例就是 `void xxx()`（如 `void audio.togglePlay()`）。
   ⇒ **不改**，但标为「可讨论」。
   顺带核对（问题 3）：`window.okashi?.method?.()` 与仓内主流写法一致 —— `useAnki:229` / `useDictionaries:63` /
   `useGojuuon:70` / `useSearch:156` / `useSettings:226` / `useWordStats:68` 全是这个形状；
   `useWindowControls` 的 `isElectron` 是它自己订阅逻辑用的常量。Electron 下 preload 一定注入 `window.okashi`
   （探针实测 `typeof window.okashi.windowSetBackgroundColor === "function"`）⇒ **不会静默不调用**。
5. **未验证的**：重启 dev 后 `AC3-b/c/d` 是否真的转绿（`getBackgroundColor()` 对 `setBackgroundColor` 在 Windows 上的
   回读语义只做了**静态复核**，没实机跑过）；实机侧栏折叠动效的观感（需人看，探针覆盖不到）——
   其中 7.4 补回的 `opacity` 淡出**尤其需要人眼确认**：我这边窗口被遮挡（`document.hidden=true`）、
   只能证明「属性回到了过渡列表里」，**证不了它看起来是对的**（若人看后认为折叠时文字瞬时消失更合适，
   把两处 class 改回 `transition-[max-width]` 即可，其余断言不受影响）。
6. **探针外壳集合的已知边界**（本轮已补一个、仍留两个）：纳入 = R1 枚举的层次 + 主标题栏；
   **不纳入** = `h-[84px]` 底栏占位（空元素、无可见表面）、`main` 内的深层层级（View 内容 / shadcn 原语）。
   在这两处注入 `transition-property: all` 只会落进「透明报告」、**不会判红**（实测：注入到两处标签元素
   → `allHitsOther` 2 条、`AC2-a` 仍绿）。这是**刻意的**取舍（否则打开分词页/五十音词卡会假红），
   但下一个人要清楚：它们不在回归网的硬判范围内。
7. **未误伤**（核对项）：`useWindowControls.ts`、`App.vue`、`DESIGN.md`、`docs/adr/` 均不在本轮 diff 内
   （`git status` 佐证：只 6 个文件 + 新探针 + `package.json` 入口）⇒ 「窗口状态唯一来源」（收敛轮数 / 最短观测窗口 /
   世代守卫）与「全屏是纯用户态」都未被触碰；也没给外壳加 width/height 过渡（R3 条件门未实现，符合预期）。
8. 探针的**状态面**复核：只**读** `location.hash` 与 `dataset.theme`，无 `localStorage` / `sessionStorage` 写入、
   无点击 / 无导航 / 不碰面板；会改的只有 layout viewport（`AC0` 断言）与窗口底色（本轮补上 `AC3-d` 断言）。



---

## 8. 2026-09-24 下半部分（R3 离散跳变缓动）交付：11 → **13 条断言**

> 环境：同上（`127.0.0.1:9222` 的 dev 实例，`#/search`，主题 `light`、`prefers-reduced-motion=false`）。
> 本轮**代码改动**：`useShellResizeEasing.ts`（新）、`App.vue`（根容器绑类 + 全局 `.ok-shell-easing`）、
> `SidebarNav.vue:26`（内联 `duration-150` → `duration-[var(--ok-motion-quick)]`）、
> `DESIGN.md §6`（例外 3 / 4）、`docs/adr/0036-*.md`（新）、探针（追加两条 + AC2 例外归类）。
> `useWindowControls.ts` **一行未动**。

### 8.1 终态：`node scripts/probe-35-window-resize.mjs` → **13/13 全绿，退出码 0**

```text
→ 基线：viewport 1091×731（innerHeight=731）  aside 71.0×731.2  transition-property=width duration=0.2s  真实内容区 inner=1091×731（outer=1106×738，仅供参考）

ⓘ 环境：路由 #/search  主题 light  prefers-reduced-motion=false  document.hidden=true  windowSetBackgroundColor 已暴露
✔ AC1    视口高度 731→971 后【同一 tick】aside.height 与 clientHeight 差 ≤ 1px  — 同步首读 aside=971.20 client=971 差=0.20px
✔ AC1-b  aside 的 transition-property 不含 height / all                       — width / 0.2s
✔ AC4    拖拽语义无缓动：连续 5 次相邻尺寸变化，每次几何即等于目标（无中间值）
✔ AC2-a  外壳链路（21 个元素）内不存在 duration 非 0 的 transition-property: all — 0 命中
✔ AC2-b  会被窗口尺寸驱动的几何属性过渡仅 §6 已登记的例外（例外 1/2/3/4）        — 0 违规命中
ⓘ AC2 已登记例外（不计失败，**不是债**）：例外 3 侧栏折叠 ×9；例外 1 底栏顶边进度条 ×2
ⓘ AC2 透明报告（不计失败）：2 条 —— ok-progress__track[margin-top] / ok-progress__thumb[width]
✔ AC3-a/b×2/c/d  窗口底色：页面 --ok-base == 主进程回读；白名单挡下非法值；收尾复原
✔ AC5-a  根容器：挂 ok-shell-easing 才声明 width+height 过渡（0.2s/0.2s）；摘掉后=all / 0s；收尾 hasClass=false
✔ AC5-b  接线验证：windowMaximize（离散事件）后根容器确实挂上 ok-shell-easing；最大化状态 进入=false → 结束=false
✔ AC0    探针不残留：结束时视口几何回到进入时的尺寸  — 进入 1091×731 → 结束 1091×731（clearDeviceMetricsOverride）
```

### 8.2 两条新断言的写法（与判据的边界）

- **AC5-a（非破坏性）**：`classList.add('ok-shell-easing')` → 读 computed `transition-property` / `duration`，
  `classList.remove(...)` 后再读一次。断言 = 「挂类时 `width`+`height` 都在且时长非 0」**且**
  「摘掉后**不再**声明尺寸过渡」**且** 「收尾 `hasClass === false`」。
  第二条是 R3 里「拖拽路径天然无过渡」的**可复现形式**（不带类就没有声明 ⇒ 内容与光标同帧）。
  读 computed style 不起过渡、不碰窗口 ⇒ 反复跑无副作用。
- **AC5-b（接线验证）**：`MutationObserver` 观察根元素 `class`，调一次 `window.okashi.windowMaximize()`。
  这是**唯一**能证明「类真的由**离散事件**挂上，而不是写了个永不生效的 CSS 类」的手段。
  - `windowMaximize` 是 **toggle** 语义 ⇒ 在页面内的 `try/finally` 里切回**进入时**的状态；
    进入时若已最大化，先切回还原态再观测（否则观测到的不是同一次跳变，收尾也会对不上）。
  - **收尾断言合并进本条**：`最大化状态已复原` 计入 AC5-b 的通过条件（不为它单开一条，保持 13 条）。
  - 调用前先 `Emulation.clearDeviceMetricsOverride`：让 OS 侧在**干净窗口**上做最大化 / 还原
    （带着被 override 的可见尺寸去 maximize，Electron 记录 restore bounds 时看到的是被改过的尺寸）。
  - 结束时**兜底** `root.classList.remove('ok-shell-easing')`：类残留 ⇒ 根容器**永久**声明尺寸过渡，
    正是 ADR-0036 决策 4 要排除的东西。

### 8.3 ⚠️ 本轮新踩到的坑：AC5-b 之后「页面内容区」会变，且 `outer*` **不可信**

这是本轮最值得留档的一条 —— 我第一版把「真实窗口几何必须复原」写成**硬判据**，结果制造了两次**假红**。

实测序列（同一台机器、同一 dev 实例，五次运行）：

| 轮次 | 进入时页面内容区 `inner` | AC5-b（maximize→还原）之后 | `outer*` |
|---|---|---|---|
| 1 | `1090×627` | `1090×700` | 未采（当时还没有这条读数） |
| 2 | `1090×702` | `1091×730` | `1104×709` → `1104×709`（**没变**） |
| 3 | `1091×658` | `1091×731` | `1106×738` → `1106×738`（**没变**） |
| 4 | `1091×658` | `1091×731` | **`160×28`**（垃圾值）→ `1106×738` |
| 5 | `1091×731` | `1091×731` | `1106×738` → `1106×738` |

- **`inner` 的变化量与「被 dock 的 DevTools 面板高度」吻合**（73 / 28 / 73 px），且 dev 下
  `mainWindow.ts` 就是 `openDevTools()` —— 最大化时 DevTools 面板收起、页面因此变高，收起后**保持**。
  所以第 5 轮（面板已收起）前后完全一致 ⇒ 这是**开发期产物**，不是窗口尺寸残留。
- **第 4 轮的 `outer*` 读到 `160×28`**（该值在窗口创建早期才可能出现），随后自己又变回 `1106×738`
  ⇒ `outerWidth/outerHeight` 在本机 Electron 42 **不是可靠信号**。（它「看着稳定」只是因为前几轮
  都恰好在同一个时刻读。）
- 我第二版把判据改成 `inner` 硬判 ⇒ 第 3 轮 AC5-b + AC0 **双红**；改成 `outer` 硬判 ⇒ 第 4 轮双红。
  两次都是**假红**（窗口外框根本没被改过，改的是 DevTools 面板）。
- **最终做法**：硬判只保留「**类出现过** + **最大化状态已复原**」（= 任务要求的判据，也是**能判定**的部分），
  「内容区变化 / 外框读数」一律**如实报告**（`ⓘ`，含本轮的全部实测数字），不判红。
  ⇒ 这正是 prd 自己对 AC2 的取舍原则：**红得不准的回归网会被人忽略，比没有更糟**。

**由此确定的两条已知边界（不粉饰）**：

1. 「真实窗口**外框**有没有被 AC5-b 的 toggle 改过」**本探针判定不了** —— 从页面内只有
   `outer*` 这一条线索，而它不可信。要确认只能**人看一眼窗口边框**。
2. `window.resizeTo()` 在本机实测**不可靠**：两次临时 `cdp-eval` 调用看起来改了窗口（`700→630`、`630→730`），
   随后连续三次调用（`627` / `702` / `730`）**读到完全相同的值、毫无效果**。
   ⇒ 既不可作「激励」，也不可作「复原」手段；本任务也明文禁止用它。**探针里没有用它。**

### 8.4 本轮的门禁与产物复核

```text
node scripts/probe-35-window-resize.mjs        # ✔ 13/13 全绿，退出码 0（§8.1）
pnpm --filter @okashi/desktop build            # ✔ 退出码 0
npx eslint  <改动 4 文件 + 探针>                # ✔ 0 problem（--format json 逐个复核 messages=0）
npx prettier --check <同上 5 文件 + DESIGN.md + ADR-0036>  # ✔ 全部已格式化
产物复核（构建级）：out/renderer/assets/index-*.css
  .ok-shell-easing {
    transition:
      width var(--ok-motion-base) var(--ok-ease),
      height var(--ok-motion-base) var(--ok-ease);
  }
  —— 规则确实进了产物（`grep -c shell-easing` = 1），不是只存在于源码。
  （⚠️ 上一轮记过的坑复现：Tailwind 的任意值类名在 CSS 里转义成 `\,` / `\(`，按明文 grep 会漏。）
```

### 8.5 本轮**没有**验证的部分（不粉饰）

1. **缓动观感**：`document.hidden` 在多次运行里**来回翻转**（既跑出过 `false`、也跑出过 `true`；
   `hidden=false` 时 rAF 确实产帧 —— 例如 `AC1` 的「rAF 第一帧」样本有值，说明那一轮窗口是可见的）。
   但 `hidden=true` 时 Chromium 不产帧、过渡**根本不推进**（§3.2 已实测）；而即便 `hidden=false`，
   AC5-a/AC5-b 判的也只是「声明了过渡 / 类是否挂上」，**没有任何一帧被采样、没有一次缓动进度被读取**。
   ⇒ 「最大化 / 还原时内容是否**看起来**在缓动追上」「拖拽是否仍然跟手」**必须由人在前台复核**——
   窗口可见的那一轮也没有做视觉判定，不要把它读成"已复核"。
   另：本轮**没有**验证「缓动期间的最大化真的平滑」（`AC5-b` 只证明类挂上了；要证明过渡真的推进，
   需要额外读 `root.getAnimations()` 的 `currentTime` / `playState`，本任务未要求，也未做）。
2. **侧栏折叠的观感**（上一轮 7.4 补回的 `opacity` 淡出）同样仍需人眼确认 —— 本轮未触碰它。
3. **`AC2` 的例外归类是"登记"而不是"收敛"**：`aside` 的 `width` / 标签的 `max-width` 仍是
   duration 非 0 的**布局属性过渡**，只是现在有了 `DESIGN.md §6` 例外 3 与 ADR-0036 的判据
   （硬边界：**只随折叠状态变化、不得随窗口尺寸变化**）。上一轮 7.6 第 1、2 条至此**收口**。



---

## 9. 2026-09-24 末轮 `trellis-check` 全范围复核（**AC5-b 会扰动用户环境**那条查清了）

> 环境：同上（`127.0.0.1:9222`，`#/search`，主题 `light`，`prefers-reduced-motion=false`，
> `document.hidden=true`）。窗口真实几何 `{x:132,y:11,1092×731}`、`isMaximized=false`、`isFullScreen=false`。
>
> **本轮新增了一种取证手段（关键）**：`process._debugProcess(<Electron 主进程 pid>)` 打开**主进程 node inspector**
> （`127.0.0.1:9229`），再 `createRequire(process.execPath)('electron')` 拿到 `BrowserWindow`，直接读
> `getBounds()` / `getContentBounds()` / `isMaximized()` —— 这是**窗口外框的真值**，页面内的 `inner*`/`outer*`
> 之争到此结束。（只读；副作用仅是主进程多开一个调试端口，重启 dev 即消失。）

### 9.1 发现 1（**已修**）：AC5-b 会**真的**最大化用户的窗口 —— 但**没有尺寸残留**；把「页面读数变化」当成残留是**误判**

主进程真值监视（250–400ms 采样）在 4 次运行中抓到的序列（`--window-toggle` 与早前的 13 条版本）：

```text
+0.0s  {b: 132,11,1092×731,  c: 1091×731,  max:false}      ← 进入
+9.8s  {b: -7,-7,1552×840,   c: 1536×824,  max:true}       ← 真的最大化了
+10.2s {b: 132,11,1092×731,  c: 1091×731,  max:false}      ← 原样复原
（此后 90s 一直 (same)）
```

⇒ **① 复原是真的**（`try/finally` + 加固后的收敛循环；结束时 bounds 与进入时逐位相同、`max=false`）；
**② 残留不在窗口上，而在页面读数上**：窗口被遮挡（`document.hidden=true`）时渲染层**不把视口回落** ——
本轮实测跑完 **数分钟后** 页面仍读到 `1536×751`（`innerW=1536` 恰是**屏幕宽**），而窗口真值早已是 `1092×731`；
再往后它又会自己回到 `1091×731`（观测到过翻转）。

**用户报的「跑完 viewport 从 1042×700 变成 1536×751（isMaximized=false）」= 上面这条**，
**不是窗口被改大**。

**子代理解释「docked DevTools 面板在 maximize/还原时被收起」⇒ 判定：不成立（至少不完备）**：

- 决定性的反证是**宽度**：`1536` = `screen.availWidth`（屏幕宽），任何「面板收起」都解释不了宽度变化；
- 且本机 DevTools **不是 73px 的停靠条**：直接读 `devtools://` target 的 viewport 得到
  `inner/outer = 1536×824`（= 最大化窗口的内容尺寸），是一个**顶层独立窗口**；
- 最大化期间 `content = 1536×824` 而页面 `inner = 1536×751`，那 73px 的差值本轮**没有定位到单一来源**
  （停靠面板 / 另一个 devtools 实例都有可能）—— 但即便它是面板，也解释不了 1536 这个宽度。
- 结论：真正的成因是**渲染层视口滞后**（遮挡环境不产帧），已按此改写探针里的说明文字。

### 9.2 发现 2（**已修**）：AC5-b 默认跑 = 日常回归网会动用户的窗口

处置 = **显式开关**：默认只跑非破坏性的 AC5-a（覆盖 prd 的 AC5 判据：挂类才声明过渡 / 不带类无过渡），
`AC5-b` 只在 `--window-toggle` 下跑；汇总把跳过项单独计数（不再混进"全绿"里）。

```
node scripts/probe-35-window-resize.mjs                  → 12 通过 / 1 跳过 / 0 失败，exit 0（连跑两轮一致，无 flaky）
node scripts/probe-35-window-resize.mjs --window-toggle  → 13/13，exit 0
pnpm probe:window-resize -- --window-toggle              → 13/13，exit 0（pnpm 透传 flag 实测可用）
```

默认运行的基线打印里新增一条 ⓘ：`|innerW − outerW| > 24` 时提示「页面视口可能滞后于窗口真实尺寸，
不要把绝对尺寸当成用户窗口有多大」——因为滞后会让**后续**探针把基线取成 `1536×751`（判据是相对比较，
断言仍成立，但绝对数字不再描述真实窗口）。

### 9.3 发现 3（**已修**）：AC5-b 的复原循环可能在**陈旧回读**上提前 break

原实现 `if (await windowIsMaximized() === wasMaximized) break;`：toggle 之后马上回读**可能还是旧值**
⇒ 会在窗口仍处最大化时收工（而收尾断言读的是同一个会滞后的 API，会**假绿**）。
改为「**连续 3 次**读到同一状态才算落定（约 750ms），中途不符就再 toggle 一次」。
⚠️ 仍**不是**铁证：真实外框只能用主进程 `getBounds()` 独立复核（本轮已做，见 9.1）。

### 9.4 发现 4（**已修**）：`change-log/0.35.0.md` 里有失效陈述

- 上半部分验证表仍写「实机 11 条 / 7 绿 / 4 红」+「4 条 AC3 失败 = 缺一次 dev 重启」——
  **已过时**（dev 早已重启，本轮两轮实测 `AC3-a/b×2/c/d` 全绿）。已改为指向文末的最终验证表并注明当时的原因。
- 「AC5-b 判不了窗口外框有没有被改过」→ 已查清（9.1），已改写成结论 + 开关说明。
- `ADR-0036` 同步补：证据 4 写明 `--window-toggle`；「已知债」新增第 5 条 = 缓动是否真的推进**未验证**（见 9.5）。

### 9.5 判断不了 / 未修（不粉饰）

1. **决策 3 的缓动到底有没有推进，本轮仍判不了**，而且发现一条**时序风险**（新）：
   CSS 过渡只在**属性变化时的 after-change style** 里已声明才启动，而 `window-maximized-state` 是主进程在
   `maximize` **之后**异步推到渲染层的 —— 若渲染层先应用了新视口再收到事件，**这一步就不会缓动**（类挂上了、
   但尺寸早已跳完）。窗口被遮挡时不产帧、两种顺序都可能 ⇒ **只能人眼复核**。
   ⚠️ 不要据此把类改成常驻声明"兜底"——那正是 ADR-0036 决策 4 排除的东西。
2. **`document.hidden=true` 时页面几何读数会在「真实尺寸」与「最大化尺寸」之间翻转**（本轮观测到多次），
   所以**任何**依赖页面绝对尺寸的结论都要用主进程真值复核；本轮的窗口结论全部来自 `getBounds()`。
3. 探针**入口不主动 clear emulation**：若上一轮（`--window-toggle`）留下了滞后的视口，基线会取到那个滞后值。
   判据是相对比较、断言不受影响；本轮**没有**在最后一刻引入「入口先 clear」这种未经验证的行为改动。
4. 最大化期间页面读数少了 73px 的**单一来源未定位**（见 9.1）—— 与本任务的判据无关，如实登记。

### 9.6 逐条核对为「无需改」的项

- `useWindowControls.ts` **一行未改**（`git status` 里不存在它；收敛轮数 / 最短观测窗口 / 世代守卫原样）。
- `DESIGN.md §6` 例外 3 的边界③「被过渡属性不得随窗口尺寸变化」与 `SidebarNav.vue` 的实际 class 一致
  （`transition-[width]` / `transition-[max-width,opacity]`，宽度是 `w-[71px]↔w-[220px]` 的固定 px；无 `height`、无 `all`）。
- 例外 4 的边界②「只能由离散事件驱动、不得监听 `resize`」与实现一致：`useShellResizeEasing.ts` 里**没有**
  `resize` / `ResizeObserver` / `setInterval`，只有 `onWindowMaximizedChange` / `onWindowFullscreenChange` + 一个 `setTimeout`。
- 例外 4 的边界③「窗口外不声明过渡」：AC5-a 实测「摘类后 computed = `all / 0s`」（无时长 ⇒ 无过渡），收尾 `hasClass=false`。
- 模块级 ref + 引用计数：`useShellResizeEasing` 全仓唯一消费者是 `App.vue`（grep 证实）；`onMounted/onUnmounted` 成对；
  `readonly(ref)` 在模板 `:class` 里仍具响应性（AC5-b 的 MutationObserver 实测类被挂上）。
- `prefers-reduced-motion`：token 被 `.okashi-theme, :root` 覆写成 `0.01ms` ⇒ 过渡窗口缩到 `0.01+80ms`，
  类**不会**永久挂着（`EASING_TAIL_MS` 是固定余量，不是无限期）。
- `window.okashi` 不存在时（`dev:desktop:browser`）不抛：`isElectron` 在模块加载时用可选链求值，`subscribe()` 提前 return。
- 采样口径：`setDeviceMetricsOverride` 响应回来的**同一 tick 同步读**仍是主判据（无 `await sleep` 后断言几何的写法）；
  `dontSetVisibleSize: true` 仍在（本轮主进程真值证实默认运行**全程没碰过窗口**）。
- 探针两轮连跑：12 通过 / 1 跳过 / 0 失败，两次一致（无 flaky）。

### 9.7 门禁与收尾

```text
node scripts/probe-35-window-resize.mjs（默认）        # 12 通过 / 1 跳过 / 0 失败 ×2，exit 0
node scripts/probe-35-window-resize.mjs --window-toggle # 13/13，exit 0（主进程真值：原样复原）
pnpm --filter @okashi/desktop build                     # exit 0
npx eslint <本次改动文件 + 探针>                         # 0 problem
npx prettier --check <同上一组>                          # 全部已格式化
收尾复核（主进程真值）：bounds 132,11,1092×731 / max=false / full=false / min=false（= 进入时）
页面：inner 1091×731、截图 1364×914 physical = 1091×731 CSS、主题 light、hash #/search（未变）
```

## 10. 2026-09-24 增量复核（`trellis-check`）：`armShellEasing`「提前布置」这一组

> **范围**：只复核 §9 之后的增量 —— `useShellResizeEasing.armShellEasing()`（新增导出）、`useWindowControls`
> 的三处调用、`DESIGN.md §6` 例外 4 边界⑤、`docs/adr/0036-*.md` 已知债 §5、探针 `AC5-b` 改「点真实标题栏按钮 +
> `preArmed`」、`change-log/0.35.0.md` 未验证 §2、`.workbuddy/memory/2026-09-24.md`。
> ⚠️ §9.6 里那句「`useWindowControls.ts` 一行未改（`git status` 里不存在它）」**已被本轮增量取代**：
> 现在它是 `1 file changed, 7 insertions(+)`（1 行 import + 3 处调用 + 3 行注释）；`reconcileWindowState`
> 的轮数（≤4）/ 180ms / 最短观测窗口 400ms / 世代守卫**逐字节未动**（`git diff -U0` 只有 4 个 hunk）。

### 10.1 结论摘要

| # | 发现 | 是否修 | 证据 |
| --- | --- | --- | --- |
| 1 | `AC5-b` 的 `preArmed` 有**假绿路径**：「点击前已残留类」也会读成 true | **已修** | §10.3 |
| 2 | `armShellEasing()` 的注释与另外三处**措辞不齐**（"大概率不会启动" vs "不保证"；调用点只写了 2 个按钮） | **已修** | §10.4 |
| 3 | 探针文件头的 `AC5-b` 描述仍是旧判据（`windowMaximize()`、没提 `preArmed`）；`AC2` 行仍写"两条例外" | **已修** | §10.5 |
| 4 | 顺带**定位**了 §9.1 的「73px 单一来源未定位」= **docked DevTools 面板** | 记录 | §10.6 |
| 5 | 三处调用**都在第一个 `await` 之前**；`close` / `minimize` 不需要；面板里的全屏按钮走的就是 `toggleFullscreen` | 无需改 | §10.7 |

### 10.2 逐个原语核对「arm 在第一个 `await` 之前」（静态）

```text
maximize          : if(!isElectron) return → bumpEpoch() → armShellEasing() → await windowMaximize()
toggleFullscreen  : if(!isElectron) return → bumpEpoch() → armShellEasing() → await windowToggleFullscreen()
exitFullScreen    : if(!isElectron) return → bumpEpoch() → armShellEasing() → await windowExitFullscreen()
```

- **会改窗口尺寸的入口只有这三条**（`grep` 全 renderer：`windowMaximize` / `windowToggleFullscreen` /
  `windowExitFullscreen` 的调用点只有 `useWindowControls`；主进程 `registerWindowControlHandlers` 里也没有第四条）；
  面板（`NowPlayingTitleBar.vue:16`）与主标题栏（`CustomTitleBar.vue:28`）的全屏按钮**都是** `toggleFullscreen`。
- `close` / `minimize` **不需要**：前者窗口消失，后者不改可见几何（最小化期间不产帧，挂类没有意义）。
- `exitFullScreen` 当前**没有调用方**（0.32.1 起面板生命周期刻意不碰全屏），在这里 arm 是**防御性**的：
  多开一次窗口期不会被观察到（没有几何变化就不会启动过渡），不会误导。
- OS 侧路径（`Win+↑`、贴靠、双击 `-webkit-app-region: drag` 区、系统手势）**结构上无法**提前布置 —— 已登记为边界⑤。

### 10.3 对拍（**本轮关键证据**）：拿掉提前布置 → `preArmed` 变 false、`AC5-b` 变红

方法要点（**必须做的一步**）：改完源码后**强制整页重载**，并用
`fetch('/composables/useWindowControls.ts')` 读 **Vite 实际服务的模块文本**确认改动真的在跑着的页里
（只改 `.ts` 时 HMR 不可信；重载用 `window.__marker` 是否消失来证明"确实重载了"）。

```text
# ① 全清（import + 三处调用全部注释）→ 服务的模块里 armShellEasing() 命中 0 次
node scripts/probe-35-window-resize.mjs --window-toggle
✖ AC5-b 接线验证：… 触发=title-bar-button 提前布置(微任务内已挂类)=false 观察到类出现过=true；
        最大化状态 进入=false → 结束=false；窗口几何 前 inner 1076×731 / outer 1091×738 → 后 同上
✖ 1 项失败（共 13 项）   exit 1        ← 变红 ✅（`seen=true` 证明事件路径仍然会挂类）

# ② 恢复（服务的模块里 armShellEasing() 命中 3 次）
node scripts/probe-35-window-resize.mjs --window-toggle
✔ AC5-b … 点击前类残留=false 提前布置(微任务内已挂类)=true 观察到类出现过=true …  ✔ 全部通过（共 13 项） exit 0
```

- **判据站得住**：`seen=true`（事件路径会挂类）与 `preArmed` 的真假**解耦**，`preArmed` 只可能来自
  「点击那一刻类已经在了」。点击→`armShellEasing()` 写 Vue ref→渲染队列在**微任务**里 flush（等 2 个微任务留富余），
  而 `window-maximized-state` 要**一次 IPC 往返**（主进程→渲染层，结构上不可能落在微任务里）⇒ 微任务内读到 true
  只能是提前布置的功劳。
- ② 「点击前类残留=false」是**本轮新加的前置条件**（见 10.3.1）：
  ⚠️ ① 那一轮没跑到它（当时探针还没有这段），② 才是加固后的输出。

#### 10.3.1 发现 1（**已修**）：`preArmed` 的假绿路径

`preArmed` 原本只判「点击后微任务内类已挂」。但**事件路径开的窗口有 280ms 尾巴**（`--ok-motion-base` 200ms +
`EASING_TAIL_MS` 80ms），而 `AC5-b` 自带一个**会先触发一次离散跳变**的分支：进入时窗口**已最大化**时，
它先用 `window.okashi.windowMaximize()`（**IPC 直调，只有事件挂类**）切回还原态、`wait(100)` 后即点按钮
⇒ 那一次残留的类**正好还在**，于是**没有** `armShellEasing` 也会读到 `preArmed=true`（假绿）。

修法（探针内）：点之前先等类自然摘掉（有界 2s），并把 `preArmedBefore === false` **一并计入判据**；
输出串多打一项「点击前类残留=」。行为不受影响（正常路径下类是缺席的，等待 0 次迭代）。

⚠️ **未端到端验证**：要真正跑到「等待摘掉」这条分支，进入态就必须是**最大化** —— 那会把用户的窗口
**留在最大化**（探针只保证切回"进入时"的状态），所以没有做。该分支只是"有界轮询到类消失"，逻辑平凡；
正常路径（②）与降级路径（①）都实测过。

### 10.4 发现 2（**已修**）：四处措辞不齐

| 位置 | 原文 | 改为 |
| --- | --- | --- |
| `useShellResizeEasing.ts`（`armShellEasing` 注释） | 调用点写作「标题栏的最大化 / 全屏按钮」；边界写作「缓动**大概率不会**启动」 | 「`useWindowControls` 的三个变更原语：最大化 / 全屏切换 / 退全屏」；「**不保证**有缓动（大概率不会启动）」 |

⇒ 与 `DESIGN.md §6` 边界⑤ / `ADR-0036` 已知债 §5 / `change-log/0.35.0.md`「未验证」§2 的「**不保证**有缓动」
统一为**同一条陈述**（另外三处本来就是同一个意思，本轮未动）。判据侧也统一成"三个变更原语"，
避免"文档说 3 处、代码注释说 2 个按钮"这种两套说法。

**同一段里还揪出一处括号未闭合（已修）**：`DESIGN.md §6` 的**例外 3** 以「（**例外 3：侧栏折叠**」开括号，
但结束在「…把守）。」处**没有**收 —— 那个「）」其实是在**例外 4** 段末「见 ADR-0036。）」才收的，
于是「例外 4」整段被读成「例外 3」括号**内部**的子句（例外 1 / 2 都是自闭合的「（例外 N：…。）」）。
改为：例外 3 在自身末句收括号（同例外 2 的形制），例外 4 段首补开括号。**纯版式**，措辞与判据一字未动
（`git diff DESIGN.md` 仍是 24 个「+」）。

### 10.5 发现 3（**已修**）：探针自述没跟上

- 文件头的 `AC5-b` 说明仍写「`windowMaximize()` 之后，根容器确实被挂上」（旧判据），
  已改为「点**真实标题栏按钮** + 要求点击后**两个微任务内**类已挂上（`preArmed`）+ 点击前类缺席」，
  并写清它对应 `DESIGN.md §6` 边界⑤ / `ADR-0036` §5。
- 文件头 `AC2` 行仍写「只允许 `DESIGN.md §6` 的**两条例外**元素」→ 改为「已登记的例外（1/2/3/4，见 `AC2-b`）」。

### 10.6 顺带定位：§9.1 的「73px 单一来源未定位」= **docked DevTools 面板**

本轮实例终态出现「主进程真值 `getContentSize()` = 1076×731（`getBounds` 1077×731、`zoom=1`），
而页面 `innerHeight` = 658」—— 就是 §9.1 / ADR §5 记的那个 **73px**。查清了（实测，非推断）：

```text
page screenshot        1345×823 physical ÷ 1.25 dpr = 1076×658 CSS   ← 页面真的只有 658 高
main: webContents.devToolsWebContents !== null  ⇒ **DevTools 是 docked（贴在窗口里）**
§9.1 的读数 1536×751  = 最大化后的内容区 1536×824 − 73 ✓（同一个 73）
```

⇒ 73px 是**docked DevTools 面板**占掉的那条，不是窗口残留、也不是本任务改动引起的。
⚠️ 文档里「窗口被遮挡时渲染层视口不回落」的**结论不变**：最大化后页面高度本应是 751，却停在 658
⇒ 确实没更新；只是 658 这个**常量**本身不再是谜（= 未最大化时的 731 − 73）。

### 10.7 判断不了 / 未跑到的部分（不粉饰）

1. §10.3.1 的「等待摘掉」分支**未端到端验证**（原因见那里）。
2. **缓动观感 / 拖拽是否仍跟手**仍只能人眼判：`AC5-a` / `AC5-b` 只判"声明了过渡 / 类抢在事件之前挂上"，
   **没有采样任何一帧**（`document.hidden` 时不产帧，本机此路不通）。
3. **窗口期的耦合**（结构性、ADR-0036 决策 4 已接受的形状）：`armShellEasing` 把窗口期**提前**了，
   所以「点完最大化后 280ms 内立刻拖拽窗口」会让那一段拖拽也被缓动（根容器在窗口期内声明了 `width/height`）。
   这是"过渡窗口"定义本身带来的，不是新增缺陷；要消除只能改成常驻声明或启发式判断拖拽 —— 两条都被
   ADR-0036 决策 4 明确排除。**本任务范围内未改**。
4. `armShellEasing()` 的 `typeof window === 'undefined'` 守卫**在浏览器模式下不可达**（三处调用都先
   `if (!isElectron) return`），所以"`dev:desktop:browser` 下调用它会不会出问题"在本仓**跑不到**；
   真要跑也只会让根容器挂 280ms 的类再摘掉（无几何变化 ⇒ 无过渡）。**未加 `isElectron` 守卫**：
   不为一条不可达路径引入未经对拍的行为改动。

### 10.8 门禁与实例终态（本轮实测）

```text
node scripts/probe-35-window-resize.mjs（默认）          # 12 通过 / 1 跳过 / 0 失败，exit 0（含加固版、冻结后再跑一次）
node scripts/probe-35-window-resize.mjs --window-toggle   # 13/13，exit 0（`preArmed=true`）
（对拍：三处 arm 注释 + 整页重载 → 12 通过 / 1 跳过 / **1 失败**，exit 1）
pnpm --filter @okashi/desktop build                       # exit 0；产物 assets/index-VRzXvpkD.css 内含 .ok-shell-easing{transition:width …,height …}
npx eslint <改动文件 + 探针>                               # 0 problem
npx prettier --check <同上一组 + 4 份文档>                  # All matched files use Prettier code style
收尾复核（主进程真值，跑完 4 轮真实最大化/还原之后）：bounds {x:8,y:22,1077×731} / max=false / full=false /
  min=false / zoom=1 / bg=#FAFAFA —— 与**本轮进入时**逐字相同（无窗口残留）
页面：theme=light、hash=#/search、localStorage 仍是同样 5 个 key、根容器**无** `ok-shell-easing` 残留
```

### 10.9 建议写进 `.trellis/spec/`（**只给清单，本轮未动 spec**）

1. **`transition-property: all` 抓不住**（`frontend/quality-guidelines.md` →「Forbidden Patterns」）：
   按属性名扫描（`/width|height/`）**匹配不到字符串 `"all"`**；0.34 的手写检查就是这么漏掉它的。
   外壳（任何会被窗口尺寸推动的祖先）**禁止** `transition-property: all`；过渡必须**按属性名收窄**。
2. **过渡必须「提前布置」，且这是结构性要求**（`quality-guidelines.md` →「Renderer Environment Limitations」）：
   CSS 过渡只在 `transition-property` 于**上一次样式重算**已生效时才启动；由自己发起的离散尺寸跳变
   （最大化 / 全屏）必须在 `invoke` 之前挂类 —— 靠"事件回推"挂类**等于没做**。
3. **工具必须先对拍再采信**（`quality-guidelines.md` →「Validation Requirements」）：
   探针引入新判据时，先用**降级**（把实现改回旧行为）确认该判据会**变红**，再采信它的绿灯；
   且判据要有**前置条件**（例：`preArmed` 必须同时要求"点击前无残留类"），否则会假绿。
4. **`.ts` 模块改动的验收必须先整页重载**（同节，紧挨已有的"HMR 不认 return shape"那条）：
   HMR 对普通 `.ts` 模块不可靠；重载后用 `fetch('/<vite 路径>')` 读**服务端实际返回的模块文本**
   自证改动已在跑着的页里（`window.__marker` 消失可证明确实重载过）。
5. **窗口真值只能从主进程读**（同节）：页面内 `outerWidth/outerHeight` 会返回垃圾值、`innerHeight` 会被
   **docked DevTools 面板**吃掉 73px；判"窗口有没有被留下改动"必须走主进程 `getBounds()` / `getContentSize()`。
