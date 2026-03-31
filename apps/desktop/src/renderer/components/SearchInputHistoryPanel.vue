<template>
  <div class="mb-[14px] flex gap-[10px]">
    <input
      :value="searchQuery"
      type="text"
      class="flex-1 rounded-[10px] border-none bg-white/95 px-4 py-[13px] text-base outline-none focus:shadow-[0_0_0_3px_rgba(148,163,255,0.45)]"
      placeholder="输入日语或罗马音... (例如：食べる, taberu)"
      @input="onSearchInput"
      @keyup.enter="handleSearch"
      :disabled="isSearchLocked"
    />
    <button
      class="min-w-[88px] cursor-pointer rounded-[10px] border-none bg-white px-[18px] py-3 text-lg font-semibold transition duration-200 ease-out hover:-translate-y-px hover:shadow-[0_6px_20px_rgba(20,25,54,0.28)] disabled:cursor-not-allowed disabled:opacity-60"
      @click="handleSearch"
      :disabled="isSearching || isSearchLocked"
    >
      {{ isSearching ? '搜索中...' : '搜索' }}
    </button>
  </div>

  <div v-if="searchHistory.length > 0" class="mb-3 rounded-[10px] bg-white/65 px-3 py-2">
    <div class="mb-1 flex items-center justify-between text-xs text-[#5a6586]">
      <span>搜索历史</span>
      <button class="cursor-pointer text-[#516ad8]" @click="clearSearchHistory">清空</button>
    </div>
    <div class="flex flex-wrap gap-2">
      <button
        v-for="(item, index) in searchHistory"
        :key="`${item}-${index}`"
        class="cursor-pointer rounded-full border border-[#d7deef] bg-white px-3 py-1 text-xs text-[#45506f]"
        @click="runSearchFromHistory(item)"
        :disabled="isSearchLocked"
      >
        {{ item }}
      </button>
    </div>
  </div>

  <div
    v-if="isSearchLocked"
    class="mb-3 rounded-[10px] border border-[rgba(255,210,114,0.4)] bg-[rgba(255,199,72,0.16)] px-3 py-[10px] text-[#ffe8bd]"
  >
    正在重建索引，暂不可搜索。
  </div>
</template>

<script setup lang="ts">
interface Props {
  searchQuery: string;
  isSearching: boolean;
  isSearchLocked: boolean;
  searchHistory: string[];
  onSearchInput: (event: Event) => void;
  handleSearch: () => void | Promise<void>;
  clearSearchHistory: () => void;
  runSearchFromHistory: (word: string) => void | Promise<void>;
}

defineProps<Props>();
</script>
