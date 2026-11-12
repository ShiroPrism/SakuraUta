import type { AnkiProfileRole } from '@shared/types/ankiProfile.js';

export const ANKI_ROLE_LABELS: Record<AnkiProfileRole, string> = {
  word: '单词',
  wordReading: '单词读音',
  sentence: '例句',
  sentenceReading: '例句注音',
  sentenceTranslation: '例句译文',
  sentenceAudio: '例句音频',
  wordAudio: '单词音频',
  image: '图片',
  notes: '补充说明'
};

export function ankiRoleLabel(role: AnkiProfileRole): string {
  return ANKI_ROLE_LABELS[role] ?? role;
}
