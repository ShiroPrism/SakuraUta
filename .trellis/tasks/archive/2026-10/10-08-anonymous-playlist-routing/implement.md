# 执行计划：非网易云歌单匿名导入

## 执行顺序（按依赖，每批可独立验证）

### 批 1 — `match.ts` 缺口修复（纯函数，可单测，无网络）

- [ ] **1.1** 新建 `packages/music-import/src/track-identity.ts`
  - `VOCAL_ALIAS` 窄表（`初音未来→初音ミク`、`镜音铃→鏡音リン`），注释写明出处与「不做模糊」的理由
  - `alignVocalAliases(artists)`：把源侧艺人规范化到目标侧形态
  - `matchTrackIdentity({ title, artists, durationSec }, candidate)`：**候选** = 标题严格（调 `isTrackMatch` 的标题侧）AND 艺人集合有交集 AND 时长差异 < 5%
  - `normalizeDuration`：**显式处理毫秒/秒**（候选侧标 `durationMs`，源侧标 `durationSec`），注释钉住「网易云 `dt` 是毫秒」这个实测坑
  - ⚠️ **不改 `match.ts` 的任何既有导出**
- [ ] **1.2** 新建 `packages/music-import/tests/track-identity.test.ts`
  - 正向：实测 3 个 MISS 案例（`柔く、ほどいて`/`年轮蛋糕`/`ヤラララ`）修复后应 ≥ 2 命中
  - 正向：Vocal 异名对照生效（`初音未来/重音テト` ↔ `初音ミク/重音テト`）
  - **反向（防假阳性）**：ADR-0043 记录过的假阳性案例（`artist` vs `otherartist`、`Peaky Peaky` vs `感谢祭day2 peaky peaky`）在集合口径下**仍判负**
  - **反向（时长闸门）**：标题与艺人完全一致但时长差 > 5% ⇒ 判负
  - **单位守卫**：毫秒值被当秒传入时不得误判为「差 1000 倍」
- [ ] **1.3** 跑 `pnpm --filter @okashi/music-import test` 并**对拍验证**：临时把新函数退回严格口径，用例须变红；还原后复跑须全绿
- [ ] **1.4** 跑 `pnpm --filter @okashi/music-import typecheck` + `build`

**批 1 验证门**：测试全绿 + 对拍变红 + typecheck 0 错误，方可进入批 2。

### 批 2 — provider 能力（离线可测，算法注释须带出处）

- [ ] **2.1** `providers/qq-anon.ts`：QQ 歌单匿名读取
  - `ag-1` AES-GCM 加密 + `zzc` SHA-1 签名，**自行实现**，注释写明算法出处与「不移植第三方包」的理由
  - ⚠️ **不依赖 `vs`**（ADR-0044 发现 2：QQ 歌单的 `vs` 时有时无，补取得 34 个空字符串）
  - 空 `uin`/`keyst` 即可工作（实测 `code=0`）
- [ ] **2.2** `providers/kuwo-anon.ts`：酷我歌单匿名读取
  - `secret` 派生（含 `Math.random()` ⇒ 每次不同，注释须写明「一次性」这个实测结论）
  - ⚠️ secret 失败时**不得**回退到「当 cookie 无 csrf」
- [ ] **2.3** `tests/qq-anon.test.ts` / `tests/kuwo-anon.test.ts`：离线用例注入 stub fetch
  - 断言请求构造正确（URL、请求头、加密体非空）
  - 断言**失败显式抛 `ImportError`**（`playlist_unavailable` / `network`），不返回空结果
- [ ] **2.4** 跑包测试 + `pnpm check:architecture`（门禁 `@meting/core` 引用点必须仍唯一）

**批 2 验证门**：离线用例全绿 + 架构门禁 0 violations。

### 批 3 — 路由编排接入

- [ ] **3.1** `import-runner.ts` 加路由入口：外部元数据 → 网易云搜索 → `matchTrackIdentity` → gdstudio
  - ⚠️ **不改既有 `resolveTrackSource`**（换源路径零变化）
  - ⚠️ `dt` 毫秒 → 秒的换算点须有注释与用例
- [ ] **3.2** 失败归类：`no_match` / `no_url` / `playlist_unavailable`，**显式上报不静默**
- [ ] **3.3** 元数据出处与取源平台**分开**（`provider` = 出处，`source_provider` = 取源）
  - ⚠️ **不改 `songId` 命名空间**（已知语义债，独立 ADR）
- [ ] **3.4** 跑包测试 + `typecheck` + `pnpm --filter @okashi/desktop build`

### 批 4 — 全量门禁与验收

- [ ] **4.1** 全量：`pnpm --filter @okashi/music-import test` / `pnpm typecheck` / `pnpm check:architecture` / `pnpm check:renderer` / `pnpm --filter @okashi/desktop build`
- [ ] **4.2** **失效陈述扫描**：本任务引入的注释与 ADR 中若有「实测 X」类陈述，逐条核对是否仍成立
- [ ] **4.3** 写 `change-log/0.47.0.md`（次版本：新增 provider 与路由能力）
  - ⚠️ 版本号用**数值排序**确认最新（`ls change-log/ | sort -t. -k1,1n -k2,2n -k3,3n | tail`）
  - 文风 = **用户视角的叙事体**（用户报告 → 根因 → 实际改动 → 验证表格 → 边界/遗留），非功能清单
- [ ] **4.4** 更新记忆：`.workbuddy/memory/YYYY-MM-DD.md`

## 回滚点

| 批 | 回滚方式 |
|---|---|
| 1 | 删 `track-identity.ts` + 测试；`match.ts` 未动 ⇒ 无影响 |
| 2 | 删两个 provider + 测试；既有链路未动 ⇒ 无影响 |
| 3 | 撤销 `import-runner.ts` 的增量；无 schema 变更、无数据迁移 |
| 4 | 撤 change-log |

## 不做的事（明确）

- 不做 Spotify / Apple Music / YouTube Music（ADR-0044 决策 5）
- 不做酷狗（决策 6）
- 不做用户凭据配置（决策 1）
- 不改 `match.ts` 既有语义、不改 `SOURCE_FAILOVER_ORDER`、不改 schema、不新增 IPC
- **不做实机导入验证**（会写库并覆盖既有 `remote_tracks` ⇒ 需用户确认）