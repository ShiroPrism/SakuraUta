# 技术设计：非网易云歌单匿名导入

## 边界

```
packages/music-import/src/
├── match.ts                    既有 isTrackMatch（ADR-0043 收紧版）—— 本次**不改其语义**
├── track-identity.ts           【新增】同曲判定的新口径：Vocal 异名 + 艺人集合 + 时长校验
├── providers/
│   ├── meting.ts               @meting/core 的**唯一**引用点（架构门禁）+ 网易云搜索/歌词
│   ├── qq-anon.ts              【新增】QQ 歌单匿名读取（加密链路，自实现签名）
│   └── kuwo-anon.ts            【新增】酷我歌单匿名读取（secret 派生，自实现）
└── import-runner.ts            路由编排（外部元数据 → 网易云搜索 → 取源）
```

## 关键设计决策

### D1：`isTrackMatch` 一个字都不改，改用新函数

`isTrackMatch` 是 ADR-0043 决策 3.3 的**假阳性修复产物**，且有测试钉住。若在原函数上放宽艺人判定，会同时破坏那批反向用例。

因此新增 `matchTrackIdentity()`（`track-identity.ts`），它**调用** `isTrackMatch` 的标题侧能力，但艺人侧改用「集合有交集」，并叠加时长校验。旧调用方（`import-runner.ts:157` 的换源路径）**保持不动**。

> 为何不直接改 `isTrackMatch` 的艺人判定：换源路径（`SOURCE_FAILOVER_ORDER`）已在生产使用，其假阳性面已按 ADR-0043 收紧并有回归测试；路由场景需要更宽的艺人判定是**另一种取舍**，不应污染既有判定。

### D2：Vocal 异名对照表 —— 窄表 + 可扩展

```ts
/** Vocal 署名的中日异名对照（ADR-0044 决策 3）。
 *  只收实测中真实出现的对照，**不做宽泛模糊匹配** —— 那会重新引入
 *  ADR-0043 决策 3.3 记录��假阳性（副歌串/cover/翻唱）。 */
const VOCAL_ALIAS: Readonly<Record<string, string>> = {
  初音未来: '初音ミク',
  镜音铃: '鏡音リン'
};
```

- 对照表作用于**外部平台侧**（QQ 用中文名，网易云用日文名），故在比对前把源侧艺人规范化到目标侧形态。
- ⚠️ **不做自动模糊**（如罗马音→假名转换）：无法枚举，且必然引入假阳性。
- 新增条目须附实测依据（哪两个平台、哪首歌）。

### D3：时长校验是**准入闸门**，不是加分项

```
候选命中 = 标题严格(前缀/相等) AND 艺人集合有交集 AND 时长差异 < 5%
```

时长校验放在**最后**且作为**否决项**：任一候选超阈值即该候选判负。理由见ADR-0044 决策 3 —— 它是防假阳性的最强闸门，且两源均有时长、零成本。

⚠️ **单位陷阱**：网易云搜索结果的 `dt` 是**毫秒**（实测 `dt=156972` = 157 秒）。QQ 歌单的 `interval` 是**秒**。比对前必须统一为秒。

### D4：provider 的加密逻辑自行实现，并注释算法出处

三份实现，各带出处注释：

| provider | 算法 | 出处 |
| --- | --- | --- |
| QQ | `ag-1` AES-GCM 加密 + `zzc` SHA-1 签名 | 明文密钥与算法结构见 ADR-0044 发现 2（来源：`tlyanyu/multiPlatformMusicApi`，MIT） |
| 酷我 | `secret` 由 cookie 中 `Hm_Iuvt_…` 派生（含 `Math.random()`） | 逆向文章给出完整 JS，见 ADR-0044 发现 3 |
| 网易云 | 复用 `providers/meting.ts` | 既有 |

⚠️ **不移植 `qq-music-api-Reverse`**（无 LICENSE + 抓包快照）。⚠️ **不引入 execjs / VM 沙箱** —— `packages/music-import` 的硬约束是「可在 Node 下直接导入与测试」，VM 加载第三方字节码会把快照钉进核心包。

### D5：失败归类显式，不静默降级

| 情形 | `ImportError.code` | `failure.reason` |
| --- | --- | --- |
| 外部歌单读不到 | `playlist_unavailable` | — |
| 外部平台拒绝 / 网络故障 | `network` | — |
| 网易云无同曲 | `no_source` | `no_match` |
| 命中但 gdstudio 无直链 | `no_source` | `no_url` |

`platform_marked` 在本方案下**不适用**（不经原平台取源）—— 但归类枚举保留，不删。

## 数据流

```
ExternalPlaylistLink
  │ provider.qq / provider.kuwo（匿名，零凭据）
  ▼
RemoteTrack[]  { platform: 'tencent'|'kuwo', id, title, artists[], durationMs, album }
  │ 路由（matchTrackIdentity + isTrackMatch + 时长校验）
  ▼
MetingClient.search(title + artist, 'netease')
  ▼
netease id ──► gdstudio.url(neteaseId) ──► 完整音源直链
  │
  ▼
remote_tracks 落库
  · provider = 'tencent' | 'kuwo'   ← 元数据出处
  · source_provider = 'netease'      ← 取源平台
  · source_channel = 'gdstudio'      ← 取源通道
```

⚠️ **元数据出处与取源来源必须分开记录**（ADR-0044 决策 1）。这是 `songId` 语义问题（`remote:<provider>:<externalId>` 里的 provider 表达**元数据出处**，而非取源平台）—— 已知的语义债，本次**只记录、不改schema**（改 schema 是独立 ADR）。

## 兼容性与风险

| 项 | 影响 |
| --- | --- |
| `isTrackMatch` 语义 | **不变** —— 换源路径行为零变化 |
| 换源顺序 `SOURCE_FAILOVER_ORDER` | **不变** |
| 网易云既有链路 | **不变** —— 新增能力只是「外部元数据来源 + 路由编排」 |
| 门禁 | `@meting/core` 引用点不变（仍唯一）；新增 provider 不碰外部域名（renderer 侧本就不涉及） |

**算法失效风险**：QQ / 酷我的加密会随对方改版失效。处置 = 集中在 provider 层 + 失败显式上报 + **不在失败时静默回退到其他平台**（那会让用户拿到错的曲目）。

## 回滚形状

- 纯新增文件 + 编排层扩展 ⇒ 回滚 = 撤销改动，无数据迁移、无 schema 变更。
- `track-identity.ts` 与 `match.ts` 并存 ⇒ 旧路径不受影响，可单独回滚路由层。