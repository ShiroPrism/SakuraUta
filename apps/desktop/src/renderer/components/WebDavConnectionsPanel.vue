<template>
  <section class="rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-1)]">
    <header class="px-5 pt-4">
      <div class="flex items-start justify-between gap-3">
        <div class="min-w-0">
          <h3 class="text-[16px] font-semibold text-[var(--ok-text-primary)]">{{ t('webdav.title') }}</h3>
          <p class="mt-1 text-[13px] leading-relaxed text-[var(--ok-text-muted)]">
            {{ t('webdav.subtitle') }}
          </p>
        </div>
        <Button variant="secondary" size="sm" :disabled="isRebuilding" @click="openAddDialog">
          <Plus class="size-3.5" aria-hidden="true" />
          {{ t('webdav.addButton') }}
        </Button>
      </div>
    </header>

    <div class="px-5 pt-4 pb-5">
      <ul
        v-if="connections.length > 0"
        class="divide-y divide-[var(--ok-divider)] overflow-hidden rounded-lg border border-[var(--ok-border)] bg-[var(--ok-surface-2)]"
      >
        <li v-for="connection in connections" :key="connection.id" class="px-3 py-3">
          <div class="flex items-start gap-3">
            <Cloud class="mt-0.5 size-4 shrink-0 text-[var(--ok-text-muted)]" aria-hidden="true" />
            <div class="min-w-0 flex-1">
              <div class="flex flex-wrap items-center gap-2">
                <span class="truncate text-[14px] font-medium text-[var(--ok-text-primary)]">
                  {{ connection.label }}
                </span>
                <span class="rounded-full border px-2 py-0.5 text-[11px]" :class="statusClass(connection.id)">
                  {{ statusLabel(connection.id) }}
                </span>
                <span
                  v-if="isRootsDraft(connection)"
                  class="rounded-full border border-[var(--ok-brand-muted)] px-2 py-0.5 text-[11px] text-[var(--ok-brand-text)]"
                >
                  {{ t('webdav.draftBadge') }}
                </span>
              </div>
              <p class="mt-0.5 truncate text-xs text-[var(--ok-text-muted)]" :title="connection.baseUrl">
                {{ connection.baseUrl }}
              </p>
              <p class="mt-0.5 text-xs text-[var(--ok-text-muted)]">
                {{
                  t('webdav.rootSummary', {
                    user: connection.username || t('webdav.anonymousUser'),
                    videos: videoRootCount(connection),
                    subtitles: subtitleRootCount(connection),
                    passwordState: connection.hasPassword ? t('webdav.passwordSaved') : t('webdav.passwordNone')
                  })
                }}
              </p>
              <p
                v-if="statusById[connection.id]?.status === 'unavailable' && statusById[connection.id]?.message"
                class="mt-1 text-xs text-[var(--ok-danger)]"
              >
                {{ statusById[connection.id]?.message }}
              </p>
              <ul v-if="failedRoots(connection.id).length > 0" class="mt-1 space-y-0.5 text-xs text-[var(--ok-danger)]">
                <li v-for="root in failedRoots(connection.id)" :key="root.remotePath">
                  {{
                    t('webdav.rootUnavailable', {
                      path: root.remotePath,
                      message: root.message || t('webdav.unavailableFallback')
                    })
                  }}
                </li>
              </ul>
            </div>
            <div class="flex shrink-0 flex-wrap items-center justify-end gap-1">
              <Button variant="secondary" size="sm" :disabled="isRebuilding" @click="openBrowse(connection)">
                <FolderOpen class="size-3.5" />
                {{ t('webdav.browseButton') }}
              </Button>
              <Button variant="quiet" size="sm" :disabled="isRebuilding" @click="openEditDialog(connection)">
                <Pencil class="size-3.5" />
                {{ t('webdav.editButton') }}
              </Button>
              <Button
                variant="quiet"
                size="sm"
                :disabled="isRebuilding"
                :aria-label="t('webdav.refreshAria', { label: connection.label })"
                @click="checkConnection(connection.id)"
              >
                <RefreshCw
                  class="size-3.5"
                  :class="{ 'animate-spin': statusById[connection.id]?.status === 'checking' }"
                />
                {{ t('common.refresh') }}
              </Button>
              <Button
                variant="quiet"
                size="sm"
                class="text-[var(--ok-danger)] hover:text-[var(--ok-danger)]"
                :disabled="isRebuilding"
                :aria-label="t('webdav.deleteAria', { label: connection.label })"
                @click="requestRemove(connection)"
              >
                <Trash2 class="size-3.5 text-[var(--ok-danger)]" />
                {{ t('common.delete') }}
              </Button>
            </div>
          </div>
        </li>
      </ul>
      <p
        v-else
        class="rounded-lg border border-dashed border-[var(--ok-border)] px-3 py-3 text-xs text-[var(--ok-text-muted)]"
      >
        {{ t('webdav.emptyConnections') }}
      </p>
    </div>

    <Dialog :open="dialogOpen" @update:open="handleDialogOpenChange">
      <DialogScrollContent
        :class="step === 'browse' ? 'h-[calc(100vh-2rem)] max-h-[720px]' : 'max-h-[calc(100vh-2rem)]'"
        class="my-0 flex min-h-0 flex-col gap-0 overflow-hidden p-0 sm:max-w-[720px]"
      >
        <DialogHeader class="shrink-0 border-b border-[var(--ok-divider)] px-5 pb-4 pr-14 pt-5 text-left">
          <DialogTitle class="text-[16px] text-[var(--ok-text-primary)]">
            {{ dialogTitle }}
          </DialogTitle>
          <DialogDescription class="mt-1 text-xs leading-5 text-[var(--ok-text-muted)]">
            {{ dialogDescription }}
          </DialogDescription>
          <p
            v-if="dialogMessage"
            class="mt-2 rounded-md border px-3 py-2 text-xs"
            :class="
              dialogMessageOk
                ? 'border-[var(--ok-border)] text-[var(--ok-text-muted)]'
                : 'border-[var(--ok-danger)]/40 text-[var(--ok-danger)]'
            "
          >
            {{ dialogMessage }}
          </p>
        </DialogHeader>

        <div v-if="step === 'pick'" class="ok-scroll min-h-0 flex-1 overflow-y-auto px-5 py-4">
          <ul v-if="persistedConnections.length > 0" class="space-y-2">
            <li
              v-for="connection in persistedConnections"
              :key="connection.id"
              class="flex items-center gap-3 rounded-lg border border-[var(--ok-border)] bg-[var(--ok-surface-2)] px-3 py-3"
            >
              <div class="min-w-0 flex-1">
                <div class="flex flex-wrap items-center gap-2">
                  <span class="truncate text-sm font-medium text-[var(--ok-text-primary)]">{{ connection.label }}</span>
                  <span class="rounded-full border px-2 py-0.5 text-[11px]" :class="statusClass(connection.id)">
                    {{ statusLabel(connection.id) }}
                  </span>
                </div>
                <p class="mt-0.5 truncate text-xs text-[var(--ok-text-muted)]">{{ connection.baseUrl }}</p>
                <div class="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-[var(--ok-text-muted)]">
                  <span>
                    {{
                      t('webdav.pick.summary', {
                        count: pickerRootCount(connection),
                        user: connection.username || t('webdav.anonymousUser')
                      })
                    }}
                  </span>
                  <span
                    v-if="pickerIsDraft(connection)"
                    class="rounded-full border border-[var(--ok-brand-muted)] px-2 py-0.5 text-[11px] text-[var(--ok-brand-text)]"
                  >
                    {{ t('webdav.draftBadge') }}
                  </span>
                </div>
              </div>
              <Button variant="secondary" size="sm" @click="openBrowse(connection)">
                <FolderOpen class="size-3.5" />
                {{ t('webdav.browseButton') }}
              </Button>
            </li>
          </ul>
          <p v-else class="text-xs text-[var(--ok-text-muted)]">{{ t('webdav.pick.empty') }}</p>
        </div>

        <div
          v-else-if="step === 'form' || step === 'edit'"
          class="ok-scroll min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4"
        >
          <label class="block space-y-1.5">
            <span class="text-xs font-medium text-[var(--ok-text-secondary)]">{{ t('webdav.form.labelTitle') }}</span>
            <Input v-model="form.label" :placeholder="t('webdav.form.labelPlaceholder')" autocomplete="off" />
          </label>
          <label class="block space-y-1.5">
            <span class="text-xs font-medium text-[var(--ok-text-secondary)]">{{ t('webdav.form.urlTitle') }}</span>
            <Input
              v-model="form.baseUrl"
              :placeholder="t('webdav.form.urlPlaceholder')"
              autocomplete="url"
              spellcheck="false"
            />
          </label>
          <div class="grid gap-3 sm:grid-cols-2">
            <label class="space-y-1.5">
              <span class="text-xs font-medium text-[var(--ok-text-secondary)]">
                {{ t('webdav.form.usernameTitle') }}
              </span>
              <Input
                v-model="form.username"
                :placeholder="t('webdav.form.usernamePlaceholder')"
                autocomplete="username"
              />
            </label>
            <label class="space-y-1.5">
              <span class="text-xs font-medium text-[var(--ok-text-secondary)]">
                {{ t('webdav.form.passwordTitle') }}
              </span>
              <Input
                v-model="form.password"
                type="password"
                autocomplete="new-password"
                :placeholder="
                  editingConnection?.hasPassword
                    ? t('webdav.form.passwordPlaceholderSaved')
                    : t('webdav.form.passwordPlaceholderEmpty')
                "
              />
            </label>
          </div>
          <p class="text-xs leading-5 text-[var(--ok-text-muted)]">
            {{ t('webdav.form.urlHint') }}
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
              {{ t('webdav.browse.upButton') }}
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
              :aria-label="t('webdav.browse.refreshDirAria')"
              @click="loadDirectory(currentPath)"
            >
              <RefreshCw class="size-3.5" />
            </Button>
          </div>
          <div class="ok-scroll min-h-[120px] flex-1 overflow-y-auto px-3 py-2">
            <div v-if="isBrowsing" class="flex items-center gap-2 px-2 py-4 text-xs text-[var(--ok-text-muted)]">
              <LoaderCircle class="size-4 animate-spin" />
              {{ t('webdav.browse.loading') }}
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
            <p v-else class="px-2 py-4 text-xs text-[var(--ok-text-muted)]">{{ t('webdav.browse.noSubdirs') }}</p>
          </div>
          <div class="shrink-0 border-t border-[var(--ok-divider)] px-5 py-3">
            <div class="flex flex-wrap items-center justify-between gap-2.5">
              <div class="min-w-0">
                <p class="text-xs font-medium text-[var(--ok-text-primary)]">
                  {{ t('webdav.browse.selectedSummary', { count: selectedRoots.length }) }}
                </p>
                <p class="mt-0.5 text-[11px] text-[var(--ok-text-muted)]">
                  {{
                    t('webdav.browse.selectedRoleCounts', {
                      videos: selectedVideoRootCount,
                      subtitles: selectedSubtitleRootCount
                    })
                  }}
                </p>
              </div>
              <div class="flex flex-wrap items-center gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  :disabled="isBrowsing || hasRootRole(currentPath, 'video')"
                  @click="selectCurrentRoot('video')"
                >
                  <Check class="size-3.5" />
                  {{ t('webdav.browse.setVideoRoot') }}
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  :disabled="isBrowsing || hasRootRole(currentPath, 'subtitle')"
                  @click="selectCurrentRoot('subtitle')"
                >
                  <Check class="size-3.5" />
                  {{ t('webdav.browse.setSubtitleRoot') }}
                </Button>
              </div>
            </div>
            <p
              v-if="activeRootsDraft"
              class="mt-2 flex items-center gap-1.5 text-xs text-[var(--ok-brand-text)]"
              role="status"
            >
              <TriangleAlert class="size-3.5 shrink-0" aria-hidden="true" />
              {{ t('webdav.browse.unsavedDraftHint') }}
            </p>
            <div
              v-if="selectedRoots.length > 0"
              class="ok-scroll mt-2 max-h-[min(18vh,160px)] overflow-y-auto rounded-md border border-[var(--ok-border)] bg-[var(--ok-surface-1)] p-1"
            >
              <ul class="space-y-1" :aria-label="t('webdav.browse.selectedListAria')">
                <li
                  v-for="root in selectedRoots"
                  :key="root.remotePath"
                  class="flex w-full min-w-0 items-center gap-2 rounded-md bg-[var(--ok-surface-2)] px-2 py-1 text-xs text-[var(--ok-text-primary)]"
                >
                  <span class="min-w-0 flex-1 truncate" :title="root.remotePath">{{ root.remotePath }}</span>
                  <span class="flex shrink-0 flex-wrap items-center gap-1">
                    <span
                      v-for="role in root.roles"
                      :key="`${root.remotePath}:${role}`"
                      class="inline-flex items-center gap-0.5 rounded bg-[var(--ok-surface-1)] px-1 text-[10px] text-[var(--ok-text-muted)]"
                    >
                      {{ role === 'video' ? t('webdav.browse.roleVideo') : t('webdav.browse.roleSubtitle') }}
                      <button
                        type="button"
                        class="cursor-pointer rounded p-0.5 hover:text-[var(--ok-danger)]"
                        :aria-label="
                          t(role === 'video' ? 'webdav.browse.removeVideoRoot' : 'webdav.browse.removeSubtitleRoot', {
                            path: root.remotePath
                          })
                        "
                        @click="removeRootRole(root.remotePath, role)"
                      >
                        <X class="size-2.5" />
                      </button>
                    </span>
                  </span>
                </li>
              </ul>
            </div>
            <p
              v-else
              class="mt-2 rounded-md border border-dashed border-[var(--ok-border)] px-2.5 py-2 text-xs text-[var(--ok-text-muted)]"
            >
              {{ t('webdav.browse.emptyRoots') }}
            </p>
          </div>
        </div>

        <DialogFooter class="shrink-0 border-t border-[var(--ok-divider)] px-5 py-3.5 sm:flex-row sm:justify-between">
          <Button v-if="step === 'pick'" variant="secondary" size="sm" @click="openFormDialog">
            <Plus class="size-3.5" />
            {{ t('webdav.dialogs.newConnectionButton') }}
          </Button>
          <Button
            v-else-if="step === 'browse'"
            variant="secondary"
            size="sm"
            :disabled="isBrowsing"
            @click="step = 'pick'"
          >
            {{ t('webdav.dialogs.backToListButton') }}
          </Button>
          <span v-else />
          <div class="flex items-center gap-2">
            <Button variant="secondary" size="sm" @click="dialogOpen = false">{{ t('common.cancel') }}</Button>
            <Button
              v-if="step === 'form' || step === 'edit'"
              variant="secondary"
              size="sm"
              :disabled="isTesting || isSaving"
              @click="testCurrentConnection"
            >
              <LoaderCircle v-if="isTesting" class="size-3.5 animate-spin" />
              <Link v-else class="size-3.5" />
              {{ t('webdav.dialogs.testButton') }}
            </Button>
            <Button
              v-if="step === 'form'"
              size="sm"
              :disabled="isRebuilding || isTesting || isSaving || !form.baseUrl.trim()"
              @click="saveAndBrowse"
            >
              <FolderOpen class="size-3.5" />
              {{ t('webdav.dialogs.saveAndBrowseButton') }}
            </Button>
            <Button
              v-else-if="step === 'edit'"
              size="sm"
              :disabled="isRebuilding || isTesting || isSaving"
              @click="saveEdit"
            >
              {{ t('common.save') }}
            </Button>
            <Button
              v-else-if="step === 'browse'"
              size="sm"
              :disabled="isBrowsing || !activeConnection"
              @click="completeBrowse"
            >
              {{ t('webdav.dialogs.doneButton') }}
            </Button>
          </div>
        </DialogFooter>
      </DialogScrollContent>
    </Dialog>

    <Dialog :open="Boolean(removingConnection)" @update:open="(value) => !value && closeRemoveDialog()">
      <DialogScrollContent class="my-0 gap-0 overflow-hidden p-0 sm:max-w-[460px]">
        <DialogHeader class="border-b border-[var(--ok-divider)] px-5 pb-4 pr-14 pt-5 text-left">
          <DialogTitle class="text-[15px] text-[var(--ok-text-primary)]">
            {{ t('webdav.dialogs.deleteTitle') }}
          </DialogTitle>
          <DialogDescription class="mt-1 text-xs leading-5 text-[var(--ok-text-muted)]">
            {{ t('webdav.dialogs.deleteDesc') }}
          </DialogDescription>
        </DialogHeader>
        <div class="px-5 py-4">
          <p class="text-sm text-[var(--ok-text-secondary)]">
            {{ t('webdav.dialogs.deleteConfirmBefore') }}
            <span class="font-semibold text-[var(--ok-text-primary)]">
              {{ t('webdav.dialogs.deleteConfirmName', { label: removingConnection?.label ?? '' }) }}
            </span>
            {{ t('webdav.dialogs.deleteConfirmAfter') }}
          </p>
          <p v-if="removeError" class="mt-2 text-xs text-[var(--ok-danger)]">{{ removeError }}</p>
        </div>
        <DialogFooter class="border-t border-[var(--ok-divider)] px-5 py-3.5 sm:flex-row sm:justify-end">
          <Button variant="secondary" size="sm" :disabled="isRemoving" @click="closeRemoveDialog">
            {{ t('common.cancel') }}
          </Button>
          <Button variant="destructive" size="sm" :disabled="isRebuilding || isRemoving" @click="confirmRemove">
            <LoaderCircle v-if="isRemoving" class="size-3.5 animate-spin" />
            <Trash2 v-else class="size-3.5" />
            {{ isRemoving ? t('webdav.dialogs.deletingButton') : t('webdav.dialogs.deleteConfirmButton') }}
          </Button>
        </DialogFooter>
      </DialogScrollContent>
    </Dialog>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Cloud,
  Folder,
  FolderOpen,
  Link,
  LoaderCircle,
  Pencil,
  Plus,
  RefreshCw,
  TriangleAlert,
  Trash2,
  X
} from '@lucide/vue';
import { findWebDavConnectionByEndpoint, type WebDavRootRole } from '@okashi/core';
import type {
  WebDavConnectionSaveInput,
  WebDavConnectionStatusView,
  WebDavConnectionView,
  WebDavDirectoryEntryView,
  WebDavDirectoryListing,
  WebDavTestResult
} from '@shared/types/webdav.js';
import { apiErrorMessage, apiPost } from '../utils/apiClient.js';
import { Button } from './ui/button';
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogScrollContent, DialogTitle } from './ui/dialog';
import { Input } from './ui/input';

