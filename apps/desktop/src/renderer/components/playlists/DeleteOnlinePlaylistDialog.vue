<template>
  <Dialog :open="open" @update:open="handleOpenChange">
    <DialogScrollContent
      class="my-0 flex max-h-[calc(100vh-2rem)] min-h-0 flex-col overflow-hidden p-0 sm:max-w-[460px]"
      :aria-describedby="undefined"
    >
      <DialogHeader class="shrink-0 border-b border-[var(--ok-divider)] px-5 py-3.5 pr-14">
        <DialogTitle class="text-[var(--ok-text-primary)]">删除在线歌单</DialogTitle>
        <DialogDescription class="text-sm text-[var(--ok-text-muted)]">
          只移除在线歌单记录，已下载到本地的歌曲文件不会被删除。
        </DialogDescription>
      </DialogHeader>

      <div class="space-y-3 px-5 py-4" data-delete-online-playlist-dialog-body>
        <p class="text-sm leading-6 text-[var(--ok-text-secondary)]">
          确定删除
          <span class="font-semibold text-[var(--ok-text-primary)]">「{{ playlistName }}」</span>
          吗？仍被其他在线歌单引用的曲目与已下载曲目会保留。
        </p>
        <p v-if="error" class="text-xs leading-5 text-[var(--ok-danger)]" role="alert">{{ error }}</p>
      </div>

      <DialogFooter class="shrink-0 border-t border-[var(--ok-divider)] px-5 py-3 sm:flex-row sm:justify-end">
        <Button variant="secondary" size="sm" :disabled="isDeleting" @click="requestClose">取消</Button>
        <Button
          variant="destructive"
          size="sm"
          :disabled="isDeleting"
          :aria-label="`删除歌单 ${playlistName}`"
          @click="$emit('confirm')"
        >
          <Trash2 />
          {{ isDeleting ? '删除中…' : '删除歌单' }}
        </Button>
      </DialogFooter>
    </DialogScrollContent>
  </Dialog>
</template>

<script setup lang="ts">
import { Trash2 } from '@lucide/vue';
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
