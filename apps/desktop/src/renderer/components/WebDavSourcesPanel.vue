<template>
  <section class="rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-1)]">
    <header class="px-5 pt-4">
      <div class="flex items-start justify-between gap-3">
        <div class="min-w-0">
          <h3 class="text-[16px] font-semibold text-[var(--ok-text-primary)]">WebDAV 来源</h3>
          <p class="mt-1 text-[13px] leading-relaxed text-[var(--ok-text-muted)]">
            只读；视频根与字幕根分开配置，密码只保存在主进程安全存储中。
          </p>
        </div>
        <Button variant="secondary" size="sm" :disabled="isRebuilding" @click="openCreateDialog">
          <Plus class="size-3.5" aria-hidden="true" />
          添加 WebDAV
        </Button>
      </div>
    </header>

    <div class="px-5 pt-4 pb-5">
      <ul
        v-if="sources.length > 0"
        class="divide-y divide-[var(--ok-divider)] overflow-hidden rounded-lg border border-[var(--ok-border)] bg-[var(--ok-surface-2)]"
      >
        <li v-for="source in sources" :key="source.id" class="px-3 py-3">
          <div class="flex items-start gap-3">
            <Cloud class="mt-0.5 size-4 shrink-0 text-[var(--ok-text-muted)]" aria-hidden="true" />
            <div class="min-w-0 flex-1">
              <div class="flex flex-wrap items-center gap-2">
                <span class="truncate text-[14px] font-medium text-[var(--ok-text-primary)]">{{ source.label }}</span>
                <span class="rounded-full border px-2 py-0.5 text-[11px]" :class="statusClass(source.id)">
                  {{ statusLabel(source.id) }}
                </span>
              </div>
              <p class="mt-0.5 truncate text-xs text-[var(--ok-text-muted)]" :title="source.baseUrl">
                {{ source.baseUrl }}
              </p>
              <p class="mt-0.5 text-xs text-[var(--ok-text-muted)]">
                {{ source.username || '匿名' }} · {{ enabledVideoRoots(source).length }} 个视频根 ·
                {{ enabledSubtitleRoots(source).length }} 个字幕根
                {{ source.hasPassword ? '' : ' · 无密码' }}
              </p>
              <p
                v-if="statusById[source.id]?.message"
                class="mt-1 text-xs"
                :class="
                  ['ok', 'draft'].includes(statusById[source.id]?.status ?? '')
                    ? 'text-[var(--ok-text-muted)]'
                    : 'text-[var(--ok-danger)]'
                "
              >
                {{ statusById[source.id]?.message }}
              </p>
            </div>
            <div class="flex shrink-0 items-center gap-1">
              <Button
                variant="ghost"
                size="icon-sm"
                :disabled="
                  isRebuilding ||
                  statusById[source.id]?.status === 'checking' ||
                  statusById[source.id]?.status === 'draft'
                "
                :aria-label="`检测 ${source.label} 连接`"
                @click="checkSource(source.id)"
              >
                <LoaderCircle v-if="statusById[source.id]?.status === 'checking'" class="size-4 animate-spin" />
                <ShieldCheck v-else class="size-4" />
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                :disabled="isRebuilding"
                :aria-label="`管理 ${source.label} 的目录`"
                @click="openEditDialog(source)"
              >
                <FolderOpen class="size-4" />
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                :disabled="isRebuilding"
                :aria-label="`移除 ${source.label}`"
                @click="requestRemove(source.id)"
              >
                <Trash2 class="size-4 text-[var(--ok-danger)]" />
              </Button>
            </div>
          </div>
        </li>
      </ul>
      <p
        v-else
        class="rounded-lg border border-dashed border-[var(--ok-border)] px-3 py-3 text-xs text-[var(--ok-text-muted)]"
      >
        尚未添加 WebDAV 来源。本地视频文件夹仍可继续使用。
      </p>
    </div>

    <Dialog :open="dialogOpen" @update:open="handleDialogOpenChange">
      <DialogScrollContent
        class="my-0 flex max-h-[calc(100vh-2rem)] min-h-0 flex-col gap-0 overflow-hidden p-0 sm:max-w-[680px]"
      >
        <DialogHeader class="shrink-0 border-b border-[var(--ok-divider)] px-5 pb-4 pr-14 pt-5 text-left">
          <DialogTitle class="text-[16px] text-[var(--ok-text-primary)]">
            {{ step === 'browse' ? '选择 WebDAV 根目录' : editingSource ? '管理 WebDAV 来源' : '添加 WebDAV 来源' }}
          </DialogTitle>
          <DialogDescription class="mt-1 text-xs leading-5 text-[var(--ok-text-muted)]">
            {{
              step === 'browse'
                ? '依次进入目录并选择角色（视频根 / 字幕根）；同一路径可同时承担两种角色。'
                : '支持 OpenList / AList 的 Basic Auth WebDAV。URL 中不要填写用户名或密码。'
            }}
          </DialogDescription>
        </DialogHeader>

        <div v-if="step === 'connection'" class="ok-scroll min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          <label class="block space-y-1.5">
            <span class="text-xs font-medium text-[var(--ok-text-secondary)]">名称</span>
            <Input v-model="form.label" placeholder="例如：动画库" autocomplete="off" />
          </label>
          <label class="block space-y-1.5">
            <span class="text-xs font-medium text-[var(--ok-text-secondary)]">WebDAV URL</span>
            <Input
              v-model="form.baseUrl"
              placeholder="http://127.0.0.1:5244/dav"
              autocomplete="url"
              spellcheck="false"
            />
          </label>
          <div class="grid gap-3 sm:grid-cols-2">
            <label class="space-y-1.5">
              <span class="text-xs font-medium text-[var(--ok-text-secondary)]">用户名</span>
              <Input v-model="form.username" placeholder="可留空" autocomplete="username" />
            </label>
            <label class="space-y-1.5">
              <span class="text-xs font-medium text-[var(--ok-text-secondary)]">密码</span>
              <Input
                v-model="form.password"
                type="password"
                autocomplete="new-password"
                :placeholder="editingSource?.hasPassword ? '已保存；留空则不修改' : '可留空'"
              />
            </label>
          </div>
          <p
            v-if="connectionMessage"
            class="rounded-md border px-3 py-2 text-xs"
            :class="
              connectionOk
                ? 'border-[var(--ok-border)] text-[var(--ok-text-muted)]'
                : 'border-[var(--ok-danger)]/40 text-[var(--ok-danger)]'
            "
          >
            {{ connectionMessage }}
          </p>
        </div>

        <div v-else class="flex min-h-0 flex-1 flex-col">
          <div class="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-[var(--ok-divider)] px-5 py-2.5">
            <Button
              variant="ghost"
              size="xs"
              :disabled="currentPath === '/' || isBrowsing"
              @click="loadDirectory(parentPath(currentPath))"
            >
              <ChevronLeft class="size-3" />
              上一级
            </Button>
            <div class="flex min-w-0 flex-1 flex-wrap items-center gap-1">
              <button
                v-for="crumb in breadcrumbs"
                :key="crumb.path"
                type="button"
                class="max-w-[180px] cursor-pointer truncate rounded px-1.5 py-0.5 text-xs text-[var(--ok-text-muted)] hover:bg-[var(--ok-surface-2)] hover:text-[var(--ok-text-primary)]"
                :title="crumb.path"
                @click="loadDirectory(crumb.path)"
              >
                {{ crumb.label }}
              </button>
            </div>
            <Button
              variant="ghost"
              size="icon-xs"
              :disabled="isBrowsing"
              aria-label="刷新目录"
              @click="loadDirectory(currentPath)"
            >
              <RefreshCw class="size-3.5" />
            </Button>
          </div>
          <div class="ok-scroll min-h-[240px] flex-1 overflow-y-auto px-3 py-2">
            <div v-if="isBrowsing" class="flex items-center gap-2 px-2 py-4 text-xs text-[var(--ok-text-muted)]">
              <LoaderCircle class="size-4 animate-spin" />
              正在读取目录…
            </div>
            <p v-else-if="browseError" class="px-2 py-4 text-xs text-[var(--ok-danger)]">{{ browseError }}</p>
            <ul v-else-if="entries.length > 0" class="space-y-0.5">
              <li v-for="entry in entries" :key="entry.path">
                <button
                  type="button"
                  class="flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-2 text-left text-sm text-[var(--ok-text-primary)] hover:bg-[var(--ok-surface-2)]"
                  @click="loadDirectory(entry.path)"
                >
                  <Folder class="size-4 shrink-0 text-[var(--ok-text-muted)]" />
                  <span class="min-w-0 flex-1 truncate">{{ entry.name }}</span>
                  <ChevronRight class="size-4 shrink-0 text-[var(--ok-text-muted)]" />
                </button>
              </li>
            </ul>
            <p v-else class="px-2 py-4 text-xs text-[var(--ok-text-muted)]">此目录没有子目录。</p>
          </div>
          <div class="shrink-0 border-t border-[var(--ok-divider)] px-5 py-3">
            <div class="flex items-center justify-between gap-3">
              <div class="min-w-0">
                <p class="truncate text-xs text-[var(--ok-text-muted)]" :title="currentPath">当前：{{ currentPath }}</p>
                <p class="text-xs text-[var(--ok-text-muted)]">
                  已选 {{ selectedRoots.length }} 个根目录（视频 {{ selectedVideoRootCount }} / 字幕
                  {{ selectedSubtitleRootCount }}）
                </p>
              </div>
              <div class="flex items-center gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  :disabled="isBrowsing || hasRootRole(currentPath, 'video')"
                  @click="selectCurrentRoot('video')"
                >
                  <Check class="size-3.5" />
                  添加为视频根
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  :disabled="isBrowsing || hasRootRole(currentPath, 'subtitle')"
                  @click="selectCurrentRoot('subtitle')"
                >
                  <Check class="size-3.5" />
                  添加为字幕根
                </Button>
              </div>
            </div>
            <ul v-if="selectedRoots.length > 0" class="mt-2 flex flex-wrap gap-1.5">
              <li
                v-for="root in selectedRoots"
                :key="root.remotePath"
                class="inline-flex max-w-full items-center gap-1 rounded-md bg-[var(--ok-surface-2)] px-2 py-1 text-xs text-[var(--ok-text-primary)]"
              >
                <span class="max-w-[260px] truncate" :title="root.remotePath">{{ root.remotePath }}</span>
                <span
                  v-for="role in root.roles"
                  :key="`${root.remotePath}:${role}`"
                  class="inline-flex items-center gap-0.5 rounded bg-[var(--ok-surface-1)] px-1 text-[10px] text-[var(--ok-text-muted)]"
                >
                  {{ role === 'video' ? '视频' : '字幕' }}
                  <button
                    type="button"
                    class="cursor-pointer rounded p-0.5 hover:text-[var(--ok-danger)]"
                    :aria-label="`移除${role === 'video' ? '视频' : '字幕'}根 ${root.remotePath}`"
                    @click="removeRootRole(root.remotePath, role)"
                  >
                    <X class="size-2.5" />
                  </button>
                </span>
              </li>
            </ul>
          </div>
        </div>

        <DialogFooter class="shrink-0 border-t border-[var(--ok-divider)] px-5 py-3.5 sm:flex-row sm:justify-between">
          <Button
            v-if="step === 'browse'"
            variant="ghost"
            size="sm"
            :disabled="isBrowsing"
            @click="step = 'connection'"
          >
            返回连接设置
          </Button>
          <span v-else />
          <div class="flex items-center gap-2">
            <Button variant="ghost" size="sm" @click="dialogOpen = false">取消</Button>
            <Button
              v-if="step === 'connection'"
              variant="secondary"
              size="sm"
              :disabled="isTesting || isBrowsing"
              @click="testCurrentConnection"
            >
              <LoaderCircle v-if="isTesting" class="size-3.5 animate-spin" />
              <Link v-else class="size-3.5" />
              测试连接
            </Button>
            <Button v-if="step === 'connection'" size="sm" :disabled="isTesting || isBrowsing" @click="openBrowser">
              <FolderOpen class="size-3.5" />
              浏览目录
            </Button>
            <Button
              v-else
              size="sm"
              :disabled="selectedRoots.length === 0 || !form.label.trim() || !form.baseUrl.trim()"
              @click="saveSource"
            >
              完成
            </Button>
          </div>
        </DialogFooter>
      </DialogScrollContent>
    </Dialog>

    <Dialog :open="Boolean(removingSourceId)" @update:open="(value) => !value && (removingSourceId = '')">
      <DialogScrollContent class="my-0 gap-0 overflow-hidden p-0 sm:max-w-[440px]">
        <DialogHeader class="border-b border-[var(--ok-divider)] px-5 pb-4 pr-14 pt-5 text-left">
          <DialogTitle class="text-[15px] text-[var(--ok-text-primary)]">移除 WebDAV 来源</DialogTitle>
          <DialogDescription class="mt-1 text-xs leading-5 text-[var(--ok-text-muted)]">
            保存并重建后，会删除该来源的索引行、字幕缓存与凭据。远端文件不会被删除。
          </DialogDescription>
        </DialogHeader>
        <p class="px-5 py-4 text-sm text-[var(--ok-text-primary)]">{{ removingSourceLabel }}</p>
        <DialogFooter class="border-t border-[var(--ok-divider)] px-5 py-3.5 sm:flex-row sm:justify-end">
          <Button variant="ghost" size="sm" @click="removingSourceId = ''">取消</Button>
          <Button variant="destructive" size="sm" @click="confirmRemove">
            <Trash2 class="size-3.5" />
            移除来源
          </Button>
        </DialogFooter>
      </DialogScrollContent>
    </Dialog>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Cloud,
  Folder,
  FolderOpen,
  Link,
  LoaderCircle,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  X
} from '@lucide/vue';

