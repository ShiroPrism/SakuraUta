import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

import { safeStorage } from 'electron';
import {
  isWebDavSource,
  isWebDavRootRole,
  normalizeWebDavBaseUrl,
  normalizeWebDavRemotePath,
  normalizeWebDavSourceId,
  type WebDavSource
} from '@okashi/core';
import { WebDavClient, WebDavError, type WebDavEntry } from '@okashi/indexer';
import type {
  WebDavConnectionInput,
  WebDavDirectoryInput,
  WebDavDirectoryListing,
  WebDavSourceInput,
  WebDavSourceStatusView,
  WebDavSourceView,
  WebDavTestResult
} from '@shared/types/webdav.js';

import { parseWebDavCredentials, serializeWebDavCredentials } from './webDavCredentialsCodec.js';
import { WebDavValidationError } from './webDavValidationError.js';
import { findWorkspaceRoot, loadSettingsJson } from './workspaceConfig.js';

const CREDENTIALS_FILE = 'webdav-credentials.bin';

let boundDbPath = '';
let loadedCredentialsForPath = '';
let passwords = new Map<string, string>();
let sourcesCache: WebDavSource[] | null = null;
const sourceClientCache = new Map<string, WebDavClient>();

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
  sourcesCache = null;
  sourceClientCache.clear();
  ensureCredentialsLoaded();
}

function normalizeStoredSource(value: unknown): WebDavSource | null {
  if (!isWebDavSource(value)) {
    return null;
  }
  try {
    const id = normalizeWebDavSourceId(value.id);
    const baseUrl = normalizeWebDavBaseUrl(value.baseUrl);
    const label = value.label.trim();
    if (!label) {
      return null;
    }
    const rootsByPath = new Map<string, { enabled: boolean; roles: Set<'video' | 'subtitle'> }>();
    for (const root of value.roots) {
      try {
        const remotePath = normalizeWebDavRemotePath(root.remotePath);
        const existing = rootsByPath.get(remotePath);
        const record = existing ?? { enabled: Boolean(root.enabled), roles: new Set<'video' | 'subtitle'>() };
        for (const role of root.roles) {
          if (role === 'video' || role === 'subtitle') {
            record.roles.add(role);
          }
        }
        if (record.roles.size > 0) {
          rootsByPath.set(remotePath, record);
        }
      } catch {
        // ignore invalid root
      }
    }
    const roots = [...rootsByPath.entries()].map(([remotePath, record]) => ({
      remotePath,
      enabled: record.enabled,
      roles: [...record.roles]
    }));
    if (roots.length === 0) {
      return null;
    }
    return {
      id,
      label,
      baseUrl,
      username: value.username.trim(),
      roots
    };
  } catch {
    return null;
  }
}

async function readStoredSources(): Promise<WebDavSource[]> {
  if (sourcesCache) {
    return sourcesCache;
  }
  ensureCredentialsLoaded();
  const root = await findWorkspaceRoot(process.cwd());
  const settings = await loadSettingsJson(root);
  const raw = Array.isArray(settings?.webdavSources) ? settings.webdavSources : [];
  sourcesCache = raw.flatMap((source) => {
    const normalized = normalizeStoredSource(source);
    if (!normalized) {
      console.warn('[webdav] 忽略 settings.json 中无效的 WebDAV 来源');
    }
    return normalized ? [normalized] : [];
  });
  return sourcesCache;
}

function passwordFor(sourceId: string): string {
  ensureCredentialsLoaded();
  return passwords.get(sourceId) ?? '';
}

function toView(source: WebDavSource): WebDavSourceView {
  return {
    ...source,
    hasPassword: passwordFor(source.id).length > 0
  };
}

export async function listSources(): Promise<WebDavSourceView[]> {
  return (await readStoredSources()).map(toView);
}

export interface PreparedWebDavSources {
  sources: WebDavSource[];
  passwords: Record<string, string>;
  removedSourceIds: string[];
}

