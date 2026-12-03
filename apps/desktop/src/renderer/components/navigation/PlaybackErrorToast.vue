<template>
  <div v-if="message" class="ok-error-toast" role="alert" aria-live="assertive" data-playback-error-toast>
    <div class="ok-error-toast__content">
      <CircleAlert :size="16" aria-hidden="true" />
      <span class="ok-error-toast__message">{{ message }}</span>
    </div>
    <button
      type="button"
      class="ok-error-toast__close"
      :aria-label="t('nav.dismissPlaybackError')"
      @click="emit('dismiss')"
    >
      <X :size="14" />
    </button>
  </div>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import { CircleAlert, X } from '@lucide/vue';

const { t } = useI18n();

interface Props {
  message: string;
}

defineProps<Props>();

const emit = defineEmits<{
  dismiss: [];
}>();
</script>

<style scoped>
.ok-error-toast {
  position: fixed;
  right: 16px;
  bottom: 96px;
  z-index: 60;
  display: flex;
  align-items: flex-start;
  gap: 10px;
  width: min(440px, calc(100vw - 32px));
  padding: 10px 10px 10px 12px;
  border: 1px solid var(--ok-danger);
  border-radius: 10px;
  background: var(--ok-surface-2);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.32);
  color: var(--ok-danger);
}

.ok-error-toast__content {
  display: flex;
  flex: 1;
  align-items: flex-start;
  gap: 8px;
  min-width: 0;
  padding-top: 1px;
  font-size: 13px;
  line-height: 1.5;
}

.ok-error-toast__content svg {
  flex-shrink: 0;
  margin-top: 1px;
}

.ok-error-toast__message {
  min-width: 0;
  overflow-wrap: anywhere;
}

.ok-error-toast__close {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  border: none;
  border-radius: 9999px;
  background: transparent;
  color: var(--ok-text-muted);
  cursor: pointer;
}

.ok-error-toast__close:hover {
  background: var(--ok-surface-3);
  color: var(--ok-text-primary);
}

.ok-error-toast__close:focus-visible {
  outline: 2px solid var(--ok-brand);
  outline-offset: 1px;
}

@media (prefers-reduced-motion: reduce) {
  .ok-error-toast__close {
    transition: none;
  }
}
</style>