interface Props {
  connections: WebDavConnectionView[];
  persistedConnections: WebDavConnectionView[];
  isRebuilding: boolean;
  onUpdateConnectionRoots: (connections: WebDavConnectionView[]) => void;
  onSaveConnection: (input: WebDavConnectionSaveInput) => Promise<WebDavConnectionView>;
  onRemoveConnection: (connectionId: string) => Promise<void>;
}

type DialogStep = 'pick' | 'form' | 'browse' | 'edit';
type StatusState = 'unknown' | 'checking' | 'ok' | 'unavailable';
type RootRole = WebDavRootRole;

interface StatusEntry {
  status: StatusState;
  message: string;
  roots: WebDavConnectionStatusView['roots'];
}

const props = defineProps<Props>();
const { t } = useI18n();

const dialogOpen = ref(false);
const step = ref<DialogStep>('pick');
const editingConnection = ref<WebDavConnectionView | null>(null);
const activeConnection = ref<WebDavConnectionView | null>(null);
const form = ref({ label: '', baseUrl: '', username: '', password: '' });
const selectedRoots = ref<Array<{ remotePath: string; enabled: boolean; roles: RootRole[] }>>([]);
const currentPath = ref('/');
const entries = ref<WebDavDirectoryEntryView[]>([]);
const isBrowsing = ref(false);
const isTesting = ref(false);
const isSaving = ref(false);
const browseError = ref('');
const dialogMessage = ref('');
const dialogMessageOk = ref(false);
const lastTestedSignature = ref('');
const statusById = ref<Record<string, StatusEntry>>({});
const statusSequence = new Map<string, number>();
let browseSequence = 0;
const removingConnection = ref<WebDavConnectionView | null>(null);
const isRemoving = ref(false);
const removeError = ref('');