export async function prepareSourcesForSave(
  inputs: WebDavSourceInput[] | undefined,
  removedSourceIds: string[]
): Promise<PreparedWebDavSources> {
  ensureCredentialsLoaded();
  const existing = new Map((await readStoredSources()).map((source) => [source.id, source]));
  const nextPasswords = new Map(passwords);
  if (!inputs) {
    let removed: string[];
    try {
      removed = [...new Set(removedSourceIds.map((id) => normalizeWebDavSourceId(id)))];
    } catch (error) {
      throw new WebDavValidationError(error instanceof Error ? error.message : 'WebDAV 来源 id 无效');
    }
    for (const id of removed) {
      existing.delete(id);
      nextPasswords.delete(id);
    }
    return {
      sources: [...existing.values()],
      passwords: Object.fromEntries(nextPasswords),
      removedSourceIds: removed
    };
  }
  const seenIds = new Set<string>();
  const sources: WebDavSource[] = [];
  for (const input of inputs) {
    if (
      typeof input !== 'object' ||
      input === null ||
      (input.id !== undefined && typeof input.id !== 'string') ||
      typeof input.label !== 'string' ||
      typeof input.baseUrl !== 'string' ||
      typeof input.username !== 'string' ||
      (input.password !== undefined && typeof input.password !== 'string')
    ) {
      throw new WebDavValidationError('WebDAV 来源字段形状无效');
    }
    let id: string;
    try {
      id = normalizeWebDavSourceId(input.id?.trim() || randomUUID());
    } catch (error) {
      throw new WebDavValidationError(error instanceof Error ? error.message : 'WebDAV 来源 id 无效');
    }
    if (seenIds.has(id)) {
      throw new WebDavValidationError(`WebDAV 来源 id 重复: ${id}`);
    }
    seenIds.add(id);
    const label = input.label.trim();
    if (!label || label.length > 120) {
      throw new WebDavValidationError('WebDAV 名称不能为空且不得超过 120 个字符');
    }
    let baseUrl: string;
    try {
      baseUrl = normalizeWebDavBaseUrl(input.baseUrl);
    } catch (error) {
      throw new WebDavValidationError(error instanceof Error ? error.message : 'WebDAV URL 无效');
    }
    if (!Array.isArray(input.roots)) {
      throw new WebDavValidationError(`WebDAV 来源「${label}」缺少根目录`);
    }
    const rootsByPath = new Map<string, { enabled: boolean; roles: Set<'video' | 'subtitle'> }>();
    for (const root of input.roots) {
      if (!Array.isArray(root.roles) || root.roles.length === 0 || !root.roles.every(isWebDavRootRole)) {
        throw new WebDavValidationError(`WebDAV 来源「${label}」的根目录缺少有效角色`);
      }
      let remotePath: string;
      try {
        remotePath = normalizeWebDavRemotePath(root.remotePath);
      } catch (error) {
        throw new WebDavValidationError(error instanceof Error ? error.message : 'WebDAV 根目录无效');
      }
      const existing = rootsByPath.get(remotePath);
      const record = existing ?? { enabled: Boolean(root.enabled), roles: new Set<'video' | 'subtitle'>() };
      for (const role of root.roles) {
        record.roles.add(role);
      }
      rootsByPath.set(remotePath, record);
    }
    const roots = [...rootsByPath.entries()].map(([remotePath, record]) => ({
      remotePath,
      enabled: record.enabled,
      roles: [...record.roles]
    }));
    if (!roots.some((root) => root.enabled)) {
      throw new WebDavValidationError(`WebDAV 来源「${label}」至少需要一个启用的根目录`);
    }
    const password = input.password !== undefined ? input.password : (nextPasswords.get(id) ?? '');
    if (input.password !== undefined) {
      if (password.length === 0) {
        nextPasswords.delete(id);
      } else {
        nextPasswords.set(id, password);
      }
    }
    sources.push({ id, label, baseUrl, username: input.username.trim(), roots });
  }
  let removed: string[];
  try {
    removed = [...new Set(removedSourceIds.map((id) => normalizeWebDavSourceId(id)))].filter((id) => !seenIds.has(id));
  } catch (error) {
    throw new WebDavValidationError(error instanceof Error ? error.message : 'WebDAV 来源 id 无效');
  }
  for (const id of removed) {
    nextPasswords.delete(id);
  }
  return {
    sources,
    passwords: Object.fromEntries(nextPasswords),
    removedSourceIds: removed
  };
}

