<template>
  <Dialog :open="open" @update:open="handleOpenChange">
    <DialogScrollContent
      class="my-0 flex max-h-[calc(100vh-2rem)] min-h-0 flex-col overflow-hidden p-0 sm:max-w-[460px]"
      :aria-describedby="undefined"
    >
      <DialogHeader class="shrink-0 border-b border-[var(--ok-divider)] px-5 py-4 pr-14">
        <DialogTitle class="text-[var(--ok-text-primary)]">{{ t('playlists.dialogs.deleteTitle') }}</DialogTitle>
        <DialogDescription class="text-sm text-[var(--ok-text-muted)]">
          {{ t('playlists.dialogs.deleteDesc') }}
        </DialogDescription>
      </DialogHeader>

      <div class="space-y-3 px-5 py-4" data-delete-online-playlist-dialog-body>
        <p class="text-sm leading-6 text-[var(--ok-text-secondary)]">
          {{ t('playlists.dialogs.deleteConfirmBefore') }}
          <span class="font-semibold text-[var(--ok-text-primary)]">
            {{ t('playlists.dialogs.deleteConfirmName', { name: playlistName }) }}
          </span>
          {{ t('playlists.dialogs.deleteConfirmAfter') }}
        </p>
        <p v-if="error" class="text-xs leading-5 text-[var(--ok-danger)]" role="alert">{{ error }}</p>
      </div>

      <DialogFooter class="shrink-0 border-t border-[var(--ok-divider)] px-5 py-4 sm:flex-row sm:justify-end">
        <Button variant="secondary" size="sm" :disabled="isDeleting" @click="requestClose">
          {{ t('common.cancel') }}
        </Button>
        <Button
          variant="destructive"
          size="sm"
          :disabled="isDeleting"
          :aria-label="t('playlists.deletePlaylistAria', { name: playlistName })"
          @click="$emit('confirm')"
        >
          <Trash2 />
          {{ isDeleting ? t('playlists.deleting') : t('playlists.dialogs.deleteConfirmButton') }}
        </Button>
      </DialogFooter>
    </DialogScrollContent>
  </Dialog>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import { Trash2 } from '@lucide/vue';

const { t } = useI18n();
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogScrollContent, DialogTitle } from '../ui/dialog';
import { Button } from '../ui/button';

interface Props {
  open: boolean;
  playlistName: string;
  isDeleting: boolean;
  error: string;
}

const props = defineProps<Props>();

const emit = defineEmits<{
  'update:open': [value: boolean];
  confirm: [];
}>();

const requestClose = () => {
  if (!props.isDeleting) {
    emit('update:open', false);
  }
};

const handleOpenChange = (value: boolean) => {
  if (!value && props.isDeleting) {
    return;
  }
  emit('update:open', value);
};
</script>
