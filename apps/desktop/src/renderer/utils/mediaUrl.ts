/**
 * 视频资源的进程内 HTTP 地址。
 *
 * 与 `utils/audioUrl.ts` 并列且**各自唯一**：拼接只在本模块出现一次，
 * 全局播放器（`useVideoPlayer`）注入的 `resolveVideoUrl` 必须指向这里，
 * 否则「手工拼的地址与端点规则不一致」这类偏差无法察觉（父设计 §4.6）。
 *
 * 端点由 `main/handlers/mediaHandlers.ts` 的 `handleVideoFileRequest` 提供，
 * 按 Range 送字节流（ADR-0028：直放原文件，不转码、不新增自定义协议）。
 */
import { API_BASE } from './apiBase.js';

export const getSongVideoUrl = (songId: string): string =>
  `${API_BASE}/api/video-file?songId=${encodeURIComponent(songId)}`;