import type {
  WebDavDirectoryEntryView,
  WebDavDirectoryListing,
  WebDavSourceStatusView,
  WebDavSourceView,
  WebDavTestResult
} from '@shared/types/webdav.js';
import { apiErrorMessage, apiPost } from '../utils/apiClient.js';
import { Button } from './ui/button';
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogScrollContent, DialogTitle } from './ui/dialog';
import { Input } from './ui/input';

interface Props {
  sources: WebDavSourceView[];
  persistedSources: WebDavSourceView[];
  isRebuilding: boolean;
  onUpdateSources: (sources: WebDavSourceView[], passwordUpdates: Record<string, string | null>) => void;
  onRemoveSource: (sourceId: string) => void;
}

type StatusState = 'unknown' | 'draft' | 'checking' | 'ok' | 'unavailable';
type RootRole = 'video' | 'subtitle';

interface StatusEntry {
  status: StatusState;
  message: string;
}

const props = defineProps<Props>();

const dialogOpen = ref(false);
const step = ref<'connection' | 'browse'>('connection');
const editingSource = ref<WebDavSourceView | null>(null);
const form = ref({ label: '', baseUrl: '', username: '', password: '' });
const selectedRoots = ref<Array<{ remotePath: string; enabled: boolean; roles: RootRole[] }>>([]);
const currentPath = ref('/');
const entries = ref<WebDavDirectoryEntryView[]>([]);
const isBrowsing = ref(false);
const isTesting = ref(false);
const browseError = ref('');
const connectionMessage = ref('');
const connectionOk = ref(false);
const statusById = ref<Record<string, StatusEntry>>({});
const removingSourceId = ref('');