export async function commitPreparedSources(prepared: PreparedWebDavSources): Promise<void> {
  const file = credentialsPath();
  if (!file) {
    if (Object.keys(prepared.passwords).length > 0) {
      throw new Error('WebDAV 凭据存储尚未绑定数据目录');
    }
    return;
  }
  if (Object.keys(prepared.passwords).length > 0 && !encryptionAvailable()) {
    throw new Error('系统安全存储不可用，无法保存 WebDAV 密码');
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (Object.keys(prepared.passwords).length === 0) {
    fs.rmSync(file, { force: true });
  } else {
    fs.writeFileSync(file, safeStorage.encryptString(serializeWebDavCredentials(prepared.passwords)));
  }
  passwords = new Map(Object.entries(prepared.passwords));
  sourcesCache = prepared.sources;
  sourceClientCache.clear();
}

export async function getSourcesForIndex(): Promise<Array<WebDavSource & { password: string }>> {
  return (await readStoredSources()).map((source) => ({
    ...source,
    password: passwordFor(source.id)
  }));
}

async function resolveConnection(input: WebDavConnectionInput): Promise<{
  baseUrl: string;
  username: string;
  password: string;
}> {
  if (input.sourceId) {
    const source = (await readStoredSources()).find((item) => item.id === input.sourceId);
    if (!source) {
      throw new Error('WebDAV 来源不存在');
    }
    return {
      baseUrl: input.baseUrl.trim() ? normalizeWebDavBaseUrl(input.baseUrl) : source.baseUrl,
      username: input.username.trim() || source.username,
      password: input.password !== undefined ? input.password : passwordFor(source.id)
    };
  }
  return {
    baseUrl: normalizeWebDavBaseUrl(input.baseUrl),
    username: input.username.trim(),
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

export async function testConnection(input: WebDavConnectionInput): Promise<WebDavTestResult> {
  try {
    const connection = await resolveConnection(input);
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
  const connection = await resolveConnection(input);
  const client = new WebDavClient(connection);
  const remotePath = normalizeWebDavRemotePath(input.path);
  return toDirectoryListing(remotePath, await client.list(remotePath));
}

export async function preflightSource(sourceId: string): Promise<WebDavSourceStatusView> {
  const source = (await readStoredSources()).find((item) => item.id === sourceId);
  if (!source) {
    return { sourceId, status: 'unavailable', message: 'WebDAV 来源不存在', roots: [] };
  }
  const client = new WebDavClient({
    baseUrl: source.baseUrl,
    username: source.username,
    password: passwordFor(source.id)
  });
  const roots: WebDavSourceStatusView['roots'] = [];
  for (const root of source.roots.filter((item) => item.enabled)) {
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
    sourceId,
    status: failed.length === 0 ? 'ok' : 'unavailable',
    message:
      failed.length === 0
        ? '连接正常'
        : failed
            .map((root) => root.message)
            .filter(Boolean)
            .join('；'),
    roots
  };
}

export async function getClientForSource(sourceId: string): Promise<WebDavClient> {
  const cached = sourceClientCache.get(sourceId);
  if (cached) {
    return cached;
  }
  const source = (await readStoredSources()).find((item) => item.id === sourceId);
  if (!source) {
    throw new Error('WebDAV 来源不存在');
  }
  const client = new WebDavClient({
    baseUrl: source.baseUrl,
    username: source.username,
    password: passwordFor(source.id)
  });
  sourceClientCache.set(sourceId, client);
  return client;
}

export async function removeSourceCache(sourceId: string): Promise<void> {
  if (!boundDbPath) {
    return;
  }
  await fs.promises.rm(path.join(path.dirname(boundDbPath), 'webdav-cache', sourceId), {
    recursive: true,
    force: true
  });
}
