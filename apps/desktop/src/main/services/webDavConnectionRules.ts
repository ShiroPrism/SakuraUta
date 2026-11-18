import {
  isWebDavRootRole,
  normalizeWebDavRemotePath,
  type WebDavConnection,
  type WebDavConnectionRoot
} from '@okashi/core';
import type { WebDavRootUpdateInput } from '@shared/types/webdav.js';

import { WebDavValidationError } from './webDavValidationError.js';

/**
 * `/api/settings/library` 的 `webdavConnections` 顶层形状校验。
 * 只接受数组或省略；连接级字段由 `applyWebDavRootUpdates` 继续收窄。
 */
export function parseWebDavRootUpdates(value: unknown): WebDavRootUpdateInput[] | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (!Array.isArray(value)) {
    throw new WebDavValidationError('webdavConnections must be an array of { id, roots }');
  }
  return value as WebDavRootUpdateInput[];
}

/**
 * 根目录归一化：路径走 core 的 traversal / 字符校验；同一路径合并角色并保留启用标记。
 * 根可以为空；每个根至少有一个角色。
 */
export function normalizeWebDavConnectionRoots(
  label: string,
  roots: readonly WebDavConnectionRoot[]
): WebDavConnectionRoot[] {
  const rootsByPath = new Map<string, { enabled: boolean; roles: Set<'video' | 'subtitle'> }>();
  for (const root of roots) {
    if (
      typeof root !== 'object' ||
      root === null ||
      Array.isArray(root) ||
      Object.keys(root).some((key) => key !== 'remotePath' && key !== 'enabled' && key !== 'roles') ||
      typeof root.remotePath !== 'string' ||
      typeof root.enabled !== 'boolean' ||
      !Array.isArray(root.roles) ||
      root.roles.length === 0 ||
      !root.roles.every(isWebDavRootRole)
    ) {
      throw new WebDavValidationError(`WebDAV 连接「${label}」的根目录字段或角色无效`);
    }
    let remotePath: string;
    try {
      remotePath = normalizeWebDavRemotePath(root.remotePath);
    } catch (error) {
      throw new WebDavValidationError(error instanceof Error ? error.message : 'WebDAV 根目录无效');
    }
    const existing = rootsByPath.get(remotePath);
    const record = existing ?? { enabled: Boolean(root.enabled), roles: new Set<'video' | 'subtitle'>() };
    record.enabled = record.enabled || Boolean(root.enabled);
    for (const role of root.roles) {
      record.roles.add(role);
    }
    rootsByPath.set(remotePath, record);
  }
  return [...rootsByPath.entries()].map(([remotePath, record]) => ({
    remotePath,
    enabled: record.enabled,
    roles: [...record.roles]
  }));
}

/**
 * `/api/settings/library` 的根更新规则（纯函数，便于服务与测试共用）：
 * - 只更新已保存连接；未知 id 显式报错，不隐式创建连接；
 * - 未出现在 inputs 中的连接保持不变；
 * - 根可以为空（零根合法），允许零个启用根。
 */
export function applyWebDavRootUpdates(
  connections: readonly WebDavConnection[],
  inputs: readonly WebDavRootUpdateInput[]
): WebDavConnection[] {
  const updates = new Map<string, WebDavConnectionRoot[]>();
  for (const input of inputs) {
    if (typeof input !== 'object' || input === null || typeof input.id !== 'string' || !Array.isArray(input.roots)) {
      throw new WebDavValidationError('WebDAV 根更新字段形状无效');
    }
    if (Object.keys(input).some((key) => key !== 'id' && key !== 'roots')) {
      throw new WebDavValidationError('/api/settings/library 只接受 WebDAV 连接的 id 与 roots');
    }
    const id = input.id.trim();
    if (!id) {
      throw new WebDavValidationError('WebDAV 连接 id 不能为空');
    }
    if (updates.has(id)) {
      throw new WebDavValidationError(`WebDAV 连接 id 重复: ${id}`);
    }
    const connection = connections.find((item) => item.id === id);
    if (!connection) {
      throw new WebDavValidationError('WebDAV 连接不存在，请先保存连接');
    }
    updates.set(id, normalizeWebDavConnectionRoots(connection.label, input.roots));
  }
  return connections.map((connection) => {
    const roots = updates.get(connection.id);
    return roots ? { ...connection, roots } : connection;
  });
}