const selectedVideoRootCount = computed(
  () => selectedRoots.value.filter((root) => root.roles.includes('video')).length
);
const selectedSubtitleRootCount = computed(
  () => selectedRoots.value.filter((root) => root.roles.includes('subtitle')).length
);
const sourceSignatures = computed(() =>
  JSON.stringify({
    sources: props.sources.map((source) => [source.id, webDavSourceSignature(source)]),
    persisted: props.persistedSources.map((source) => [source.id, webDavSourceSignature(source)])
  })
);
const persistedById = computed(
  () => new Map(props.persistedSources.map((source) => [source.id, webDavSourceSignature(source)]))
);
const breadcrumbs = computed(() => {
  const parts = currentPath.value.split('/').filter(Boolean);
  const result = [{ label: '根', path: '/' }];
  let accumulated = '';
  for (const part of parts) {
    accumulated += `/${part}`;
    result.push({ label: part, path: accumulated });
  }
  return result;
});
const removingSourceLabel = computed(
  () => props.sources.find((source) => source.id === removingSourceId.value)?.label ?? ''
);

watch(
  sourceSignatures,
  () => {
    for (const source of props.sources) {
      const persistedSignature = persistedById.value.get(source.id);
      if (!persistedSignature || persistedSignature !== webDavSourceSignature(source)) {
        statusById.value = {
          ...statusById.value,
          [source.id]: {
            status: 'draft',
            message: '尚未保存；点击下方「保存并重建」后生效'
          }
        };
      } else if (!statusById.value[source.id] || statusById.value[source.id]?.status === 'draft') {
        void checkSource(source.id);
      }
    }
  },
  { immediate: true }
);