const selectedVideoRootCount = computed(
  () => selectedRoots.value.filter((root) => root.roles.includes('video')).length
);
const selectedSubtitleRootCount = computed(
  () => selectedRoots.value.filter((root) => root.roles.includes('subtitle')).length
);
const persistedById = computed(
  () => new Map(props.persistedConnections.map((connection) => [connection.id, connection]))
);
const draftById = computed(() => new Map(props.connections.map((connection) => [connection.id, connection])));
const persistedSignature = computed(() =>
  JSON.stringify(
    props.persistedConnections.map((connection) => [
      connection.id,
      connection.baseUrl,
      connection.username,
      connection.hasPassword,
      rootsSignature(connection)
    ])
  )
);
const activeRootsDraft = computed(() => {
  if (!activeConnection.value) {
    return false;
  }
  const persisted = persistedById.value.get(activeConnection.value.id) ?? activeConnection.value;
  return rootsSignature({ roots: selectedRoots.value }) !== rootsSignature(persisted);
});
const breadcrumbs = computed(() => {
  const parts = currentPath.value.split('/').filter(Boolean);
  const result = [{ label: t('webdav.browse.rootCrumb'), path: '/' }];
  let accumulated = '';
  for (const part of parts) {
    accumulated += `/${part}`;
    result.push({ label: part, path: accumulated });
  }
  return result;
});
const formSignature = computed(
  () => `${form.value.baseUrl.trim()}\n${form.value.username.trim()}\n${form.value.password}`
);
const dialogTitle = computed(() => {
  if (step.value === 'pick') return t('webdav.dialogs.pickTitle');
  if (step.value === 'form') return t('webdav.dialogs.formTitle');
  if (step.value === 'edit') return t('webdav.dialogs.editTitle');
  return activeConnection.value?.label ?? t('webdav.dialogs.browseFallbackTitle');
});
const dialogDescription = computed(() => {
  if (step.value === 'pick') {
    return t('webdav.dialogs.pickDesc');
  }
  if (step.value === 'browse') {
    return t('webdav.dialogs.browseDesc');
  }
  if (step.value === 'edit') {
    return t('webdav.dialogs.editDesc');
  }
  return t('webdav.dialogs.formDesc');
});

