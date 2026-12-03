import type { AnkiProfileRole } from '@shared/types/ankiProfile.js';
import { hasTranslation, t } from '../../i18n/index.js';

export function ankiRoleLabel(role: AnkiProfileRole): string {
  const key = `anki.roles.${role}`;
  return hasTranslation(key) ? t(key) : role;
}