function webDavSourceSignature(source: WebDavSourceView): string {
  return JSON.stringify({
    label: source.label,
    baseUrl: source.baseUrl,
    username: source.username,
    hasPassword: source.hasPassword,
    roots: source.roots.map((root) => [root.remotePath, root.enabled, root.roles])
  });
}

function enabledRoots(source: WebDavSourceView) {
  return source.roots.filter((root) => root.enabled);
}

function enabledVideoRoots(source: WebDavSourceView) {
  return enabledRoots(source).filter((root) => root.roles.includes('video'));
}

function enabledSubtitleRoots(source: WebDavSourceView) {
  return enabledRoots(source).filter((root) => root.roles.includes('subtitle'));
}

function resetForm(): void {
  form.value = { label: '', baseUrl: '', username: '', password: '' };
  selectedRoots.value = [];
  connectionMessage.value = '';
  connectionOk.value = false;
  currentPath.value = '/';
  entries.value = [];
  browseError.value = '';
}

function openCreateDialog(): void {
  editingSource.value = null;
  resetForm();
  step.value = 'connection';
  dialogOpen.value = true;
}

function openEditDialog(source: WebDavSourceView): void {
  editingSource.value = source;
  form.value = {
    label: source.label,
    baseUrl: source.baseUrl,
    username: source.username,
    password: ''
  };
  selectedRoots.value = source.roots.map((root) => ({ ...root }));
  connectionMessage.value = '';
  connectionOk.value = false;
  step.value = 'connection';
  dialogOpen.value = true;
}

