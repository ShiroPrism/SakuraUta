<template>
  <Dialog :open="open" @update:open="handleOpenChange">
    <DialogScrollContent
      class="my-0 flex max-h-[calc(100vh-2rem)] min-h-0 flex-col gap-0 overflow-hidden p-0 sm:max-w-[420px]"
    >
      <DialogHeader class="shrink-0 border-b border-[var(--ok-divider)] px-5 pb-4 pr-12 pt-5 text-left">
        <div class="flex items-start gap-3">
          <span
            class="grid size-8 shrink-0 place-items-center rounded-[9px] bg-[color-mix(in_srgb,var(--ok-danger)_10%,transparent)] text-[var(--ok-danger)]"
            aria-hidden="true"
          >
            <Trash2 class="size-4" />
          </span>
          <div class="min-w-0">
            <DialogTitle class="text-[15px] font-semibold leading-6 text-[var(--ok-text-primary)]">
              删除本地词典
            </DialogTitle>
            <DialogDescription class="mt-0.5 text-xs leading-5 text-[var(--ok-text-muted)]">
              只删除本地词典文件，不会删除曲库、索引或已生成的分词结果。
            </DialogDescription>
          </div>
        </div>
      </DialogHeader>

      <div class="space-y-3 px-5 py-4">
        <p class="text-sm leading-6 text-[var(--ok-text-secondary)]">
          确定删除<span class="font-semibold text-[var(--ok-text-primary)]">「{{ dictionaryLabel }}」</span>吗？
        </p>

        <div
          v-if="isEffective"
          class="flex gap-2.5 rounded-[8px] border border-[color-mix(in_srgb,var(--ok-danger)_28%,var(--ok-border))] bg-[color-mix(in_srgb,var(--ok-danger)_7%,var(--ok-surface-2))] p-3"
        >
          <TriangleAlert class="mt-0.5 size-3.5 shrink-0 text-[var(--ok-danger)]" aria-hidden="true" />
          <div class="min-w-0 space-y-1">
            <p class="text-xs font-medium leading-5 text-[var(--ok-text-primary)]">{{ effectiveTitle }}</p>
            <p class="text-xs leading-5 text-[var(--ok-text-secondary)]">{{ effectiveBody }}</p>
          </div>
        </div>
        <p v-else class="text-xs leading-5 text-[var(--ok-text-muted)]">{{ idleBody }}</p>

        <p v-if="error" class="text-xs leading-5 text-[var(--ok-danger)]" role="alert">{{ error }}</p>
      </div>

      <DialogFooter class="shrink-0 border-t border-[var(--ok-divider)] px-5 py-3.5 sm:flex-row sm:justify-end">
        <Button variant="secondary" size="sm" :disabled="isRemoving" @click="requestClose">取消</Button>
        <Button
          variant="destructive"
          size="sm"
          :disabled="isRemoving"
          :aria-label="`删除词典 ${dictionaryLabel}`"
          @click="$emit('confirm')"
        >
          <Trash2 class="size-3.5" />
          {{ isRemoving ? '删除中…' : '删除词典' }}
        </Button>
      </DialogFooter>
    </DialogScrollContent>
  </Dialog>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { Trash2, TriangleAlert } from '@lucide/vue';
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogScrollContent, DialogTitle } from './ui/dialog';
import { Button } from './ui/button';

interface Props {
  open: boolean;
  dictionaryLabel: string;
  isEffective: boolean;
  language: 'ja' | 'ko' | 'zh';
  isRemoving: boolean;
  error: string;
}

const props = defineProps<Props>();

const effectiveTitle = computed(() => {
  if (props.language === 'zh') {
    return '这是当前索引正在使用的中文词典';
  }
  if (props.language === 'ko') {
    return '这是当前生效的韩语词典';
  }
  return '这是当前索引正在使用的日语词典';
});

const effectiveBody = computed(() => {
  if (props.language === 'zh') {
    return '删除后中文词汇搜索仍可命中已生成的 token，但新入库歌词不再生成中文分词。';
  }
  if (props.language === 'ko') {
    return '删除后韩语词汇搜索仍可命中已生成的 token，但新入库歌词不再生成韩语分词。';
  }
  return '删除后分词、注音与罗马音会降级，直到重新下载；已有分词结果保留，不需要重建。';
});

const idleBody = computed(() =>
  props.language === 'ja' ? '需要时可以重新下载。' : '已生成的中/韩分词结果保留，仍可被搜索；需要时可以重新下载。'
);

const emit = defineEmits<{
  'update:open': [value: boolean];
  confirm: [];
}>();

const requestClose = () => {
  if (!props.isRemoving) {
    emit('update:open', false);
  }
};

const handleOpenChange = (value: boolean) => {
  if (!value && props.isRemoving) {
    return;
  }
  emit('update:open', value);
};
</script>
