<template>
  <header class="flex min-w-0 items-center gap-3">
    <div class="flex min-w-0 flex-1 items-baseline gap-3">
      <h1 class="shrink-0 whitespace-nowrap text-lg font-semibold text-[var(--ok-text-primary)]">在线歌单</h1>
      <p class="page-description min-w-0 flex-1 truncate text-xs leading-5 text-[var(--ok-text-muted)]">
        管理已导入的歌单，或连接网易云账号读取个人歌单。
      </p>
    </div>

    <div class="ml-auto flex shrink-0 items-center gap-2">
      <button
        type="button"
        class="inline-flex h-8 max-w-[160px] cursor-pointer items-center gap-2 rounded-lg border px-2.5 text-xs transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ok-brand)]"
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

      <Button size="sm" class="whitespace-nowrap" @click="$emit('open-import')">
        <Plus />
        添加在线歌单
      </Button>
    </div>
  </header>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { Heart, Plus, UserRound } from '@lucide/vue';
import { Button } from '../ui/button';
import type { NeteaseAccountState } from '../../composables/useOnlinePlaylistEntry.js';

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
    return props.accountState.profile?.nickname ? `网易云：${props.accountState.profile.nickname}` : '网易云账号';
  }
  return props.accountState.kind === 'stale' ? '网易云登录已失效' : '网易云：未登录';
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

@container (max-width: 620px) {
  .page-description {
    display: none;
  }
}

@container (max-width: 430px) {
  .account-label {
    display: none;
  }
}
</style>
