/**
 * 曲库版本与变更事件（ADR-0018）。
 *
 * 曲库版本（library revision）是主进程生命周期内的单调递增计数：任何让「库里可被
 * 查询的歌词数据」发生变化的行为完成时 +1。renderer 侧一切由曲库派生的数据
 * （词频统计、按 songId 缓存的分词行）都以此判定手里那份缓存
 * 是否还属于当前曲库——例如音乐库路径由 D:\Music\jp 改为 F:\music\jp 后，
 * 查询参数（scope/pos/songIds）一字未变，只有版本变了，缓存必须作废。
 *
 * 0.56.1 起版本分两域（本任务「闪屏 / 页签回跳」修复）：
 * - `revision`（catalog）：曲目集合或歌词原文/时间轴/投影变化；
 * - `tokenRevision`：分词 token 变化（`enrich` 或 catalog 变化）。
 *
 * 分域的理由是「失效范围必须与变化范围一致」：只用一条版本时，一次只影响歌曲
 * 时长/metadata 的事件也会把歌词、语法与分词缓存全部清空，播放面板于是闪空。
 */

/** 曲库变更来源：用于日志与排查；缓存失效范围由 `impact` 决定，不看 reason。 */
export type LibraryChangeReason =
  | 'index' // 增量索引完成（含新增/删除/变更歌曲）
  | 'rebuild' // 全量重建完成
  | 'enrich' // 两阶段入库 phase 2 完成（兜底 token 被真实 token 替换）
  | 'backfill-durations' // 时长回填完成
  | 'metadata' // 歌曲元数据后台补全完成
  | 'remote-import' // 在线导入完成（远程目录 + 投影落库，ADR-0042）
  | 'remote-sync' // 在线歌单同步完成（ADR-0042）
  | 'remote-reproject' // rebuild 收尾的重投影完成（ADR-0042）
  | 'remote-delete' // 在线歌单删除完成（孤儿远程曲目与投影已清理，ADR-0042）
  | 'webdav-delete' // WebDAV 连接删除完成（该连接的索引行已清理，ADR-0067）
  | 'word-stats' // 词频派生表由后台 light 任务重建完成（ADR-0071）
  | 'library-roots' // 扫描根保存完成（刷新歌曲列表 / 文件夹树，不作废派生缓存，ADR-0068）
  | 'online-visibility'; // 在线歌单可见性开关变更（隐藏/显示远程曲目，ADR-0080）

export interface LibraryUpdatedPayload {
  /** 曲库内容版本号（catalog）：严格递增，单调不回退；view 事件不推进。 */
  revision: number;
  /** token 版本号：catalog 事件与 enrich 推进；view 事件不推进。 */
  tokenRevision: number;
  reason: LibraryChangeReason;
  /** 本次变化的影响类型；缓存失效范围的唯一依据（分类只在主进程决定）。 */
  impact: LibraryChangeImpact;
}

/**
 * 曲库变化的影响类型。
 *
 * - `catalog`：曲目集合 / 歌词原文 / 时间轴 / 投影变化 → 学习面板缓存全部失效；
 * - `tokens`：仅分词 token 变化 → 只失效分词与词频统计；
 * - `view`：仅歌曲列表展示信息（标签、时长）变化 → 不作废任何学习面板缓存。
 */
export type LibraryChangeImpact = 'catalog' | 'tokens' | 'view';

/** `/api/library-revision` 的响应形状：两域版本同时暴露，便于事件丢失后分别收敛。 */
export interface LibraryRevisionSnapshot {
  revision: number;
  tokenRevision: number;
}