function handleDialogOpenChange(open: boolean): void {
  dialogOpen.value = open;
  if (!open) {
    form.value.password = '';
  }
}

function connectionPayload() {
  return {
    ...(editingSource.value ? { sourceId: editingSource.value.id } : {}),
    baseUrl: form.value.baseUrl,
    username: form.value.username,
    ...(form.value.password || !editingSource.value?.hasPassword ? { password: form.value.password } : {})
  };
}

async function testCurrentConnection(): Promise<boolean> {
  isTesting.value = true;
  connectionMessage.value = '';
  try {
    const result = await apiPost<WebDavTestResult>('/api/webdav/test', '测试 WebDAV 连接', connectionPayload());
    connectionOk.value = result.ok;
    connectionMessage.value = result.message;
    return result.ok;
  } catch (error) {
    connectionOk.value = false;
    connectionMessage.value = apiErrorMessage(error, '测试 WebDAV 连接失败');
    return false;
  } finally {
    isTesting.value = false;
  }
}

async function openBrowser(): Promise<void> {
  if (!form.value.label.trim() || !form.value.baseUrl.trim()) {
    connectionOk.value = false;
    connectionMessage.value = '请先填写名称和 WebDAV URL';
    return;
  }
  const ok = await testCurrentConnection();
  if (!ok) {
    return;
  }
  step.value = 'browse';
  await loadDirectory('/');
}

async function loadDirectory(path: string): Promise<void> {
  isBrowsing.value = true;
  browseError.value = '';
  try {
    const result = await apiPost<WebDavDirectoryListing>('/api/webdav/list', '读取 WebDAV 目录', {
      ...connectionPayload(),
      path
    });
    currentPath.value = result.path;
    entries.value = result.entries;
  } catch (error) {
    browseError.value = apiErrorMessage(error, '读取 WebDAV 目录失败');
  } finally {
    isBrowsing.value = false;
  }
}