watch(
  persistedSignature,
  () => {
    const ids = new Set(props.persistedConnections.map((connection) => connection.id));
    const next: Record<string, StatusEntry> = {};
    for (const [id, entry] of Object.entries(statusById.value)) {
      if (ids.has(id)) {
        next[id] = entry;
      }
    }
    statusById.value = next;
    for (const connection of props.persistedConnections) {
      void checkConnection(connection.id);
    }
  },
  { immediate: true }
);

function rootsSignature(connection: Pick<WebDavConnectionView, 'roots'>): string {
  return JSON.stringify(connection.roots.map((root) => [root.remotePath, root.enabled, [...root.roles].sort()]));
}

function isRootsDraft(connection: WebDavConnectionView): boolean {
  return (
    persistedById.value.has(connection.id) &&
    rootsSignature(connection) !== rootsSignature(persistedById.value.get(connection.id)!)
  );
}

function pickerConnection(connection: WebDavConnectionView): WebDavConnectionView {
  return draftById.value.get(connection.id) ?? connection;
}

function pickerRootCount(connection: WebDavConnectionView): number {
  return pickerConnection(connection).roots.filter((root) => root.enabled).length;
}

function pickerIsDraft(connection: WebDavConnectionView): boolean {
  return rootsSignature(pickerConnection(connection)) !== rootsSignature(connection);
}

