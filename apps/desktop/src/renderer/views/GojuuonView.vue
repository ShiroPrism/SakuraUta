<template>
  <div class="flex h-full flex-col p-6">
    <PageHeader title="五十音图" subtitle="点击假名查看以该音开头的单词" />

    <div class="mt-6 flex flex-col gap-4">
      <MockBadge />
      <div class="grid grid-cols-5 gap-3 sm:grid-cols-[repeat(5,minmax(0,1fr))]">
        <KanaTile v-for="kana in kanaGrid" :key="kana" :kana="kana" @click="$emit('select-kana', kana)" />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import PageHeader from '../components/common/PageHeader.vue';
import KanaTile from '../components/gojuuon/KanaTile.vue';
import MockBadge from '../components/common/MockBadge.vue';

interface Props {
  kanaGrid: string[];
}

defineProps<Props>();

defineEmits<{
  'select-kana': [kana: string];
}>();
</script>
