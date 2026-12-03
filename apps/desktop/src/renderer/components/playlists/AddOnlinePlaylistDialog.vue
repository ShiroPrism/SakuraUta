<template>
  <Dialog :open="open" @update:open="$emit('update:open', $event)">
    <DialogScrollContent
      class="my-0 flex max-h-[calc(100vh-2rem)] min-h-0 flex-col overflow-hidden p-0 sm:max-w-[760px]"
      :aria-describedby="undefined"
    >
      <DialogHeader class="shrink-0 border-b border-[var(--ok-divider)] px-5 py-4 pr-14">
        <DialogTitle class="text-[var(--ok-text-primary)]">{{ t('playlists.dialogs.addTitle') }}</DialogTitle>
        <DialogDescription class="text-sm text-[var(--ok-text-muted)]">
          {{ t('playlists.dialogs.addDesc') }}
        </DialogDescription>
      </DialogHeader>

      <div
        class="ok-scroll min-h-0 flex-1 space-y-3 overflow-x-hidden overflow-y-auto px-5 py-4"
        data-online-playlist-dialog-body
      >
        <!-- 未登录：不给整块账号面板，只给一句引导 —— 登录动作属于登录弹窗，本弹窗不重复承载。 -->
        <section
          v-if="!isLoggedIn"
          class="flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-2)] px-3.5 py-3"
        >
          <div class="flex min-w-0 items-center gap-3">
            <span
              class="flex size-9 shrink-0 items-center justify-center rounded-full bg-[var(--ok-surface-3)] text-[var(--ok-text-secondary)]"
              aria-hidden="true"
            >
              <UserRound class="size-4" />
            </span>
            <div class="min-w-0">
              <p class="text-sm text-[var(--ok-text-primary)]">{{ t('playlists.dialogs.connectSectionTitle') }}</p>
              <p class="truncate text-xs text-[var(--ok-text-muted)]">
                {{ t('playlists.dialogs.connectSectionDesc') }}
              </p>
            </div>
          </div>
          <Button variant="secondary" size="sm" @click="$emit('request-login')">
            <LogIn />
            {{ t('playlists.accountChip.connect') }}
          </Button>
        </section>

        <OnlinePlaylistLinkImport
          :url="url"
          :preview="preview"
          :progress="linkImportProgress"
          :error="linkError"
          :is-loading-preview="isLoadingPreview"
          :is-starting="isStarting"
          :is-running="isRunning"
          :request-started="requestStarted"
          @update:url="$emit('update:url', $event)"
          @submit="$emit('submit-link')"
        />

        <OnlinePlaylistDialogProgress
          v-if="isRunning && onlineProgress"
          :progress="onlineProgress"
          @cancel="$emit('cancel')"
        />
      </div>
    </DialogScrollContent>
  </Dialog>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { LogIn, UserRound } from '@lucide/vue';

const { t } = useI18n();
import { Dialog, DialogDescription, DialogHeader, DialogScrollContent, DialogTitle } from '../ui/dialog';
import { Button } from '../ui/button';
import OnlinePlaylistLinkImport from './OnlinePlaylistLinkImport.vue';
import OnlinePlaylistDialogProgress from './OnlinePlaylistDialogProgress.vue';
import type { NeteaseAccountController } from '../../composables/useNeteaseAccount.js';
import type { ImportPreview, OnlineImportProgress } from '../../composables/useImport.js';

interface Props {
  open: boolean;
  account: NeteaseAccountController;
  url: string;
  preview: ImportPreview | null;
  onlineProgress: OnlineImportProgress | null;
  linkError: string;
  isLoadingPreview: boolean;
  isStarting: boolean;
  isRunning: boolean;
  requestStarted: boolean;
}

const props = defineProps<Props>();

defineEmits<{
  'update:open': [value: boolean];
  'update:url': [value: string];
  'submit-link': [];
  'request-login': [];
  cancel: [];
}>();

const isLoggedIn = computed(() => props.account.isLoggedIn.value);

// 逐曲列表只活在“本次运行”里：重开弹窗时终态历史不能重新占据操作入口。
const linkImportProgress = computed(() => (props.isRunning ? props.onlineProgress : null));
</script>