function videoRootCount(connection: WebDavConnectionView): number {
  return connection.roots.filter((root) => root.enabled && root.roles.includes('video')).length;
}

function subtitleRootCount(connection: WebDavConnectionView): number {
  return connection.roots.filter((root) => root.enabled && root.roles.includes('subtitle')).length;
}

function failedRoots(connectionId: string) {
  return (statusById.value[connectionId]?.roots ?? []).filter((root) => !root.ok);
}

function statusLabel(connectionId: string): string {
  const status = statusById.value[connectionId]?.status ?? 'unknown';
  if (status === 'checking') return t('webdav.status.checking');
  if (status === 'ok') return t('webdav.status.ok');
  if (status === 'unavailable') return t('webdav.status.unavailable');
  return t('webdav.status.unknown');
}

function statusClass(connectionId: string): string {
  const status = statusById.value[connectionId]?.status ?? 'unknown';
  if (status === 'unavailable') {
    return 'border-[var(--ok-danger)]/40 text-[var(--ok-danger)]';
  }
  return 'border-[var(--ok-border)] text-[var(--ok-text-muted)]';
}

function resetForm(): void {
  form.value = { label: '', baseUrl: '', username: '', password: '' };
  dialogMessage.value = '';
  dialogMessageOk.value = false;
  lastTestedSignature.value = '';
  currentPath.value = '/';
  entries.value = [];
  browseError.value = '';
}

