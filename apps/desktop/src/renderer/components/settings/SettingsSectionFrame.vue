<template>
  <section class="flex h-full min-h-0 flex-col" :aria-label="title">
    <header class="shrink-0 pb-4">
      <h2 class="text-[18px] font-semibold text-[var(--ok-text-primary)]">{{ title }}</h2>
      <p v-if="description" class="mt-1 text-[13px] leading-relaxed text-[var(--ok-text-muted)]">
        {{ description }}
      </p>
    </header>

    <div class="ok-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain" data-settings-section-scroll>
      <div class="space-y-6 pb-1 pr-1">
        <slot />
      </div>
    </div>

    <footer v-if="$slots.footer" class="shrink-0 pt-4">
      <slot name="footer" />
    </footer>
  </section>
</template>

<script setup lang="ts">
interface Props {
  title: string;
  description?: string;
}

defineProps<Props>();
defineSlots<{
  default: () => unknown;
  footer?: () => unknown;
}>();
</script>
