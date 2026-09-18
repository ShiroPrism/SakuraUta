<template>
  <div class="flex h-full flex-col p-4">
    <div class="flex max-w-2xl flex-col gap-6">
      <MockBadge />

      <section>
        <label class="mb-2 block text-sm font-medium text-[var(--ok-text-primary)]">选择平台</label>
        <div class="flex flex-wrap gap-2">
          <button
            v-for="platform in platforms"
            :key="platform.id"
            class="cursor-pointer rounded-lg border px-3 py-2 text-sm transition"
            :class="
              selectedPlatform === platform.id
                ? 'border-[var(--ok-chip-active-border)] bg-[var(--ok-chip-active-bg)] text-[var(--ok-text-primary)]'
                : 'border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] text-[var(--ok-text-secondary)] hover:bg-[var(--ok-control-hover)]'
            "
            @click="$emit('select-platform', platform.id)"
          >
            {{ platform.name }}
          </button>
        </div>
      </section>

      <section v-if="selectedPlatform">
        <label class="mb-2 block text-sm font-medium text-[var(--ok-text-primary)]">
          {{ currentPlatform?.name }} 歌单链接
        </label>
        <input
          type="text"
          :value="url"
          :placeholder="currentPlatform?.placeholder"
          class="w-full rounded-lg border border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] px-4 py-2 text-sm text-[var(--ok-text-primary)] placeholder:text-[var(--ok-text-muted)] focus:border-[var(--ok-brand-text)] focus:outline-none"
          @input="$emit('update:url', ($event.target as HTMLInputElement).value)"
        />
        <p class="mt-1 text-xs text-[var(--ok-text-muted)]">示例：{{ currentPlatform?.exampleUrl }}</p>
      </section>

      <button
        class="cursor-pointer rounded-lg bg-[var(--ok-brand)] px-4 py-2 text-sm font-medium text-[var(--ok-brand-foreground)] transition-colors hover:bg-[var(--ok-brand-hover)] active:bg-[var(--ok-brand-active)] disabled:cursor-not-allowed disabled:bg-[var(--ok-surface-3)] disabled:text-[var(--ok-text-disabled)]"
        :disabled="!url || isParsing"
        @click="$emit('parse')"
      >
        {{ isParsing ? '解析中...' : '解析并导入' }}
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import MockBadge from '../components/common/MockBadge.vue';
import type { ImportPlatform } from '../types/ui.js';

interface Props {
  platforms: ImportPlatform[];
  selectedPlatform: string;
  url: string;
  isParsing: boolean;
}

const props = defineProps<Props>();

defineEmits<{
  'select-platform': [platformId: string];
  'update:url': [value: string];
  parse: [];
}>();

const currentPlatform = computed(() => props.platforms.find((p) => p.id === props.selectedPlatform));
</script>