function openAddDialog(): void {
  editingConnection.value = null;
  activeConnection.value = null;
  resetForm();
  if (props.persistedConnections.length > 0) {
    step.value = 'pick';
    dialogOpen.value = true;
    return;
  }
  openFormDialog();
}

function openFormDialog(): void {
  editingConnection.value = null;
  activeConnection.value = null;
  resetForm();
  step.value = 'form';
  dialogOpen.value = true;
}

function openEditDialog(connection: WebDavConnectionView): void {
  editingConnection.value = connection;
  activeConnection.value = connection;
  form.value = {
    label: connection.label,
    baseUrl: connection.baseUrl,
    username: connection.username,
    password: ''
  };
  dialogMessage.value = '';
  dialogMessageOk.value = false;
  lastTestedSignature.value = '';
  step.value = 'edit';
  dialogOpen.value = true;
}

function openBrowse(connection: WebDavConnectionView): void {
  const draft = props.connections.find((item) => item.id === connection.id) ?? connection;
  editingConnection.value = null;
  activeConnection.value = draft;
  selectedRoots.value = draft.roots.map((root) => ({ ...root, roles: [...root.roles] }));
  dialogMessage.value = '';
  dialogMessageOk.value = false;
  browseError.value = '';
  currentPath.value = '/';
  entries.value = [];
  step.value = 'browse';
  dialogOpen.value = true;
  void checkConnection(draft.id);
  void loadDirectory('/');
}

