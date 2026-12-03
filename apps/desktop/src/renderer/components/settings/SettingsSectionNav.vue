<template>
  <nav
    class="settings-section-nav flex h-fit shrink-0 flex-col gap-1 self-center"
    :aria-label="t('settings.nav.ariaLabel')"
  >
    <button
      v-for="section in SETTINGS_SECTIONS"
      :key="section.id"
      type="button"
      class="settings-section-nav__button group relative flex h-10 w-full cursor-pointer items-center gap-3 overflow-hidden rounded-lg border px-3 text-[13px] font-medium transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--ok-brand)]"
      :class="
        activeSection === section.id
          ? 'border-[var(--ok-brand-muted)] bg-[var(--ok-brand-subtle)] text-[var(--ok-brand-text)]'
          : 'border-transparent text-[var(--ok-text-secondary)] hover:bg-[var(--ok-surface-3)] hover:text-[var(--ok-text-primary)] active:bg-[var(--ok-surface-active)]'
      "
      :aria-current="activeSection === section.id ? 'true' : undefined"
      :aria-label="sectionAriaLabel(section)"
      :title="sectionAriaLabel(section)"
      @click="emit('select-section', section.id)"
    >
      <component :is="section.icon" :size="18" class="shrink-0" aria-hidden="true" />
      <span
        class="settings-section-nav__label overflow-hidden whitespace-nowrap"
        :class="
          activeSection === section.id
            ? 'text-[var(--ok-brand-text)]'
            : 'text-[var(--ok-text-secondary)] group-hover:text-[var(--ok-text-primary)]'
        "
        >{{ t(section.labelKey) }}</span
      >
      <span
        v-if="section.id === 'library' && libraryDirty"
        class="settings-section-nav__dot absolute top-1 right-1 size-1.5 rounded-full bg-[var(--ok-brand)] ring-2 ring-[var(--ok-surface-1)]"
        aria-hidden="true"
      />
    </button>
  </nav>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import { SETTINGS_SECTIONS, type SettingsSectionDefinition, type SettingsSectionId } from './settingsSections';

interface Props {
  activeSection: SettingsSectionId;
  libraryDirty: boolean;
}

const props = defineProps<Props>();
const emit = defineEmits<{
  'select-section': [section: SettingsSectionId];
}>();

const { t } = useI18n();

const sectionAriaLabel = (section: SettingsSectionDefinition): string => {
  const label = t(section.labelKey);
  return section.id === 'library' && props.libraryDirty ? t('settings.nav.unsavedAria', { label }) : label;
};
</script>

<style scoped>
.settings-section-nav {
  width: 184px;
  padding: 8px;
  border: 1px solid var(--ok-border);
  border-radius: 12px;
  background: var(--ok-surface-1);
}

.settings-section-nav__label {
  max-width: 128px;
}

@container (max-width: 900px) {
  .settings-section-nav {
    width: 48px;
    padding: 4px;
  }

  .settings-section-nav__button {
    justify-content: center;
    gap: 0;
    padding-inline: 0;
  }

  .settings-section-nav__label {
    display: none;
  }

  .settings-section-nav__dot {
    top: 4px;
    right: 4px;
  }
}
</style>
