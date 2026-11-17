import type { WebDavRootRole } from '@okashi/core';

export interface WebDavSourceRootView {
  remotePath: string;
  enabled: boolean;
  roles: WebDavRootRole[];
}

export interface WebDavSourceView {
  id: string;
  label: string;
  baseUrl: string;
  username: string;
  roots: WebDavSourceRootView[];
  hasPassword: boolean;
}

export interface WebDavSourceInput {
  id?: string;
  label: string;
  baseUrl: string;
  username: string;
  password?: string;
  roots: WebDavSourceRootView[];
}

export interface WebDavConnectionInput {
  sourceId?: string;
  baseUrl: string;
  username: string;
  password?: string;
}

export interface WebDavDirectoryInput extends WebDavConnectionInput {
  path: string;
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

export type WebDavSourceStatus = 'ok' | 'unavailable' | 'unknown';

export interface WebDavSourceStatusView {
  sourceId: string;
  status: WebDavSourceStatus;
  message: string;
  roots: Array<{
    remotePath: string;
    roles: WebDavRootRole[];
    ok: boolean;
    message?: string;
  }>;
}
