<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { FileDown } from '../../../ui/icons'
import type { NotePageLayout, PageLayoutMargins, PageLayoutProfile } from '../../../core/pageLayout'

const props = defineProps<{
  layout: NotePageLayout
  totalPages: number
  compiling: boolean
  exporting: boolean
  error?: string | null
}>()

const emit = defineEmits<{
  'update:layout': [next: NotePageLayout]
  'export-pdf': []
}>()

const { t } = useI18n()

function toggleEnabled() {
  emit('update:layout', { ...props.layout, enabled: !props.layout.enabled })
}

function setProfile(profile: PageLayoutProfile) {
  emit('update:layout', { ...props.layout, enabled: true, profile })
}

function setMargins(margins: PageLayoutMargins) {
  emit('update:layout', { ...props.layout, enabled: true, margins })
}
</script>

<template>
  <div class="page-layout-popover" role="dialog" :aria-label="t('app.pageLayout.popoverTitle')">
    <button
      type="button"
      class="page-layout-row"
      role="switch"
      :aria-checked="layout.enabled"
      data-page-layout-toggle
      @click="toggleEnabled"
    >
      <span>{{ t('app.pageLayout.enableSheet') }}</span>
      <span class="page-layout-switch" :class="{ 'is-on': layout.enabled }" />
    </button>

    <div class="page-layout-section">
      <div class="page-layout-label">{{ t('app.pageLayout.profileLabel') }}</div>
      <div class="page-layout-grid">
        <button
          v-for="prof in (['academic', 'brief', 'gost', 'tufte'] as const)"
          :key="prof"
          type="button"
          class="page-layout-option"
          :aria-pressed="layout.enabled && layout.profile === prof"
          :data-page-layout-profile="prof"
          @click="setProfile(prof)"
        >
          <span>{{ t(`app.pageLayout.profiles.${prof}`) }}</span>
          <span class="page-layout-option-detail">{{ t(`app.pageLayout.profileDetails.${prof}`) }}</span>
        </button>
      </div>
    </div>

    <div class="page-layout-section">
      <div class="page-layout-label">{{ t('app.pageLayout.marginsLabel') }}</div>
      <div class="page-layout-seg">
        <button
          v-for="m in (['narrow', 'normal', 'wide'] as const)"
          :key="m"
          type="button"
          class="page-layout-seg-btn"
          :aria-pressed="layout.margins === m"
          :data-page-layout-margin="m"
          @click="setMargins(m)"
        >
          {{ t(`app.pageLayout.margins.${m}`) }}
        </button>
      </div>
    </div>

    <div class="page-layout-footer">
      <span class="mono page-layout-pages">
        {{ layout.enabled ? (compiling ? '...' : t('app.pageLayout.pagesCount', { count: totalPages })) : 'A4' }}
      </span>
      <button
        type="button"
        class="nv-btn nv-btn--primary"
        :disabled="exporting || compiling"
        data-page-layout-export
        @click="emit('export-pdf')"
      >
        <FileDown class="tw:w-[14px] tw:h-[14px]" />
        <span>{{ t('app.pageLayout.exportPdf') }}</span>
      </button>
    </div>
    <p v-if="error" class="page-layout-error" role="alert">{{ error }}</p>
  </div>
</template>

<style scoped src="../../../styles/editor/page-layout-popover.css"></style>
