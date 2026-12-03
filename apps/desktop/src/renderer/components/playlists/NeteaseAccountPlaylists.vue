<!-- 登录弹窗里的「账号歌单」区块（ADR-0045 / ADR-0046）：已登录时列出「我的歌单」与「我喜欢的音乐」，
     导入 / 同步直接落到同一条在线导入链路（`/api/netease-auth/import` 或既有同步端点）。
     未登录时本组件不渲染 —— 登录动作与账号数据属于同一个弹窗，不做成这里的分支。 -->
<template>
  <section class="min-w-0 rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-1)] p-3.5">
    <div class="mb-1.5 flex items-center justify-between gap-3">
      <h3 class="text-sm font-semibold text-[var(--ok-text-primary)]">{{ t('playlists.accountPlaylists.title') }}</h3>
      <span v-if="isLoadingPlaylists" class="text-xs text-[var(--ok-text-muted)]">{{ t('common.loading') }}</span>
    </div>

    <ul
      v-if="playlists && playlists.length > 0"
      class="ok-scroll max-h-[240px] divide-y divide-[var(--ok-divider)] overflow-y-auto"
    >
      <li class="flex items-center gap-3 py-2">
        <Heart class="size-4 shrink-0 text-[var(--ok-text-muted)]" aria-hidden="true" />
        <div class="min-w-0 flex-1">
          <p class="truncate text-[13px] text-[var(--ok-text-primary)]">
            {{ t('playlists.accountPlaylists.likedTitle') }}
          </p>
          <p class="text-xs text-[var(--ok-text-muted)]">{{ t('playlists.accountPlaylists.likedSubtitle') }}</p>
        </div>
        <Button variant="secondary" size="sm" :disabled="importingId !== null" @click="onImportLiked">
          <LoaderCircle v-if="importingId === 'liked'" class="animate-spin" />
          <Download v-else />
          {{ liked?.imported ? t('playlists.syncAction') : t('playlists.linkImport.importButton') }}
        </Button>
      </li>

      <li v-for="item in playlists" :key="item.id" class="flex items-center gap-3 py-2">
        <Music2 class="size-4 shrink-0 text-[var(--ok-text-muted)]" aria-hidden="true" />
        <div class="min-w-0 flex-1">
          <p class="truncate text-[13px] text-[var(--ok-text-primary)]">{{ item.name }}</p>
          <p class="text-xs tabular-nums text-[var(--ok-text-muted)]">
            {{ item.subscribed ? t('playlists.accountPlaylists.subscribed') : t('playlists.accountPlaylists.created') }}
            · {{ t('playlists.accountPlaylists.trackCount', { count: item.trackCount }) }}
            <span v-if="item.imported" class="ml-1 text-[var(--ok-brand-text)]">
              {{ t('playlists.accountPlaylists.importedTag') }}
            </span>
          </p>
        </div>
        <Button variant="secondary" size="sm" :disabled="importingId !== null" @click="onImportPlaylist(item)">
          <LoaderCircle v-if="importingId === item.id" class="animate-spin" />
          <Download v-else />
          {{ item.imported ? t('playlists.syncAction') : t('playlists.linkImport.importButton') }}
        </Button>
      </li>
    </ul>

    <p v-else-if="!isLoadingPlaylists" class="py-1 text-xs text-[var(--ok-text-muted)]">
      {{ t('playlists.accountPlaylists.empty') }}
    </p>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { Download, Heart, LoaderCircle, Music2 } from '@lucide/vue';

const { t } = useI18n();
import type { NeteaseAccountPlaylist, NeteaseAuthPlaylistsResponse } from '@shared/types/neteaseAuth.js';
import { Button } from '../ui/button';
import type { NeteaseAccountController } from '../../composables/useNeteaseAccount.js';

interface Props {
  account: NeteaseAccountController;
}

const props = defineProps<Props>();

const emit = defineEmits<{
  importStarted: [];
}>();

// 与 `NeteaseAccountPanel` 同一条纪律：嵌套 ref 不会被模板自动解包，必须显式投影。
const playlists = computed<NeteaseAccountPlaylist[] | null>(() => props.account.playlists.value);
const liked = computed<NeteaseAuthPlaylistsResponse['liked'] | null>(() => props.account.liked.value);
const isLoadingPlaylists = computed(() => props.account.isLoadingPlaylists.value);
const importingId = computed(() => props.account.importingId.value);

const onImportPlaylist = async (item: NeteaseAccountPlaylist): Promise<void> => {
  if (await props.account.startPlaylistImport(item)) {
    emit('importStarted');
  }
};

const onImportLiked = async (): Promise<void> => {
  if (await props.account.startLikedImport()) {
    emit('importStarted');
  }
};
</script>
