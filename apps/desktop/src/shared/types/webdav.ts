import type { WebDavConnectionRoot, WebDavRootRole } from '@okashi/core';

export type WebDavConnectionRootView = WebDavConnectionRoot;

export interface WebDavConnectionView {
  id: string;
  label: string;
  baseUrl: string;
  username: string;
  roots: WebDavConnectionRootView[];
  hasPassword: boolean;
}

export interface WebDavConnectionSaveInput {
  id?: string;
  label?: string;
  baseUrl: string;
  username: string;
  password?: string;
}

export interface WebDavConnectionRef {
  connectionId?: string;
  baseUrl?: string;
  username?: string;
  password?: string;
}

export interface WebDavDirectoryInput extends WebDavConnectionRef {
  path: string;
}

export interface WebDavRootUpdateInput {
  id: string;
  roots: WebDavConnectionRoot[];
}

export interface WebDavDirectoryEntryView {
  path: string;
  name: string;
  isDirectory: boolean;
}

export interface WebDavDirectoryListing {
  path: string;
  entries: WebDavDirectoryEntryView[];
}

export interface WebDavTestResult {
  ok: boolean;
  message: string;
}

export type WebDavConnectionStatus = 'ok' | 'unavailable' | 'unknown';

export interface WebDavConnectionStatusView {
  connectionId: string;
  status: WebDavConnectionStatus;
  message: string;
  roots: Array<{
    remotePath: string;
    roles: WebDavRootRole[];
    ok: boolean;
    message?: string;
  }>;
}
