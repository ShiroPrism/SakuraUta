<template>
  <header class="flex min-w-0 items-center gap-3">
    <div class="flex min-w-0 flex-1 items-baseline gap-3">
      <h1 class="shrink-0 whitespace-nowrap text-lg font-semibold text-[var(--ok-text-primary)]">
        {{ t('playlists.pageTitle') }}
      </h1>
    </div>

    <div class="ml-auto flex shrink-0 items-center gap-2">
      <button
        type="button"
        class="inline-flex h-9 max-w-[180px] cursor-pointer items-center gap-2 rounded-full border px-3.5 text-sm transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ok-brand)]"
        :class="accountButtonClass"
        :aria-label="accountButtonLabel"
        :title="accountButtonLabel"
        @click="$emit('open-login')"
      >
        <UserRound v-if="accountState.kind !== 'loggedIn'" class="h-4 w-4 shrink-0" />
        <img
          v-else-if="avatarSrc && !avatarFailed"
          :src="avatarSrc"
          alt=""
          class="h-4 w-4 shrink-0 rounded-full object-cover"
          @error="avatarFailed = true"
        />
        <Heart v-else class="h-4 w-4 shrink-0" />
        <span class="account-label truncate">{{ accountButtonLabel }}</span>
      </button>

      <Button class="whitespace-nowrap" @click="$emit('open-import')">
        <Plus />
        {{ t('playlists.addOnlinePlaylist') }}
      </Button>
    </div>
  </header>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { Heart, Plus, UserRound } from '@lucide/vue';
import { Button } from '../ui/button';
import type { NeteaseAccountState } from '../../composables/useOnlinePlaylistEntry.js';

const { t } = useI18n();

interface Props {
  accountState: NeteaseAccountState;
  avatarSrc: string;
}

const props = defineProps<Props>();
const avatarFailed = ref(false);

// 账号切换 / 重新登录后给新头像一次加载机会，不把上一次的失败态带过去。
watch(
  () => props.avatarSrc,
  () => {
    avatarFailed.value = false;
  }
);

defineEmits<{
  /** 账号状态 chip：打开登录弹窗（登录态管理与账号歌单）。 */
  'open-login': [];
  /** 唯一品牌 CTA：打开导入弹窗（链接导入）。 */
  'open-import': [];
}>();

const accountButtonLabel = computed(() => {
  if (props.accountState.kind === 'loggedIn') {
    return props.accountState.profile?.nickname
      ? t('playlists.accountChip.connectedWithName', { name: props.accountState.profile.nickname })
      : t('playlists.accountChip.defaultName');
  }
  return props.accountState.kind === 'stale'
    ? t('playlists.accountChip.stale')
    : t('playlists.accountChip.disconnected');
});

const accountButtonClass = computed(() => {
  if (props.accountState.kind === 'stale') {
    return 'border-[var(--ok-danger)] bg-[var(--ok-surface-2)] text-[var(--ok-danger)] hover:bg-[var(--ok-surface-3)]';
  }
  if (props.accountState.kind === 'loggedIn') {
    return 'border-[var(--ok-brand-muted)] bg-[var(--ok-brand-subtle)] text-[var(--ok-brand-text)] hover:bg-[var(--ok-surface-2)]';
  }
  return 'border-[var(--ok-border)] bg-[var(--ok-surface-2)] text-[var(--ok-text-secondary)] hover:bg-[var(--ok-surface-3)] hover:text-[var(--ok-text-primary)]';
});
</script>

<style scoped>
/* The header lives inside a resizable content pane, so viewport breakpoints would
   misjudge the space actually available beside the 280px playlist rail. */
header {
  container-type: inline-size;
}

@container (max-width: 430px) {
  .account-label {
    display: none;
  }
}
</style>
