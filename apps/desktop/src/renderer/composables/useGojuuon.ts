import { ref } from 'vue';
import type { GojuuonWord } from '../types/ui.js';
import { GOJUUON_GRID, MOCK_GOJUUON_WORDS } from '../data/mockData.js';

export function useGojuuon() {
  const kanaGrid = ref<string[]>(GOJUUON_GRID);

  const getWordsByKana = (kana: string): GojuuonWord[] => {
    // PROTOTYPE-MOCK: In real implementation, fetch from API
    return MOCK_GOJUUON_WORDS[kana] ?? [];
  };

  return {
    kanaGrid,
    getWordsByKana
  };
}
