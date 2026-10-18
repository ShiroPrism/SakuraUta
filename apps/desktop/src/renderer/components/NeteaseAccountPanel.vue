<!-- 网易云账号「登录弹窗」的正文：账号状态 + 扫码 + 刷新 / 退出。
     账号歌单列表由登录弹窗在下方组合（`NeteaseAccountPlaylists.vue`），
     账号数据与登录动作留在同一个弹窗里。 -->
<template>
  <section class="min-w-0 rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-1)] p-3.5">
    <div class="flex flex-wrap items-start justify-between gap-3">
      <div class="flex min-w-0 items-center gap-3">
        <img
          v-if="status?.status === 'loggedIn' && status.profile && !avatarFailed"
          :src="avatarSrc"
          alt=""
          class="size-9 shrink-0 rounded-full border border-[var(--ok-border)] object-cover"
          @error="avatarFailed = true"
        />
        <span
          v-else
          class="flex size-9 shrink-0 items-center justify-center rounded-full bg-[var(--ok-surface-3)] text-sm text-[var(--ok-text-secondary)]"
          aria-hidden="true"
        >
          <Heart v-if="isLoggedIn" class="size-4" />
          <UserRound v-else class="size-4" />
        </span>

        <div class="min-w-0">
          <p class="text-sm text-[var(--ok-text-primary)]">网易云账号</p>
          <p class="truncate text-xs text-[var(--ok-text-muted)]">
            <template v-if="isLoggedIn && status?.profile">
              {{ status.profile.nickname }}
              <span
                v-if="vipLabel"
                class="ml-1.5 rounded-[4px] bg-[var(--ok-brand-subtle)] px-1.5 py-0.5 text-[11px] leading-none text-[var(--ok-brand-text)]"
              >
                {{ vipLabel }}
              </span>
              <span v-else class="ml-1.5 text-[var(--ok-text-disabled)]">未开通会员</span>
            </template>
            <template v-else-if="status?.status === 'stale'">
              <span class="text-[var(--ok-danger)]">
                {{ status.detail ?? '登录态已失效，请重新登录' }}
              </span>
            </template>
            <template v-else>登录后可用自己的会员音源与个人歌单</template>
          </p>
        </div>
      </div>

      <div class="flex shrink-0 items-center gap-2">
        <template v-if="isLoggedIn">
          <Button variant="ghost" size="sm" :disabled="isLoadingStatus" @click="onRefreshStatus">
            <RefreshCw :class="{ 'animate-spin': isLoadingStatus }" />
            刷新
          </Button>
          <Button variant="ghost" size="sm" :disabled="isLoggingOut" @click="onLogout">
            <LogOut />
            退出
          </Button>
        </template>
        <Button v-else variant="secondary" :disabled="qr !== null" @click="onStartLogin">
          <QrCode />
          {{ status?.status === 'stale' ? '重新连接' : '连接账号' }}
        </Button>
      </div>
    </div>

    <p v-if="error" class="mt-2 text-xs text-[var(--ok-danger)]" role="alert">{{ error }}</p>

    <div
      v-if="qr"
      class="mt-3 flex min-w-0 flex-wrap items-start gap-4 rounded-[8px] border border-[var(--ok-border)] bg-[var(--ok-surface-2)] p-3"
    >
      <div
        class="shrink-0 overflow-hidden rounded-[6px] bg-white p-2 [&_svg]:h-[160px] [&_svg]:w-[160px]"
        v-html="qr.svg"
      ></div>
      <div class="min-w-[min(180px,100%)] flex-1">
        <p class="text-sm text-[var(--ok-text-primary)]">用网易云音乐 App 扫一扫</p>
        <p class="mt-1 text-xs text-[var(--ok-text-muted)]">
          <template v-if="qr.state === 'waiting'">等待扫码…</template>
          <template v-else-if="qr.state === 'scanned'">已扫码，请在手机上确认登录</template>
          <template v-else>二维码已过期，请刷新后重试</template>
        </p>
        <div class="mt-3 flex items-center gap-2">
          <Button v-if="qr.state === 'expired'" variant="secondary" size="sm" @click="onStartLogin">
            <RefreshCw />
            刷新二维码
          </Button>
          <Button variant="ghost" size="sm" @click="onCancelLogin">取消</Button>
        </div>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { Heart, LogOut, QrCode, RefreshCw, UserRound } from '@lucide/vue';
import type { NeteaseAuthStatusResponse } from '@shared/types/neteaseAuth.js';
import { Button } from './ui/button';
import type { NeteaseAccountController, NeteaseQrSession } from '../composables/useNeteaseAccount.js';

interface Props {
  account: NeteaseAccountController;
}

const props = defineProps<Props>();

const avatarFailed = ref(false);

// `account` 里的 ref 藏在对象属性中，Vue 模板不会替我们做深层解包；先显式投影成普通值。
// 模板只消费这些值，动作也统一转发，避免状态变化后仍渲染调用时的旧快照。
const status = computed<NeteaseAuthStatusResponse | null>(() => props.account.status.value);
const qr = computed<NeteaseQrSession | null>(() => props.account.qr.value);
const error = computed(() => props.account.error.value);
const isLoggedIn = computed(() => props.account.isLoggedIn.value);
const avatarSrc = computed(() => props.account.avatarSrc.value);
const isLoadingStatus = computed(() => props.account.isLoadingStatus.value);
const isLoggingOut = computed(() => props.account.isLoggingOut.value);

watch(avatarSrc, () => {
  avatarFailed.value = false;
});

const vipLabel = computed(() => {
  const vipType = status.value?.profile?.vipType ?? 0;
  if (vipType === 11) return '黑胶VIP';
  if (vipType === 21) return '黑胶SVIP';
  if (vipType > 0) return '会员';
  return '';
});

const onRefreshStatus = (): void => {
  void props.account.refreshStatus({ validate: true });
};

const onStartLogin = (): void => {
  void props.account.startLogin();
};

const onCancelLogin = (): void => {
  props.account.cancelLogin();
};

const onLogout = (): void => {
  void props.account.logoutAccount();
};
</script>
