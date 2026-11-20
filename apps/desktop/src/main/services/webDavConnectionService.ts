import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

import { safeStorage } from 'electron';
import {
  defaultWebDavConnectionLabel,
  findWebDavConnectionByEndpoint,
  hasEnabledWebDavRoots,
  isWebDavConnection,
  normalizeWebDavBaseUrl,
  normalizeWebDavConnectionId,
  normalizeWebDavRemotePath,
  type WebDavConnection
} from '@okashi/core';
import {
  WebDavClient,
  WebDavError,
  deleteWebDavConnection,
  type WebDavEntry,
  type WebDavScanConnection
} from '@okashi/indexer';
import type {
  WebDavConnectionRef,
  WebDavConnectionSaveInput,
  WebDavConnectionStatusView,
  WebDavConnectionView,
  WebDavDirectoryInput,
  WebDavDirectoryListing,
  WebDavRootUpdateInput,
  WebDavTestResult
} from '@shared/types/webdav.js';

import { applyWebDavRootUpdates, normalizeWebDavConnectionRoots } from './webDavConnectionRules.js';
import { rebuildWordStatsInBackground } from './wordStatsRebuildService.js';
import { parseWebDavCredentials, serializeWebDavCredentials } from './webDavCredentialsCodec.js';
import { WebDavConflictError, WebDavValidationError } from './webDavValidationError.js';
import { emitLibraryUpdated } from './libraryEvents.js';
import { findWorkspaceRoot, loadSettingsJson, patchSettingsJson } from './workspaceConfig.js';

const CREDENTIALS_FILE = 'webdav-credentials.bin';

let boundDbPath = '';
let loadedCredentialsForPath = '';
let passwords = new Map<string, string>();
let connectionsCache: WebDavConnection[] | null = null;
const connectionClientCache = new Map<string, WebDavClient>();

function encryptionAvailable(): boolean {
  try {
    return safeStorage.isEncryptionAvailable();
  } catch {
    return false;
  }
}

function credentialsPath(): string | null {
  return boundDbPath ? path.join(path.dirname(boundDbPath), CREDENTIALS_FILE) : null;
}

function ensureCredentialsLoaded(): void {
  const file = credentialsPath();
  if (!file || loadedCredentialsForPath === file) {
    return;
  }
  loadedCredentialsForPath = file;
  passwords = new Map();
  if (!fs.existsSync(file)) {
    return;
  }
  if (!encryptionAvailable()) {
    console.warn('[webdav] 系统加密不可用，忽略已保存的 WebDAV 凭据');
    return;
  }
  try {
    const payload = parseWebDavCredentials(safeStorage.decryptString(fs.readFileSync(file)));
    if (!payload) {
      console.warn('[webdav] 凭据文件无效，按无密码处理');
      return;
    }
    passwords = new Map(Object.entries(payload.passwords));
  } catch (error) {
    console.warn(`[webdav] 凭据读取失败：${error instanceof Error ? error.message : String(error)}`);
  }
}

export function bindDbPath(dbPath: string): void {
  if (!dbPath || dbPath === boundDbPath) {
    return;
  }
  boundDbPath = dbPath;
  connectionsCache = null;
  connectionClientCache.clear();
  ensureCredentialsLoaded();
}

function normalizeStoredConnection(value: unknown): WebDavConnection | null {
  if (!isWebDavConnection(value)) {
    return null;
  }
  try {
    const id = normalizeWebDavConnectionId(value.id);
    const baseUrl = normalizeWebDavBaseUrl(value.baseUrl);
    const label = value.label.trim();
    if (!label) {
      return null;
    }
    return {
      id,
      label,
      baseUrl,
      username: value.username.trim(),
      roots: normalizeWebDavConnectionRoots(label, value.roots)
    };
  } catch {
    return null;
  }
}

