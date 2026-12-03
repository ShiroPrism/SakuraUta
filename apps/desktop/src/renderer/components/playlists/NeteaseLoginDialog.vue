<template>
  <Dialog :open="open" @update:open="$emit('update:open', $event)">
    <DialogScrollContent
      class="my-0 flex max-h-[calc(100vh-2rem)] min-h-0 flex-col overflow-hidden p-0 sm:max-w-[560px]"
      :aria-describedby="undefined"
    >
      <DialogHeader class="shrink-0 border-b border-[var(--ok-divider)] px-5 py-4 pr-14">
        <DialogTitle class="text-[var(--ok-text-primary)]">{{ t('playlists.dialogs.loginTitle') }}</DialogTitle>
        <DialogDescription class="text-sm text-[var(--ok-text-muted)]">
          {{ t('playlists.dialogs.loginDesc') }}
        </DialogDescription>
      </DialogHeader>

      <div
        class="ok-scroll min-h-0 flex-1 space-y-3 overflow-x-hidden overflow-y-auto px-5 py-4"
        data-netease-login-dialog-body
      >
        <NeteaseAccountPanel :account="account" />
        <NeteaseAccountPlaylists
          v-if="isLoggedIn && showAccountPlaylists"
          :account="account"
          @import-started="$emit('import-started')"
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
import { Dialog, DialogDescription, DialogHeader, DialogScrollContent, DialogTitle } from '../ui/dialog';

const { t } = useI18n();
import NeteaseAccountPanel from '../NeteaseAccountPanel.vue';
import NeteaseAccountPlaylists from './NeteaseAccountPlaylists.vue';
import OnlinePlaylistDialogProgress from './OnlinePlaylistDialogProgress.vue';
import type { NeteaseAccountController } from '../../composables/useNeteaseAccount.js';
import type { OnlineImportProgress } from '../../composables/useImport.js';

interface Props {
  open: boolean;
  account: NeteaseAccountController;
  onlineProgress: OnlineImportProgress | null;
  isRunning: boolean;
}

const props = defineProps<Props>();

defineEmits<{
  'update:open': [value: boolean];
  'import-started': [];
  cancel: [];
}>();

const isLoggedIn = computed(() => props.account.isLoggedIn.value);

// 扫码流程或账号面板自己的二维码展开时，先让登录动作占满视线；
// 歌单区随登录态稳定后出现，不在登录动作进行中重复堆叠。
const showAccountPlaylists = computed(() => isLoggedIn.value && props.account.qr.value === null);
</script>
