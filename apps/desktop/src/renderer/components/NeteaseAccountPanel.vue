<template>
  <section class="rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-1)] p-4">
    <!-- 头部：身份 + 动作。未登录 / 已登录 / 失效三态由 status 决定；本区块**不占品牌 CTA**。 -->
    <div class="flex flex-wrap items-start justify-between gap-3">
      <div class="flex min-w-0 items-center gap-3">
        <img
          v-if="isLoggedIn && status?.profile && !avatarFailed"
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
              <span class="text-[var(--ok-danger)]">{{ status.detail ?? '登录态已失效，请重新登录' }}</span>
            </template>
            <template v-else> 登录后可用自己的会员音源与个人歌单 </template>
          </p>
        </div>
      </div>

      <div class="flex shrink-0 items-center gap-2">
        <template v-if="isLoggedIn">
          <Button variant="ghost" size="sm" :disabled="isLoadingStatus" @click="refreshStatus({ validate: true })">
            <RefreshCw :class="{ 'animate-spin': isLoadingStatus }" />
            刷新
          </Button>
          <Button variant="ghost" size="sm" :disabled="isLoggingOut" @click="logoutAccount">
            <LogOut />
            退出
          </Button>
        </template>
        <Button v-else variant="secondary" :disabled="qr !== null" @click="startLogin">
          <QrCode />
          连接账号
        </Button>
      </div>
    </div>

    <p v-if="error" class="mt-2 text-xs text-[var(--ok-danger)]" role="alert">{{ error }}</p>

    <!-- 扫码区（未登录时点「连接账号」展开；关掉即停轮询） -->
    <div
      v-if="qr"
      class="mt-3 flex flex-wrap items-start gap-4 rounded-[8px] border border-[var(--ok-border)] bg-[var(--ok-surface-2)] p-3"
    >
      <!-- 二维码必须保持浅底（深色主题下反色会扫不出来）；SVG 由 main 生成。
           显式钉死显示尺寸：svg 放 flex 行里若既无 CSS 尺寸又（万一）无固有尺寸会塌成 0×0。 -->
      <div class="shrink-0 rounded-[6px] bg-white p-2 [&_svg]:h-[160px] [&_svg]:w-[160px]" v-html="qr.svg"></div>
      <div class="min-w-[180px] flex-1">
        <p class="text-sm text-[var(--ok-text-primary)]">用网易云音乐 App 扫一扫</p>
        <p class="mt-1 text-xs text-[var(--ok-text-muted)]">
          <template v-if="qr.state === 'waiting'">等待扫码…</template>
          <template v-else-if="qr.state === 'scanned'">已扫码，请在手机上确认登录</template>
          <template v-else>二维码已过期，请刷新后重试</template>
        </p>
        <div class="mt-3 flex items-center gap-2">
          <Button v-if="qr.state === 'expired'" variant="secondary" size="sm" @click="startLogin">
            <RefreshCw />
            刷新二维码
          </Button>
          <Button variant="ghost" size="sm" @click="cancelLogin">取消</Button>
        </div>
      </div>
    </div>

    <!-- 个人歌单（登录后）：导入 / 同步复用既有在线歌单体系；列表失败时给出重试入口。 -->
    <div v-if="isLoggedIn" class="mt-3 border-t border-[var(--ok-divider)] pt-3">
      <div class="mb-1.5 flex items-center justify-between gap-3">
        <h4 class="text-xs font-medium text-[var(--ok-text-secondary)]">我的歌单</h4>
        <span v-if="isLoadingPlaylists" class="text-xs text-[var(--ok-text-muted)]">加载中…</span>
      </div>

      <ul
        v-if="playlists && playlists.length > 0"
        class="ok-scroll max-h-[240px] divide-y divide-[var(--ok-divider)] overflow-y-auto"
      >
        <!-- 「我喜欢的音乐」置顶（平台语义的特殊歌单） -->
        <li class="flex items-center gap-3 py-2">
          <Heart class="size-4 shrink-0 text-[var(--ok-text-muted)]" aria-hidden="true" />
          <div class="min-w-0 flex-1">
            <p class="truncate text-[13px] text-[var(--ok-text-primary)]">我喜欢的音乐</p>
            <p class="text-xs text-[var(--ok-text-muted)]">红心单曲 · 同步后进入本地搜索语料</p>
          </div>
          <Button variant="secondary" size="sm" :disabled="importingId !== null" @click="onImportLiked">
            <LoaderCircle v-if="importingId === 'liked'" class="animate-spin" />
            <Download v-else />
            {{ liked?.imported ? '同步' : '导入' }}
          </Button>
        </li>

        <li v-for="item in playlists" :key="item.id" class="flex items-center gap-3 py-2">
          <Music2 class="size-4 shrink-0 text-[var(--ok-text-muted)]" aria-hidden="true" />
          <div class="min-w-0 flex-1">
            <p class="truncate text-[13px] text-[var(--ok-text-primary)]">{{ item.name }}</p>
            <p class="text-xs tabular-nums text-[var(--ok-text-muted)]">
              {{ item.subscribed ? '收藏' : '创建' }} · {{ item.trackCount }} 首
              <span v-if="item.imported" class="ml-1 text-[var(--ok-brand-text)]">· 已导入</span>
            </p>
          </div>
          <Button variant="secondary" size="sm" :disabled="importingId !== null" @click="onImportPlaylist(item)">
            <LoaderCircle v-if="importingId === item.id" class="animate-spin" />
            <Download v-else />
            {{ item.imported ? '同步' : '导入' }}
          </Button>
        </li>
      </ul>

      <p v-else-if="!isLoadingPlaylists" class="py-1 text-xs text-[var(--ok-text-muted)]">
        暂未读取到歌单（可点右上角「刷新」重试）。
      </p>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { Download, Heart, LoaderCircle, LogOut, Music2, QrCode, RefreshCw, UserRound } from '@lucide/vue';

import type { NeteaseAccountPlaylist } from '@shared/types/neteaseAuth.js';

import { Button } from './ui/button';
import { useNeteaseAccount } from '../composables/useNeteaseAccount.js';

const emit = defineEmits<{
  /** 账号侧发起了导入 / 同步（父级据此开始拉 /api/import/status 进度）。 */
  importStarted: [];
}>();

const account = useNeteaseAccount();
const {
  status,
  playlists,
  liked,
  qr,
  error,
  isLoggedIn,
  avatarSrc,
  isLoadingStatus,
  isLoadingPlaylists,
  isLoggingOut,
  importingId,
  refreshStatus,
  startLogin,
  cancelLogin,
  logoutAccount,
  startPlaylistImport,
  startLikedImport,
  dispose
} = account;

/** 头像加载失败（无头像 / 网络）：回落占位，不再重试。 */
const avatarFailed = ref(false);

/** 会员角标（vipType 原值映射；0/缺省 = 未开通）。 */
const vipLabel = computed(() => {
  const vipType = status.value?.profile?.vipType ?? 0;
  if (vipType === 11) return '黑胶VIP';
  if (vipType === 21) return '黑胶SVIP';
  if (vipType > 0) return '会员';
  return '';
});

const onImportPlaylist = async (item: NeteaseAccountPlaylist): Promise<void> => {
  if (await startPlaylistImport(item)) {
    emit('importStarted');
  }
};

const onImportLiked = async (): Promise<void> => {
  if (await startLikedImport()) {
    emit('importStarted');
  }
};

onMounted(() => {
  // 纯本地快照（零网络）；网络校验走「刷新」。
  void refreshStatus();
});

onBeforeUnmount(() => {
  dispose();
});
</script>