async function readStoredConnections(): Promise<WebDavConnection[]> {
  if (connectionsCache) {
    return connectionsCache;
  }
  ensureCredentialsLoaded();
  const root = await findWorkspaceRoot(process.cwd());
  const settings = await loadSettingsJson(root);
  const raw = Array.isArray(settings?.webdavConnections) ? settings.webdavConnections : [];
  connectionsCache = raw.flatMap((connection) => {
    const normalized = normalizeStoredConnection(connection);
    if (!normalized) {
      console.warn('[webdav] 忽略 settings.json 中无效的 WebDAV 连接');
    }
    return normalized ? [normalized] : [];
  });
  return connectionsCache;
}

function passwordFor(connectionId: string): string {
  ensureCredentialsLoaded();
  return passwords.get(connectionId) ?? '';
}

function toView(connection: WebDavConnection): WebDavConnectionView {
  return {
    ...connection,
    roots: connection.roots.map((root) => ({ ...root, roles: [...root.roles] })),
    hasPassword: passwordFor(connection.id).length > 0
  };
}

function credentialsFileSnapshot(): { exists: boolean; data: Buffer | null } {
  const file = credentialsPath();
  if (!file || !fs.existsSync(file)) {
    return { exists: false, data: null };
  }
  return { exists: true, data: fs.readFileSync(file) };
}

function restoreCredentialsFile(snapshot: { exists: boolean; data: Buffer | null }): void {
  const file = credentialsPath();
  if (!file) {
    return;
  }
  if (!snapshot.exists) {
    fs.rmSync(file, { force: true });
    return;
  }
  if (snapshot.data) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, snapshot.data);
  }
}