function parentPath(path: string): string {
  const normalized = path.replace(/\/+$/, '');
  const index = normalized.lastIndexOf('/');
  return index <= 0 ? '/' : normalized.slice(0, index);
}

function hasRootRole(remotePath: string, role: RootRole): boolean {
  return selectedRoots.value.some((root) => root.remotePath === remotePath && root.roles.includes(role));
}

function selectCurrentRoot(role: RootRole): void {
  const existing = selectedRoots.value.find((root) => root.remotePath === currentPath.value);
  if (existing) {
    if (!existing.roles.includes(role)) {
      selectedRoots.value = selectedRoots.value.map((root) =>
        root.remotePath === currentPath.value ? { ...root, roles: [...root.roles, role] } : root
      );
    }
    return;
  }
  selectedRoots.value = [...selectedRoots.value, { remotePath: currentPath.value, enabled: true, roles: [role] }];
}

function removeRootRole(remotePath: string, role: RootRole): void {
  selectedRoots.value = selectedRoots.value.flatMap((root) => {
    if (root.remotePath !== remotePath) {
      return [root];
    }
    const roles = root.roles.filter((item) => item !== role);
    return roles.length > 0 ? [{ ...root, roles }] : [];
  });
}

function saveSource(): void {
  const id = editingSource.value?.id ?? crypto.randomUUID();
  const nextSource: WebDavSourceView = {
    id,
    label: form.value.label.trim(),
    baseUrl: form.value.baseUrl.trim(),
    username: form.value.username.trim(),
    roots: selectedRoots.value.map((root) => ({ ...root, enabled: true })),
    hasPassword: Boolean(form.value.password) || Boolean(editingSource.value?.hasPassword)
  };
  const next = editingSource.value
    ? props.sources.map((source) => (source.id === id ? nextSource : source))
    : [...props.sources, nextSource];
  props.onUpdateSources(next, form.value.password ? { [id]: form.value.password } : {});
  form.value.password = '';
  dialogOpen.value = false;
}

function requestRemove(sourceId: string): void {
  removingSourceId.value = sourceId;
}

function confirmRemove(): void {
  if (!removingSourceId.value) {
    return;
  }
  props.onRemoveSource(removingSourceId.value);
  removingSourceId.value = '';
}

async function checkSource(sourceId: string): Promise<void> {
  const source = props.sources.find((item) => item.id === sourceId);
  if (!source || persistedById.value.get(sourceId) !== webDavSourceSignature(source)) {
    statusById.value = {
      ...statusById.value,
      [sourceId]: { status: 'draft', message: '尚未保存；点击下方「保存并重建」后生效' }
    };
    return;
  }
  statusById.value = {
    ...statusById.value,
    [sourceId]: { status: 'checking', message: '' }
  };
  try {
    const status = await apiPost<WebDavSourceStatusView>('/api/webdav/preflight', '检测 WebDAV 来源', { sourceId });
    statusById.value = {
      ...statusById.value,
      [sourceId]: { status: status.status, message: status.message }
    };
  } catch (error) {
    statusById.value = {
      ...statusById.value,
      [sourceId]: { status: 'unavailable', message: apiErrorMessage(error, '检测失败') }
    };
  }
}

function statusLabel(sourceId: string): string {
  const status = statusById.value[sourceId]?.status ?? 'unknown';
  if (status === 'draft') return '待保存';
  if (status === 'ok') return '可用';
  if (status === 'unavailable') return '不可用';
  if (status === 'checking') return '检测中';
  return '未检测';
}

function statusClass(sourceId: string): string {
  const status = statusById.value[sourceId]?.status ?? 'unknown';
  if (status === 'ok') {
    return 'border-[var(--ok-border)] text-[var(--ok-text-muted)]';
  }
  if (status === 'unavailable') {
    return 'border-[var(--ok-danger)]/40 text-[var(--ok-danger)]';
  }
  return 'border-[var(--ok-border)] text-[var(--ok-text-muted)]';
}
</script>
