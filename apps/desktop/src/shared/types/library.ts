/**
 * 曲库版本与变更事件（ADR-0018）。
 *
 * 曲库版本（library revision）是主进程生命周期内的单调递增计数：任何让「库里可被
 * 查询的歌词数据」发生变化的行为完成时 +1。renderer 侧一切由曲库派生的数据
 * （词频统计、五十音单词全集、按 songId 缓存的分词行）都以此判定手里那份缓存
 * 是否还属于当前曲库——例如音乐库路径由 D:\Music\jp 改为 F:\music\jp 后，
 * 查询参数（scope/pos/songIds）一字未变，只有版本变了，缓存必须作废。
 */

/** 曲库变更来源：用于日志与排查，不参与缓存判定（判定只看 revision 是否前进）。 */
export type LibraryChangeReason =
  | 'index' // 增量索引完成（含新增/删除/变更歌曲）
  | 'rebuild' // 全量重建完成
  | 'enrich' // 两阶段入库 phase 2 完成（兜底 token 被真实 token 替换）
  | 'backfill-durations' // 时长回填完成
  | 'metadata' // 歌曲元数据后台补全完成
  | 'remote-import' // 在线导入完成（远程目录 + 投影落库，ADR-0042）
  | 'remote-sync' // 在线歌单同步完成（ADR-0042）
  | 'remote-reproject' // rebuild 收尾的重投影完成（ADR-0042）
  | 'remote-download' // 下载为本地完成（投影退役 + 本地条目待索引，ADR-0042）
  | 'remote-delete'; // 在线歌单删除完成（孤儿远程曲目与投影已清理，ADR-0042）

export interface LibraryUpdatedPayload {
  /** 曲库版本号：严格递增，单调不回退。 */
  revision: number;
  reason: LibraryChangeReason;
}
