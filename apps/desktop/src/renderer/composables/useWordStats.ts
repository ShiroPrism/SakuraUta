import { ref, computed } from 'vue';
import type { WordStat } from '../types/ui.js';
import { MOCK_WORD_STATS } from '../data/mockData.js';

export function useWordStats() {
  const scope = ref<'library' | 'playlist'>('library');
  const stats = ref<WordStat[]>([...MOCK_WORD_STATS]);

  const sortedStats = computed(() => {
    return [...stats.value].sort((a, b) => b.count - a.count);
  });

  const setScope = (newScope: 'library' | 'playlist') => {
    scope.value = newScope;
    // PROTOTYPE-MOCK: In real implementation, fetch from API based on scope
    stats.value = [...MOCK_WORD_STATS];
  };

  return {
    scope,
    stats: sortedStats,
    setScope
  };
}