function handleDialogOpenChange(open: boolean): void {
  dialogOpen.value = open;
  if (!open) {
    form.value.password = '';
    dialogMessage.value = '';
  }
}

function connectionPayload(): WebDavConnectionSaveInput {
  return {
    ...(editingConnection.value && step.value === 'edit' ? { id: editingConnection.value.id } : {}),
    ...(form.value.label.trim() ? { label: form.value.label.trim() } : {}),
    baseUrl: form.value.baseUrl,
    username: form.value.username,
    ...(form.value.password ? { password: form.value.password } : {})
  };
}

async function testCurrentConnection(): Promise<boolean> {
  if (!form.value.baseUrl.trim()) {
    dialogMessageOk.value = false;
    dialogMessage.value = t('webdav.messages.enterUrlFirst');
    return false;
  }
  isTesting.value = true;
  dialogMessage.value = '';
  try {
    const result = await apiPost<WebDavTestResult>(
      '/api/webdav/test',
      t('webdav.messages.testRequest'),
      connectionPayload()
    );
    dialogMessageOk.value = result.ok;
    dialogMessage.value = result.message;
    if (result.ok) {
      lastTestedSignature.value = formSignature.value;
    }
    return result.ok;
  } catch (error) {
    dialogMessageOk.value = false;
    dialogMessage.value = apiErrorMessage(error, t('webdav.messages.testFailed'));
    return false;
  } finally {
    isTesting.value = false;
  }
}

async function saveAndBrowse(): Promise<void> {
  if (!form.value.baseUrl.trim()) {
    dialogMessageOk.value = false;
    dialogMessage.value = t('webdav.messages.enterUrlFirst');
    return;
  }
  const duplicate = findWebDavConnectionByEndpoint(props.persistedConnections, form.value.baseUrl, form.value.username);
  if (duplicate) {
    form.value.password = '';
    openBrowse(duplicate);
    dialogMessageOk.value = true;
    dialogMessage.value = t('webdav.messages.duplicateExists', { label: duplicate.label });
    return;
  }
  const ok = await testCurrentConnection();
  if (!ok) {
    return;
  }
  isSaving.value = true;
  try {
    const saved = await props.onSaveConnection(connectionPayload());
    form.value.password = '';
    activeConnection.value = saved;
    selectedRoots.value = saved.roots.map((root) => ({ ...root, roles: [...root.roles] }));
    step.value = 'browse';
    currentPath.value = '/';
    entries.value = [];
    dialogMessageOk.value = true;
    dialogMessage.value = t('webdav.messages.saved');
    void loadDirectory('/');
    void checkConnection(saved.id);
  } catch (error) {
    dialogMessageOk.value = false;
    dialogMessage.value = apiErrorMessage(error, t('webdav.messages.saveFailed'));
  } finally {
    isSaving.value = false;
  }
}

