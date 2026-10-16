/**
 * 会话持久化的**纯函数**部分（无 Electron 依赖，可环境无关单测）。
 *
 * 落盘格式与脱敏纪律住在这里；`neteaseSessionService` 只做编排与 I/O。
 */

import type { NeteaseAccountProfile } from '@shared/types/neteaseAuth.js';

/** 落盘载荷（整体经 safeStorage 加密；**绝不落明文**）。 */
export interface NeteaseSessionPayload {
  v: 1;
  /** 登录 cookie（`name=value; …`）；唯一敏感字段。 */
  cookie: string;
  profile: NeteaseAccountProfile;
  savedAt: number;
}

/** 将 cookie 值整体打码（保结构、去内容）——日志/错误消息用。 */
export function redactCookie(cookie: string): string {
  return cookie
    .split(';')
    .map((part) => {
      const eq = part.indexOf('=');
      if (eq <= 0) return part.trim();
      return `${part.slice(0, eq).trim()}=***`;
    })
    .filter(Boolean)
    .join('; ');
}

/** 解析 + 形状校验落盘载荷；非法/旧版本返回 null（调用方按未登录处理）。 */
export function parseSessionPayload(text: string): NeteaseSessionPayload | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null;
  }
  const record = parsed as Record<string, unknown>;
  if (record.v !== 1 || typeof record.cookie !== 'string' || record.cookie.trim().length === 0) {
    return null;
  }
  const profile = record.profile;
  if (!profile || typeof profile !== 'object' || Array.isArray(profile)) {
    return null;
  }
  const profileRecord = profile as Record<string, unknown>;
  if (typeof profileRecord.uid !== 'string' || typeof profileRecord.nickname !== 'string') {
    return null;
  }
  return {
    v: 1,
    cookie: record.cookie,
    profile: {
      uid: profileRecord.uid,
      nickname: profileRecord.nickname,
      avatarUrl: typeof profileRecord.avatarUrl === 'string' ? profileRecord.avatarUrl : '',
      ...(typeof profileRecord.vipType === 'number' ? { vipType: profileRecord.vipType } : {})
    },
    savedAt: typeof record.savedAt === 'number' ? record.savedAt : 0
  };
}

/** 序列化落盘载荷。 */
export function serializeSessionPayload(payload: NeteaseSessionPayload): string {
  return JSON.stringify(payload);
}