function writeCredentialsFile(nextPasswords: Map<string, string>): void {
  const file = credentialsPath();
  if (!file) {
    if (nextPasswords.size > 0) {
      throw new Error('WebDAV 凭据存储尚未绑定数据目录');
    }
    return;
  }
  if (nextPasswords.size > 0 && !encryptionAvailable()) {
    throw new Error('系统安全存储不可用，无法保存 WebDAV 密码');
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (nextPasswords.size === 0) {
    fs.rmSync(file, { force: true });
    return;
  }
  fs.writeFileSync(file, safeStorage.encryptString(serializeWebDavCredentials(Object.fromEntries(nextPasswords))));
}

async function persistConnections(
  connections: WebDavConnection[],
  nextPasswords: Map<string, string>,
  options: { writeCredentials: boolean }
): Promise<void> {
  const snapshot = options.writeCredentials ? credentialsFileSnapshot() : null;
  const root = await findWorkspaceRoot(process.cwd());
  try {
    if (options.writeCredentials) {
      writeCredentialsFile(nextPasswords);
    }
    await patchSettingsJson(root, { webdavConnections: connections });
  } catch (error) {
    if (snapshot) {
      restoreCredentialsFile(snapshot);
    }
    throw error;
  }
  if (options.writeCredentials) {
    passwords = nextPasswords;
  }
  connectionsCache = connections;
  connectionClientCache.clear();
}

export async function listConnections(): Promise<WebDavConnectionView[]> {
  return (await readStoredConnections()).map(toView);
}

function assertSaveInputShape(input: WebDavConnectionSaveInput): void {
  if (
    typeof input !== 'object' ||
    input === null ||
    (input.id !== undefined && typeof input.id !== 'string') ||
    (input.label !== undefined && typeof input.label !== 'string') ||
    typeof input.baseUrl !== 'string' ||
    typeof input.username !== 'string' ||
    (input.password !== undefined && typeof input.password !== 'string')
  ) {
    throw new WebDavValidationError('WebDAV 连接字段形状无效');
  }
}

export async function saveConnection(input: WebDavConnectionSaveInput): Promise<WebDavConnectionView> {
  assertSaveInputShape(input);
  ensureCredentialsLoaded();
  const existingConnections = await readStoredConnections();
  const requestedId = input.id?.trim() ?? '';
  let id: string;
  try {
    id = normalizeWebDavConnectionId(requestedId || randomUUID());
  } catch (error) {
    throw new WebDavValidationError(error instanceof Error ? error.message : 'WebDAV 连接 id 无效');
  }
  const existing = existingConnections.find((connection) => connection.id === id);
  if (requestedId && !existing) {
    throw new WebDavValidationError('WebDAV 连接不存在，请先保存连接');
  }
  let baseUrl: string;
  try {
    baseUrl = normalizeWebDavBaseUrl(input.baseUrl);
  } catch (error) {
    throw new WebDavValidationError(error instanceof Error ? error.message : 'WebDAV URL 无效');
  }
  const username = input.username.trim();
  const label = input.label?.trim() || defaultWebDavConnectionLabel(baseUrl);
  if (!label || label.length > 120) {
    throw new WebDavValidationError('WebDAV 连接名称不能为空且不得超过 120 个字符');
  }
  const duplicate = findWebDavConnectionByEndpoint(existingConnections, baseUrl, username);
  if (duplicate && duplicate.id !== id) {
    throw new WebDavConflictError(`已有连接「${duplicate.label}」使用相同地址与用户名，请直接使用该连接`);
  }

  const connection: WebDavConnection = {
    id,
    label,
    baseUrl,
    username,
    roots: existing?.roots ?? []
  };
  const nextConnections = existing
    ? existingConnections.map((item) => (item.id === id ? connection : item))
    : [...existingConnections, connection];
  const nextPasswords = new Map(passwords);
  if (input.password !== undefined) {
    if (input.password.length === 0) {
      nextPasswords.delete(id);
    } else {
      nextPasswords.set(id, input.password);
    }
  }
  // 只改名称 / 地址时没有密码变更，不应因为 safeStorage 暂时不可用而阻止保存。
  await persistConnections(nextConnections, nextPasswords, {
    writeCredentials: input.password !== undefined
  });
  return toView(connection);
}

export async function removeConnection(connectionId: string): Promise<void> {
  const connections = await readStoredConnections();
  const connection = connections.find((item) => item.id === connectionId);
  if (!connection) {
    return;
  }
  if (boundDbPath && fs.existsSync(boundDbPath)) {
    const removed = await deleteWebDavConnection(boundDbPath, connectionId);
    // ADR-0018：任何让歌曲列表可见数据变化的完成点都必须推进曲库版本。
    // 删除是立即生效的独立写路径，不经过 index/rebuild 的收尾广播。
    if (removed.songs > 0 || removed.lyrics > 0 || removed.tokens > 0 || removed.subtitles > 0) {
      emitLibraryUpdated('webdav-delete');
    }
    if (removed.tokens > 0) {
      void rebuildWordStatsInBackground(boundDbPath);
    }
  }
  await removeConnectionCache(connectionId);
  const nextConnections = connections.filter((item) => item.id !== connectionId);
  const nextPasswords = new Map(passwords);
  nextPasswords.delete(connectionId);
  await persistConnections(nextConnections, nextPasswords, { writeCredentials: true });
}

export async function prepareRootUpdates(inputs: WebDavRootUpdateInput[] | undefined): Promise<WebDavConnection[]> {
  const connections = await readStoredConnections();
  if (!inputs) {
    return connections;
  }
  return applyWebDavRootUpdates(connections, inputs);
}

export async function commitRootUpdates(connections: WebDavConnection[]): Promise<void> {
  const root = await findWorkspaceRoot(process.cwd());
  await patchSettingsJson(root, { webdavConnections: connections });
  connectionsCache = connections;
  connectionClientCache.clear();
}

export async function getConnectionsForIndex(): Promise<WebDavScanConnection[]> {
  return (await readStoredConnections())
    .filter((connection) => hasEnabledWebDavRoots([connection]))
    .map((connection) => ({
      ...connection,
      password: passwordFor(connection.id)
    }));
}

async function resolveConnectionRef(input: WebDavConnectionRef): Promise<{
  baseUrl: string;
  username: string;
  password: string;
}> {
  if (input.connectionId) {
    const connection = (await readStoredConnections()).find((item) => item.id === input.connectionId);
    if (!connection) {
      throw new Error('WebDAV 连接不存在');
    }
    return {
      baseUrl: input.baseUrl !== undefined ? normalizeWebDavBaseUrl(input.baseUrl) : connection.baseUrl,
      username: input.username !== undefined ? input.username.trim() : connection.username,
      password: input.password !== undefined ? input.password : passwordFor(connection.id)
    };
  }
  if (typeof input.baseUrl !== 'string' || !input.baseUrl.trim()) {
    throw new WebDavValidationError('WebDAV URL 不能为空');
  }
  return {
    baseUrl: normalizeWebDavBaseUrl(input.baseUrl),
    username: (input.username ?? '').trim(),
    password: input.password ?? ''
  };
}

function webDavErrorMessage(error: unknown): string {
  if (error instanceof WebDavError) {
    if (error.code === 'auth') return '认证失败，请检查用户名和密码';
    if (error.code === 'not_found') return '路径不存在';
    if (error.code === 'timeout') return '连接超时';
    if (error.code === 'range_ignored') return '服务器忽略 Range，无法安全拖动进度';
    if (error.code === 'range_not_satisfiable') return '服务器拒绝该 Range';
    if (error.code === 'cancelled') return '操作已取消';
    if (error.code === 'redirect_origin') return '服务器重定向到不允许的地址';
  }
  return error instanceof Error ? error.message : 'WebDAV 请求失败';
}

export async function testConnection(input: WebDavConnectionRef): Promise<WebDavTestResult> {
  try {
    const connection = await resolveConnectionRef(input);
    const client = new WebDavClient(connection);
    await client.stat('/');
    return { ok: true, message: '连接成功' };
  } catch (error) {
    return { ok: false, message: webDavErrorMessage(error) };
  }
}

function toDirectoryListing(path: string, entries: WebDavEntry[]): WebDavDirectoryListing {
  return {
    path,
    entries: entries
      .filter((entry) => entry.isDirectory)
      .map((entry) => ({ path: entry.path, name: entry.name, isDirectory: true }))
  };
}

export async function listDirectory(input: WebDavDirectoryInput): Promise<WebDavDirectoryListing> {
  const connection = await resolveConnectionRef(input);
  const client = new WebDavClient(connection);
  const remotePath = normalizeWebDavRemotePath(input.path);
  return toDirectoryListing(remotePath, await client.list(remotePath));
}

export async function preflightConnection(connectionId: string): Promise<WebDavConnectionStatusView> {
  const connection = (await readStoredConnections()).find((item) => item.id === connectionId);
  if (!connection) {
    return { connectionId, status: 'unavailable', message: 'WebDAV 连接不存在', roots: [] };
  }
  const client = new WebDavClient({
    baseUrl: connection.baseUrl,
    username: connection.username,
    password: passwordFor(connection.id)
  });
  try {
    await client.stat('/');
  } catch (error) {
    return {
      connectionId,
      status: 'unavailable',
      message: webDavErrorMessage(error),
      roots: []
    };
  }

  const roots: WebDavConnectionStatusView['roots'] = [];
  for (const root of connection.roots.filter((item) => item.enabled)) {
    try {
      await client.stat(root.remotePath);
      roots.push({ remotePath: root.remotePath, roles: [...root.roles], ok: true });
    } catch (error) {
      roots.push({
        remotePath: root.remotePath,
        roles: [...root.roles],
        ok: false,
        message: webDavErrorMessage(error)
      });
    }
  }
  const failed = roots.filter((root) => !root.ok);
  return {
    connectionId,
    status: 'ok',
    message:
      roots.length === 0
        ? '连接正常（尚未选择目录）'
        : failed.length === 0
          ? '连接正常'
          : `连接正常；${failed.length} 个目录不可用`,
    roots
  };
}

export async function getClientForConnection(connectionId: string): Promise<WebDavClient> {
  const cached = connectionClientCache.get(connectionId);
  if (cached) {
    return cached;
  }
  const connection = (await readStoredConnections()).find((item) => item.id === connectionId);
  if (!connection) {
    throw new Error('WebDAV 连接不存在');
  }
  const client = new WebDavClient({
    baseUrl: connection.baseUrl,
    username: connection.username,
    password: passwordFor(connection.id)
  });
  connectionClientCache.set(connectionId, client);
  return client;
}

export async function removeConnectionCache(connectionId: string): Promise<void> {
  if (!boundDbPath) {
    return;
  }
  await fs.promises.rm(path.join(path.dirname(boundDbPath), 'webdav-cache', connectionId), {
    recursive: true,
    force: true
  });
}