async function saveEdit(): Promise<void> {
  const connection = editingConnection.value;
  if (!connection) {
    return;
  }
  const changed =
    form.value.baseUrl.trim() !== connection.baseUrl ||
    form.value.username.trim() !== connection.username ||
    form.value.password.length > 0;
  if (changed && lastTestedSignature.value !== formSignature.value) {
    dialogMessageOk.value = false;
    dialogMessage.value = t('webdav.messages.testBeforeSave');
    return;
  }
  isSaving.value = true;
  try {
    const saved = await props.onSaveConnection({
      id: connection.id,
      ...(form.value.label.trim() ? { label: form.value.label.trim() } : {}),
      baseUrl: form.value.baseUrl,
      username: form.value.username,
      ...(form.value.password ? { password: form.value.password } : {})
    });
    form.value.password = '';
    editingConnection.value = saved;
    lastTestedSignature.value = '';
    step.value = 'pick';
    dialogMessageOk.value = true;
    dialogMessage.value = t('webdav.messages.saved');
    void checkConnection(saved.id);
  } catch (error) {
    dialogMessageOk.value = false;
    dialogMessage.value = apiErrorMessage(error, t('webdav.messages.saveFailed'));
  } finally {
    isSaving.value = false;
  }
}

async function loadDirectory(path: string): Promise<void> {
  const connection = activeConnection.value;
  if (!connection) {
    return;
  }
  const sequence = ++browseSequence;
  isBrowsing.value = true;
  browseError.value = '';
  try {
    const result = await apiPost<WebDavDirectoryListing>('/api/webdav/list', t('webdav.messages.listRequest'), {
      connectionId: connection.id,
      path
    });
    if (sequence !== browseSequence) {
      return;
    }
    currentPath.value = result.path;
    entries.value = result.entries;
  } catch (error) {
    if (sequence !== browseSequence) {
      return;
    }
    browseError.value = apiErrorMessage(error, t('webdav.messages.listFailed'));
  } finally {
    if (sequence === browseSequence) {
      isBrowsing.value = false;
    }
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

function completeBrowse(): void {
  const connection = activeConnection.value;
  if (!connection) {
    return;
  }
  props.onUpdateConnectionRoots(
    props.connections.map((item) =>
      item.id === connection.id
        ? {
            ...item,
            roots: selectedRoots.value.map((root) => ({ ...root, roles: [...root.roles] }))
          }
        : item
    )
  );
  dialogOpen.value = false;
  dialogMessage.value = '';
}

async function checkConnection(connectionId: string): Promise<void> {
  if (!props.persistedConnections.some((connection) => connection.id === connectionId)) {
    return;
  }
  const sequence = (statusSequence.get(connectionId) ?? 0) + 1;
  statusSequence.set(connectionId, sequence);
  const previousRoots = statusById.value[connectionId]?.roots ?? [];
  statusById.value = {
    ...statusById.value,
    [connectionId]: { status: 'checking', message: '', roots: previousRoots }
  };
  try {
    const status = await apiPost<WebDavConnectionStatusView>(
      '/api/webdav/preflight',
      t('webdav.messages.preflightRequest'),
      {
        connectionId
      }
    );
    if (
      statusSequence.get(connectionId) !== sequence ||
      !props.persistedConnections.some((connection) => connection.id === connectionId)
    ) {
      return;
    }
    statusById.value = {
      ...statusById.value,
      [connectionId]: { status: status.status, message: status.message, roots: status.roots }
    };
  } catch (error) {
    if (
      statusSequence.get(connectionId) !== sequence ||
      !props.persistedConnections.some((connection) => connection.id === connectionId)
    ) {
      return;
    }
    statusById.value = {
      ...statusById.value,
      [connectionId]: {
        status: 'unavailable',
        message: apiErrorMessage(error, t('webdav.messages.preflightFailed')),
        roots: []
      }
    };
  }
}

function requestRemove(connection: WebDavConnectionView): void {
  removingConnection.value = connection;
  removeError.value = '';
}

function closeRemoveDialog(): void {
  removingConnection.value = null;
  removeError.value = '';
}

async function confirmRemove(): Promise<void> {
  const connection = removingConnection.value;
  if (!connection) {
    return;
  }
  isRemoving.value = true;
  removeError.value = '';
  try {
    await props.onRemoveConnection(connection.id);
    if (activeConnection.value?.id === connection.id) {
      activeConnection.value = null;
      dialogOpen.value = false;
    }
    closeRemoveDialog();
  } catch (error) {
    removeError.value = apiErrorMessage(error, t('webdav.messages.deleteFailed'));
  } finally {
    isRemoving.value = false;
  }
}
</script>
