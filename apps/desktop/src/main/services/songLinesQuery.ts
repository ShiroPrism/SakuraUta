/**
 * `/api/song-lines` 的稳定读取序：同一时间戳内按入库 id 保持原文件顺序。
 * 同时间戳第 1 条是正文、其余是译文的展示口径依赖它（ADR-0029/0033）。
 */
export const SONG_LINES_SQL = `
  SELECT id, timestamp AS time, original_text AS raw_text, end_sec AS end_time
  FROM song_lyrics
  WHERE song_id = ?
  ORDER BY timestamp ASC, id ASC
`;
