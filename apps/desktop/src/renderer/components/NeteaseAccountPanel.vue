<!-- 网易云账号「登录弹窗」的正文：账号状态 + 扫码 + 刷新 / 退出。
     账号歌单列表由登录弹窗在下方组合（`NeteaseAccountPlaylists.vue`），
     账号数据与登录动作留在同一个弹窗里。 -->
<template>
  <section class="min-w-0 overflow-hidden rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-1)]">
    <!-- 账号行：身份在左、动作在右；扫码进行中不再重复展示禁用的「连接账号」。 -->
    <div class="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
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
          class="flex size-9 shrink-0 items-center justify-center rounded-full bg-[var(--ok-surface-3)] text-[var(--ok-text-secondary)]"
          aria-hidden="true"
        >
          <Heart v-if="isLoggedIn" class="size-4" />
          <UserRound v-else class="size-4" />
        </span>

        <div class="min-w-0">
          <p class="truncate text-sm font-medium text-[var(--ok-text-primary)]">
            {{ isLoggedIn && status?.profile ? status.profile.nickname : '网易云账号' }}
          </p>
          <p class="mt-0.5 truncate text-xs text-[var(--ok-text-muted)]">
            <template v-if="isLoggedIn && status?.profile">
              <span
                v-if="vipLabel"
                class="mr-1.5 rounded-[4px] bg-[var(--ok-brand-subtle)] px-1.5 py-0.5 text-[11px] leading-none text-[var(--ok-brand-text)]"
              >
                {{ vipLabel }}
              </span>
              <span v-else class="text-[var(--ok-text-disabled)]">未开通会员</span>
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
        <Button v-else-if="!qr" variant="secondary" :disabled="qr !== null" @click="onStartLogin">
          <QrCode />
          {{ status?.status === 'stale' ? '重新连接' : '连接账号' }}
        </Button>
      </div>
    </div>

    <p
      v-if="error"
      class="border-t border-[var(--ok-divider)] px-4 py-2.5 text-xs text-[var(--ok-danger)]"
      role="alert"
    >
      {{ error }}
    </p>

    <!-- 扫码区：QR 是视觉锚点，右侧说明列撑满同一高度；不再套第二层卡片。 -->
    <div v-if="qr" class="border-t border-[var(--ok-divider)] px-4 py-4">
      <div class="flex flex-wrap items-stretch gap-4">
        <div
          class="shrink-0 self-start overflow-hidden rounded-[8px] bg-white p-2 ring-1 ring-[var(--ok-border)] [&_svg]:h-[160px] [&_svg]:w-[160px]"
          v-html="qr.svg"
        ></div>

        <div class="flex min-w-[220px] flex-1 flex-col">
          <p class="text-[15px] font-semibold leading-snug text-[var(--ok-text-primary)]">用网易云音乐 App 扫一扫</p>
          <p
            v-if="qrStatus"
            class="mt-2 flex items-center gap-1.5 text-[13px] leading-5"
            :class="qrStatus.class"
            role="status"
            aria-live="polite"
          >
            <component :is="qrStatus.icon" class="size-3.5 shrink-0" aria-hidden="true" />
            <span>{{ qrStatus.text }}</span>
          </p>
          <p class="mt-1 text-xs leading-5 text-[var(--ok-text-muted)]">扫码成功后会自动完成登录，无需输入密码。</p>

          <div class="mt-auto flex flex-wrap items-center gap-2 pt-4">
            <Button v-if="qr.state === 'expired'" variant="secondary" size="sm" @click="onStartLogin">
              <RefreshCw />
              刷新二维码
            </Button>
            <Button :variant="qr.state === 'expired' ? 'ghost' : 'secondary'" size="sm" @click="onCancelLogin">
              取消
            </Button>
          </div>
        </div>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { Check, Heart, LogOut, QrCode, RefreshCw, TriangleAlert, UserRound } from '@lucide/vue';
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

/**
 * 扫码状态的三态呈现：图标 + 文案 + 颜色三重编码（不靠颜色单独传义）。
 * 文案保持既有口径，只补图标与层级。
 */
const qrStatus = computed<{ icon: typeof QrCode; class: string; text: string } | null>(() => {
  if (!qr.value) {
    return null;
  }
  if (qr.value.state === 'scanned') {
    return {
      icon: Check,
      class: 'text-[var(--ok-brand-text)]',
      text: '已扫码，请在手机上确认登录'
    };
  }
  if (qr.value.state === 'expired') {
    return {
      icon: TriangleAlert,
      class: 'text-[var(--ok-danger)]',
      text: '二维码已过期，请刷新后重试'
    };
  }
  return {
    icon: QrCode,
    class: 'text-[var(--ok-text-secondary)]',
    text: '等待扫码…'
  };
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
