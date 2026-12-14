<script setup lang="ts">
import { computed, h, markRaw, nextTick, ref, watch, type Component } from 'vue'
import { useI18n } from 'vue-i18n'
import { storeToRefs } from 'pinia'
import {
  Calendar,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Hash,
  Link2,
  MoreHorizontal,
  Palette,
  Plus,
  SlidersHorizontal,
  Tag,
  Tags,
  Trash2,
  Type,
  X,
} from '../../ui/icons'
import NvCheckbox from '../../ui/primitives/NvCheckbox.vue'
import NvDatePicker from '../../ui/primitives/NvDatePicker.vue'
import NvNoteIcon from '../../ui/primitives/NvNoteIcon.vue'
import NvPopupMenu from '../../ui/primitives/NvPopupMenu.vue'
import NvSelect from '../../ui/primitives/NvSelect.vue'
import PropertySuggestInput from './PropertySuggestInput.vue'
import type { NvMenuItemDef } from '../../ui/primitives/menu-types'
import { useNoteStore } from '../../stores/note'
import { useTreeStore } from '../../stores/tree'
import { useUiStore } from '../../stores/ui'
import { useWorkspaceStore } from '../../stores/workspace'
import type { WorkspacePropertyFacet } from '../../types/search'
import type {
  NoteCustomProperty,
  NoteCustomPropertyType,
  NoteCustomPropertyValue,
  NoteDocument,
  NoteProperties,
  NotePropertyHue,
  NoteStatus,
  NoteType,
} from '../../types/note'

const props = withDefaults(defineProps<{
  note: NoteDocument
  readonly?: boolean
}>(), {
  readonly: false,
})

const emit = defineEmits<{
  'open-note': [noteId: string]
}>()

const { t } = useI18n()
const noteStore = useNoteStore()
const treeStore = useTreeStore()
const uiStore = useUiStore()
const workspaceStore = useWorkspaceStore()
const { notePropertiesCollapsed } = storeToRefs(uiStore)
const facets = ref<WorkspacePropertyFacet[]>([])
const facetsLoading = ref(false)
let facetsToken = 0

watch(() => workspaceStore.backend, () => {
  facetsToken += 1
  facets.value = []
  facetsLoading.value = false
})

async function loadFacets() {
  const backend = workspaceStore.backend
  const fn = backend?.listWorkspacePropertyFacets
  if (typeof fn !== 'function' || facetsLoading.value) return
  const token = ++facetsToken
  facetsLoading.value = true
  try {
    const result = await fn.call(backend)
    if (token === facetsToken) {
      facets.value = result
    }
  } catch {
    // Non-fatal: autocomplete simply falls back to empty suggestions
  } finally {
    if (token === facetsToken) {
      facetsLoading.value = false
    }
  }
}

const facetKeys = computed(() => facets.value.map(f => f.key))

function facetValuesForKey(key: string): string[] {
  const lower = key.trim().toLowerCase()
  if (!lower) return []
  return facets.value.find(f => f.key.toLowerCase() === lower)?.values ?? []
}

const HUE_LIST: NotePropertyHue[] = ['rose', 'amber', 'sage', 'mist', 'plum']
const PROPERTY_TYPES: NoteCustomPropertyType[] = ['text', 'number', 'date', 'checkbox', 'multi_select', 'note_link']

const HUE_VAR: Record<NotePropertyHue, string> = {
  rose: 'var(--hue-rose)',
  amber: 'var(--hue-amber)',
  sage: 'var(--hue-sage)',
  mist: 'var(--hue-mist)',
  plum: 'var(--hue-plum)',
}

function makeSwatchIcon(colorVar: string | null): Component {
  return markRaw({
    render() {
      return h(
        'span',
        {
          style: {
            width: '14px',
            height: '14px',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
          },
          'aria-hidden': 'true',
        },
        [
          h('span', {
            style: colorVar
              ? {
                  width: '10px',
                  height: '10px',
                  borderRadius: '999px',
                  backgroundColor: colorVar,
                  border: '1px solid color-mix(in oklab, var(--text-primary) 18%, transparent)',
                }
              : {
                  width: '10px',
                  height: '10px',
                  borderRadius: '999px',
                  border: '1.25px dashed var(--text-muted)',
                },
          }),
        ],
      )
    },
  })
}

const HUE_SWATCH_NONE = makeSwatchIcon(null)
const HUE_SWATCH_ICONS: Record<NotePropertyHue, Component> = {
  rose: makeSwatchIcon(HUE_VAR.rose),
  amber: makeSwatchIcon(HUE_VAR.amber),
  sage: makeSwatchIcon(HUE_VAR.sage),
  mist: makeSwatchIcon(HUE_VAR.mist),
  plum: makeSwatchIcon(HUE_VAR.plum),
}

const addingOpen = ref(false)
const newKey = ref('')
const newType = ref<NoteCustomPropertyType>('text')
const newValue = ref('')

watch(newType, () => {
  newValue.value = ''
})
const newKeyInputRef = ref<{ focus: () => void } | null>(null)
const tagInput = ref('')
const multiInputs = ref<Record<string, string>>({})

watch(() => props.note.id, () => {
  cancelAddForm()
  tagInput.value = ''
  multiInputs.value = {}
})

const properties = computed<NoteProperties>(() => props.note.properties ?? {
  type: null,
  tags: [],
  date: null,
  status: null,
})

const customProperties = computed<NoteCustomProperty[]>(() => properties.value.custom ?? [])
const hasType = computed(() => Boolean(properties.value.type))
const hasStatus = computed(() => Boolean(properties.value.status && properties.value.status !== 'none'))
const hasDate = computed(() => Boolean(properties.value.date))
const hasTags = computed(() => properties.value.tags.length > 0)

const totalCount = computed(() => {
  let count = customProperties.value.length
  if (hasType.value) count += 1
  if (hasStatus.value) count += 1
  if (hasDate.value) count += 1
  if (hasTags.value) count += 1
  return count
})

const isEmpty = computed(() => totalCount.value === 0)

const typeOptions = computed(() => [
  { value: '', label: t('workspace.rightPanel.properties.typeNone') },
  { value: 'note', label: t('workspace.rightPanel.properties.types.note') },
  { value: 'task', label: t('workspace.rightPanel.properties.types.task') },
  { value: 'idea', label: t('workspace.rightPanel.properties.types.idea') },
  { value: 'meeting', label: t('workspace.rightPanel.properties.types.meeting') },
  { value: 'project', label: t('workspace.rightPanel.properties.types.project') },
  { value: 'research', label: t('workspace.rightPanel.properties.types.research') },
])

const statusOptions = computed(() => [
  { value: 'none', label: t('workspace.rightPanel.properties.statuses.none') },
  { value: 'draft', label: t('workspace.rightPanel.properties.statuses.draft') },
  { value: 'active', label: t('workspace.rightPanel.properties.statuses.active') },
  { value: 'waiting', label: t('workspace.rightPanel.properties.statuses.waiting') },
  { value: 'done', label: t('workspace.rightPanel.properties.statuses.done') },
])

const customTypeOptions = computed(() => PROPERTY_TYPES.map(type => ({
  value: type,
  label: t(`workspace.noteProperties.types.${type}`),
})))

const noteLinkOptions = computed(() => {
  const list = Array.from(treeStore.noteById?.values() ?? [])
  return list
    .filter(meta => meta.id !== props.note.id)
    .sort((a, b) => (a.title || '').localeCompare(b.title || ''))
    .map(meta => ({
      value: meta.id,
      label: meta.title || t('workspace.untitledNote'),
    }))
})

function typeIcon(type: NoteCustomPropertyType) {
  switch (type) {
    case 'number': return Hash
    case 'date': return Calendar
    case 'checkbox': return CheckSquare
    case 'multi_select': return Tags
    case 'note_link': return Link2
    default: return Type
  }
}

function createPropId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `prop-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

function convertValueForType(type: NoteCustomPropertyType, raw: unknown): NoteCustomPropertyValue {
  switch (type) {
    case 'text':
      if (Array.isArray(raw)) return raw.join(', ')
      if (typeof raw === 'boolean') return raw ? 'true' : ''
      return raw == null ? '' : String(raw)
    case 'number': {
      if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null
      if (typeof raw === 'string' && raw.trim()) {
        const parsed = Number(raw)
        return Number.isFinite(parsed) ? parsed : null
      }
      return null
    }
    case 'date':
      return typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.trim()) ? raw.trim() : null
    case 'checkbox':
      return Boolean(raw)
    case 'multi_select':
      if (Array.isArray(raw)) return raw.map(v => String(v).trim()).filter(Boolean)
      if (typeof raw === 'string' && raw.trim()) return raw.split(',').map(s => s.trim()).filter(Boolean)
      return []
    case 'note_link':
      return typeof raw === 'string' && treeStore.noteById?.has(raw.trim()) ? raw.trim() : null
  }
}

function updateCustomList(next: NoteCustomProperty[]) {
  noteStore.setPropertiesPatch({ custom: next })
}

function updateCustomItem(id: string, patch: Partial<NoteCustomProperty>) {
  const next = customProperties.value.map(item => (item.id === id ? { ...item, ...patch } : item))
  updateCustomList(next)
}

function renameCustomKey(item: NoteCustomProperty, event: Event) {
  const el = event.target as HTMLInputElement
  const trimmed = el.value.trim()
  if (!trimmed) {
    el.value = item.key
    return
  }
  if (trimmed === item.key) return
  updateCustomItem(item.id, { key: trimmed })
}

function changeCustomType(item: NoteCustomProperty, nextType: NoteCustomPropertyType) {
  if (item.type === nextType) return
  updateCustomItem(item.id, {
    type: nextType,
    value: convertValueForType(nextType, item.value),
  })
}

function setCustomHue(item: NoteCustomProperty, hue: NotePropertyHue | null) {
  updateCustomItem(item.id, { hue })
}

function removeCustomProperty(id: string) {
  updateCustomList(customProperties.value.filter(item => item.id !== id))
}

function addMultiSelectChip(item: NoteCustomProperty) {
  const raw = multiInputs.value[item.id] ?? ''
  const parts = raw.split(',').map(s => s.trim()).filter(Boolean)
  if (!parts.length) return
  const current = Array.isArray(item.value) ? item.value : []
  const merged = Array.from(new Set([...current, ...parts]))
  updateCustomItem(item.id, { value: merged })
  multiInputs.value[item.id] = ''
}

function removeMultiSelectChip(item: NoteCustomProperty, index: number) {
  const current = Array.isArray(item.value) ? item.value : []
  updateCustomItem(item.id, { value: current.filter((_, i) => i !== index) })
}

function onMultiKeydown(item: NoteCustomProperty, event: KeyboardEvent) {
  if (event.key !== 'Enter' && event.key !== ',') return
  event.preventDefault()
  addMultiSelectChip(item)
}

function buildRowMenuItems(item: NoteCustomProperty): NvMenuItemDef[] {
  return [
    {
      label: t('workspace.noteProperties.changeType'),
      icon: SlidersHorizontal,
      items: PROPERTY_TYPES.map(type => ({
        label: t(`workspace.noteProperties.types.${type}`),
        icon: typeIcon(type),
        disabled: item.type === type,
        action: () => changeCustomType(item, type),
      })),
    },
    {
      label: t('workspace.noteProperties.color'),
      icon: Palette,
      items: [
        {
          label: t('workspace.noteProperties.colorNone'),
          icon: HUE_SWATCH_NONE,
          disabled: !item.hue,
          action: () => setCustomHue(item, null),
        },
        ...HUE_LIST.map(hue => ({
          label: t(`workspace.noteProperties.hues.${hue}`),
          icon: HUE_SWATCH_ICONS[hue],
          disabled: item.hue === hue,
          action: () => setCustomHue(item, hue),
        })),
      ],
    },
    { type: 'separator' },
    {
      label: t('workspace.noteProperties.removeProperty'),
      icon: Trash2,
      danger: true,
      action: () => removeCustomProperty(item.id),
    },
  ]
}

async function openAddForm() {
  if (props.readonly) return
  if (notePropertiesCollapsed.value) {
    uiStore.setNotePropertiesCollapsed(false)
  }
  addingOpen.value = true
  void loadFacets()
  await nextTick()
  newKeyInputRef.value?.focus()
}

function cancelAddForm() {
  addingOpen.value = false
  newKey.value = ''
  newType.value = 'text'
  newValue.value = ''
}

function submitNewProperty() {
  const key = newKey.value.trim()
  if (!key) {
    newKeyInputRef.value?.focus()
    return
  }
  const type = newType.value
  const value = convertValueForType(type, type === 'checkbox' ? (newValue.value.trim().toLowerCase() === 'true') : newValue.value)
  const entry: NoteCustomProperty = {
    id: createPropId(),
    key,
    type,
    value,
  }
  updateCustomList([...customProperties.value, entry])
  cancelAddForm()
}

function addBuiltinTag() {
  const tags = tagInput.value.split(',').map(tag => tag.trim()).filter(Boolean)
  if (!tags.length) return
  noteStore.setPropertiesPatch({ tags: [...properties.value.tags, ...tags] })
  tagInput.value = ''
}

function removeBuiltinTag(index: number) {
  noteStore.setPropertiesPatch({ tags: properties.value.tags.filter((_, i) => i !== index) })
}

function onBuiltinTagKeydown(event: KeyboardEvent) {
  if (event.key !== 'Enter' && event.key !== ',') return
  event.preventDefault()
  addBuiltinTag()
}

function resolveLinkedNote(noteId: string | null) {
  if (!noteId) return null
  return treeStore.noteById?.get(noteId) ?? null
}
</script>

<template>
  <section class="note-props-ledger tw:w-full" :aria-label="t('workspace.noteProperties.title')">
    <!-- Пустое состояние: тихая кнопка без сдвига контента -->
    <div v-if="isEmpty && !addingOpen" class="tw:flex tw:items-center">
      <button
        v-if="!readonly"
        type="button"
        data-testid="note-properties-empty-add"
        class="tw:inline-flex tw:items-center tw:gap-1.5 tw:h-7 tw:px-2 tw:-ml-2 tw:border-0 tw:rounded-[calc(6px*var(--radius-scale,1))] tw:bg-transparent tw:text-xs tw:text-content-muted tw:cursor-pointer tw:transition-[background-color,color] tw:duration-140 tw:hover:bg-(--hover) tw:hover:text-content-primary tw:focus-visible:outline-2 tw:focus-visible:outline-(--focus-ring) tw:focus-visible:outline-offset-2"
        @click="openAddForm"
      >
        <Plus :size="12" aria-hidden="true" />
        <span>{{ t('workspace.noteProperties.addButton') }}</span>
      </button>
    </div>

    <!-- Реестр свойств (Вариант B) -->
    <div
      v-else
      class="tw:w-full tw:max-w-[680px] tw:border-x-0 tw:border-y tw:border-solid tw:border-(--border-subtle) tw:py-1.5"
    >
      <button
        v-if="!isEmpty"
        type="button"
        data-testid="note-properties-toggle"
        class="tw:inline-flex tw:items-center tw:gap-1.5 tw:h-7 tw:px-2 tw:border-0 tw:rounded-[calc(6px*var(--radius-scale,1))] tw:bg-transparent tw:text-xs tw:font-medium tw:text-content-muted tw:cursor-pointer tw:transition-[background-color,color] tw:duration-140 tw:hover:bg-(--hover) tw:hover:text-content-primary tw:focus-visible:outline-2 tw:focus-visible:outline-(--focus-ring) tw:focus-visible:outline-offset-2"
        :aria-expanded="!notePropertiesCollapsed"
        @click="uiStore.toggleNotePropertiesCollapsed()"
      >
        <ChevronRight v-if="notePropertiesCollapsed" :size="12" aria-hidden="true" />
        <ChevronDown v-else :size="12" aria-hidden="true" />
        <span>{{ t('workspace.noteProperties.title') }}</span>
        <span class="tw:px-1.5 tw:py-px tw:rounded-full tw:bg-surface-subtle tw:font-nv-mono tw:text-[10.5px] tw:text-content-muted tw:[font-variant-numeric:tabular-nums]">{{ totalCount }}</span>
      </button>

      <div v-if="!notePropertiesCollapsed || isEmpty" class="tw:flex tw:flex-col tw:gap-0.5" :class="{ 'tw:mt-1': !isEmpty }">
        <!-- Встроенное свойство: Тип -->
        <div
          v-if="hasType"
          class="tw:grid tw:grid-cols-[136px_minmax(0,1fr)_auto] tw:max-[600px]:grid-cols-[108px_minmax(0,1fr)_auto] tw:items-center tw:gap-2 tw:min-h-8 tw:px-2 tw:rounded-[calc(6px*var(--radius-scale,1))] tw:hover:bg-(--hover)"
        >
          <span class="tw:flex tw:items-center tw:gap-1.5 tw:text-xs tw:text-content-muted tw:truncate">
            <Type :size="12" class="tw:shrink-0 tw:opacity-75" aria-hidden="true" />
            <span class="tw:truncate">{{ t('workspace.rightPanel.properties.type') }}</span>
          </span>
          <NvSelect
            :model-value="properties.type ?? ''"
            :options="typeOptions"
            :min-width="132"
            :disabled="readonly"
            @update:model-value="noteStore.setPropertiesPatch({ type: ($event ? $event as NoteType : null) })"
          />
          <span class="tw:w-5" />
        </div>

        <!-- Встроенное свойство: Статус -->
        <div
          v-if="hasStatus"
          class="tw:grid tw:grid-cols-[136px_minmax(0,1fr)_auto] tw:max-[600px]:grid-cols-[108px_minmax(0,1fr)_auto] tw:items-center tw:gap-2 tw:min-h-8 tw:px-2 tw:rounded-[calc(6px*var(--radius-scale,1))] tw:hover:bg-(--hover)"
        >
          <span class="tw:flex tw:items-center tw:gap-1.5 tw:text-xs tw:text-content-muted tw:truncate">
            <CheckSquare :size="12" class="tw:shrink-0 tw:opacity-75" aria-hidden="true" />
            <span class="tw:truncate">{{ t('workspace.rightPanel.properties.status') }}</span>
          </span>
          <NvSelect
            :model-value="properties.status ?? 'none'"
            :options="statusOptions"
            :min-width="132"
            :disabled="readonly"
            @update:model-value="noteStore.setPropertiesPatch({ status: ($event ? $event as NoteStatus : null) })"
          />
          <span class="tw:w-5" />
        </div>

        <!-- Встроенное свойство: Дата -->
        <div
          v-if="hasDate"
          class="tw:grid tw:grid-cols-[136px_minmax(0,1fr)_auto] tw:max-[600px]:grid-cols-[108px_minmax(0,1fr)_auto] tw:items-center tw:gap-2 tw:min-h-8 tw:px-2 tw:rounded-[calc(6px*var(--radius-scale,1))] tw:hover:bg-(--hover)"
        >
          <span class="tw:flex tw:items-center tw:gap-1.5 tw:text-xs tw:text-content-muted tw:truncate">
            <Calendar :size="12" class="tw:shrink-0 tw:opacity-75" aria-hidden="true" />
            <span class="tw:truncate">{{ t('workspace.rightPanel.properties.date') }}</span>
          </span>
          <NvDatePicker
            :model-value="properties.date"
            :placeholder="t('workspace.rightPanel.properties.datePlaceholder')"
            :disabled="readonly"
            @update:model-value="noteStore.setPropertiesPatch({ date: $event })"
          />
          <span class="tw:w-5" />
        </div>

        <!-- Встроенное свойство: Теги -->
        <div
          v-if="hasTags"
          class="tw:grid tw:grid-cols-[136px_minmax(0,1fr)_auto] tw:max-[600px]:grid-cols-[108px_minmax(0,1fr)_auto] tw:items-start tw:gap-2 tw:min-h-8 tw:px-2 tw:py-1 tw:rounded-[calc(6px*var(--radius-scale,1))] tw:hover:bg-(--hover)"
        >
          <span class="tw:flex tw:items-center tw:gap-1.5 tw:text-xs tw:text-content-muted tw:leading-6 tw:truncate">
            <Tag :size="12" class="tw:shrink-0 tw:opacity-75" aria-hidden="true" />
            <span class="tw:truncate">{{ t('workspace.rightPanel.properties.tags') }}</span>
          </span>
          <div class="tw:min-w-0 tw:flex tw:items-center tw:flex-wrap tw:gap-1">
            <span
              v-for="(tag, index) in properties.tags"
              :key="`${tag}-${index}`"
              class="tw:max-w-full tw:min-w-0 tw:h-6 tw:inline-flex tw:items-center tw:gap-0.5 tw:pl-[9px] tw:pr-1 tw:rounded-full tw:bg-surface-subtle tw:text-content-secondary tw:text-xs"
            >
              <span class="tw:min-w-0 tw:truncate">{{ tag }}</span>
              <button
                v-if="!readonly"
                type="button"
                class="tw:size-4 tw:shrink-0 tw:grid tw:place-items-center tw:border-0 tw:rounded-full tw:bg-transparent tw:text-content-muted tw:cursor-pointer tw:p-0 tw:hover:bg-(--hover-strong) tw:hover:text-content-primary"
                :aria-label="t('workspace.rightPanel.properties.removeTag', { tag })"
                @click="removeBuiltinTag(index)"
              >
                <X :size="10" aria-hidden="true" />
              </button>
            </span>
            <input
              v-if="!readonly"
              v-model="tagInput"
              type="text"
              class="tw:flex-[1_1_72px] tw:min-w-[72px] tw:h-6 tw:px-1 tw:border-0 tw:rounded-[calc(6px*var(--radius-scale,1))] tw:outline-none tw:bg-transparent tw:text-content-secondary tw:text-xs tw:focus:bg-surface-panel tw:placeholder:text-content-muted"
              :placeholder="t('workspace.rightPanel.properties.addTag')"
              @keydown="onBuiltinTagKeydown"
              @blur="addBuiltinTag"
            >
          </div>
          <span class="tw:w-5" />
        </div>

        <!-- Пользовательские свойства (ключ: значение) -->
        <div
          v-for="item in customProperties"
          :key="item.id"
          :data-testid="`note-prop-row-${item.id}`"
          class="note-props-row tw:group tw:grid tw:grid-cols-[148px_minmax(0,1fr)_24px] tw:max-[600px]:grid-cols-[112px_minmax(0,1fr)_24px] tw:items-center tw:gap-2 tw:min-h-8 tw:px-2 tw:py-0.5 tw:rounded-[calc(6px*var(--radius-scale,1))] tw:transition-[background-color] tw:duration-140 tw:hover:bg-(--hover)"
        >
          <!-- Левая колонка: иконка + редактируемый ключ + меню строки -->
          <div class="tw:flex tw:items-center tw:gap-1 tw:min-w-0">
            <component :is="typeIcon(item.type)" :size="12" class="tw:shrink-0 tw:text-content-muted tw:opacity-75" aria-hidden="true" />
            <PropertySuggestInput
              :model-value="item.key"
              :suggestions="facetKeys"
              :readonly="readonly"
              :aria-label="t('workspace.noteProperties.keyPlaceholder')"
              input-class="tw:min-w-0 tw:flex-1 tw:h-7 tw:px-1.5 tw:border-0 tw:rounded-[calc(6px*var(--radius-scale,1))] tw:bg-transparent tw:text-xs tw:text-content-muted tw:outline-none tw:truncate tw:focus:bg-(--input-bg) tw:focus:text-content-primary tw:focus:shadow-[0_0_0_2px_var(--input-ring)]"
              @focus="loadFacets"
              @keydown="($event.key === 'Enter') && ($event.target as HTMLInputElement).blur()"
              @blur="renameCustomKey(item, $event)"
              @select="(val) => { const trimmed = val.trim(); if (trimmed && trimmed !== item.key) updateCustomItem(item.id, { key: trimmed }) }"
            />
            <NvPopupMenu
              v-if="!readonly"
              :items="buildRowMenuItems(item)"
              placement="bottom-start"
              width="196px"
            >
              <template #trigger>
                <button
                  type="button"
                  :data-testid="`note-prop-menu-${item.id}`"
                  class="tw:size-5 tw:shrink-0 tw:inline-flex tw:items-center tw:justify-center tw:p-0 tw:leading-none tw:border-0 tw:rounded-[calc(4px*var(--radius-scale,1))] tw:bg-transparent tw:text-content-muted tw:opacity-0 tw:group-hover:opacity-100 tw:focus-visible:opacity-100 tw:cursor-pointer tw:hover:bg-(--hover-strong) tw:hover:text-content-primary"
                  :aria-label="t('workspace.noteProperties.rowOptions', { key: item.key })"
                >
                  <MoreHorizontal :size="12" aria-hidden="true" />
                </button>
              </template>
            </NvPopupMenu>
          </div>

          <!-- Правая колонка: контрол по типу -->
          <div class="tw:flex tw:items-center tw:gap-1.5 tw:min-w-0">
            <span
              v-if="item.hue"
              class="tw:size-1.5 tw:rounded-full tw:shrink-0"
              :style="{ backgroundColor: HUE_VAR[item.hue] }"
              aria-hidden="true"
            />

            <PropertySuggestInput
              v-if="item.type === 'text'"
              :model-value="typeof item.value === 'string' ? item.value : ''"
              :suggestions="facetValuesForKey(item.key)"
              :readonly="readonly"
              :placeholder="t('workspace.noteProperties.valuePlaceholder')"
              input-class="tw:w-full tw:min-w-0 tw:h-7 tw:px-1.5 tw:border-0 tw:rounded-[calc(6px*var(--radius-scale,1))] tw:bg-transparent tw:text-[12.5px] tw:font-medium tw:text-content-primary tw:outline-none tw:focus:bg-(--input-bg) tw:focus:shadow-[0_0_0_2px_var(--input-ring)] tw:placeholder:text-content-muted"
              @focus="loadFacets"
              @update:model-value="updateCustomItem(item.id, { value: $event })"
            />

            <input
              v-else-if="item.type === 'number'"
              type="number"
              step="any"
              class="tw:w-full tw:min-w-0 tw:h-7 tw:px-1.5 tw:border-0 tw:rounded-[calc(6px*var(--radius-scale,1))] tw:bg-transparent tw:font-nv-mono tw:text-xs tw:[font-variant-numeric:tabular-nums] tw:text-content-primary tw:outline-none tw:focus:bg-(--input-bg) tw:focus:shadow-[0_0_0_2px_var(--input-ring)] tw:placeholder:text-content-muted"
              :value="item.value ?? ''"
              :readonly="readonly"
              :placeholder="t('workspace.noteProperties.valuePlaceholder')"
              @input="updateCustomItem(item.id, { value: ($event.target as HTMLInputElement).value === '' ? null : Number(($event.target as HTMLInputElement).value) })"
            >

            <NvDatePicker
              v-else-if="item.type === 'date'"
              :model-value="typeof item.value === 'string' ? item.value : null"
              :placeholder="t('workspace.rightPanel.properties.datePlaceholder')"
              :disabled="readonly"
              @update:model-value="updateCustomItem(item.id, { value: $event })"
            />

            <NvCheckbox
              v-else-if="item.type === 'checkbox'"
              :model-value="Boolean(item.value)"
              :disabled="readonly"
              size="sm"
              @update:model-value="updateCustomItem(item.id, { value: $event })"
            />

            <div
              v-else-if="item.type === 'multi_select'"
              class="tw:min-w-0 tw:flex tw:items-center tw:flex-wrap tw:gap-1"
            >
              <span
                v-for="(chip, cIdx) in (Array.isArray(item.value) ? item.value : [])"
                :key="`${chip}-${cIdx}`"
                class="tw:max-w-full tw:min-w-0 tw:h-5.5 tw:inline-flex tw:items-center tw:gap-1 tw:px-2 tw:rounded-full tw:bg-surface-subtle tw:text-content-secondary tw:text-[11.5px]"
              >
                <span class="tw:min-w-0 tw:truncate">{{ chip }}</span>
                <button
                  v-if="!readonly"
                  type="button"
                  class="tw:size-3.5 tw:shrink-0 tw:grid tw:place-items-center tw:border-0 tw:rounded-full tw:bg-transparent tw:text-content-muted tw:cursor-pointer tw:p-0 tw:hover:bg-(--hover-strong) tw:hover:text-content-primary"
                  :aria-label="t('workspace.rightPanel.properties.removeTag', { tag: chip })"
                  @click="removeMultiSelectChip(item, cIdx)"
                >
                  <X :size="9" aria-hidden="true" />
                </button>
              </span>
              <PropertySuggestInput
                v-if="!readonly"
                :model-value="multiInputs[item.id] ?? ''"
                :suggestions="facetValuesForKey(item.key)"
                :placeholder="t('workspace.rightPanel.properties.addTag')"
                input-class="tw:flex-[1_1_64px] tw:min-w-[64px] tw:h-6 tw:px-1.5 tw:border-0 tw:rounded-[calc(6px*var(--radius-scale,1))] tw:outline-none tw:bg-transparent tw:text-xs tw:text-content-secondary tw:focus:bg-(--input-bg) tw:focus:shadow-[0_0_0_2px_var(--input-ring)] tw:placeholder:text-content-muted"
                @update:model-value="multiInputs[item.id] = $event"
                @focus="loadFacets"
                @keydown="onMultiKeydown(item, $event)"
                @blur="addMultiSelectChip(item)"
                @select="addMultiSelectChip(item)"
              />
            </div>

            <div v-else-if="item.type === 'note_link'" class="tw:flex tw:items-center tw:gap-1.5 tw:min-w-0 tw:w-full">
              <template v-if="typeof item.value === 'string' && item.value">
                <button
                  type="button"
                  :data-testid="`note-prop-link-${item.id}`"
                  class="tw:inline-flex tw:items-center tw:gap-1.5 tw:min-w-0 tw:h-6 tw:px-1.5 tw:border-0 tw:rounded-[calc(5px*var(--radius-scale,1))] tw:bg-surface-subtle tw:text-xs tw:font-medium tw:text-content-primary tw:cursor-pointer tw:hover:bg-(--hover-strong)"
                  @click="emit('open-note', item.value)"
                >
                  <NvNoteIcon :value="resolveLinkedNote(item.value)?.icon || '📄'" :size="12" />
                  <span class="tw:truncate">{{ resolveLinkedNote(item.value)?.title || item.value }}</span>
                </button>
                <button
                  v-if="!readonly"
                  type="button"
                  class="tw:size-5 tw:shrink-0 tw:grid tw:place-items-center tw:border-0 tw:rounded-[calc(4px*var(--radius-scale,1))] tw:bg-transparent tw:text-content-muted tw:cursor-pointer tw:hover:bg-(--hover-strong) tw:hover:text-content-primary"
                  :aria-label="t('workspace.noteProperties.clearLink')"
                  @click="updateCustomItem(item.id, { value: null })"
                >
                  <X :size="11" aria-hidden="true" />
                </button>
              </template>
              <NvSelect
                v-else
                :model-value="''"
                :options="noteLinkOptions"
                :placeholder="t('workspace.noteProperties.noNoteSelected')"
                :min-width="148"
                :disabled="readonly"
                @update:model-value="updateCustomItem(item.id, { value: $event || null })"
              />
            </div>
          </div>

          <!-- Быстрое удаление строки -->
          <button
            v-if="!readonly"
            type="button"
            :data-testid="`note-prop-remove-${item.id}`"
            class="tw:size-5 tw:grid tw:place-items-center tw:border-0 tw:rounded-[calc(5px*var(--radius-scale,1))] tw:bg-transparent tw:text-content-muted tw:opacity-0 tw:group-hover:opacity-100 tw:focus-visible:opacity-100 tw:cursor-pointer tw:transition-[opacity,background-color,color] tw:duration-120 tw:hover:bg-(--hover-strong) tw:hover:text-content-primary"
            :aria-label="t('workspace.noteProperties.removeProperty')"
            @click="removeCustomProperty(item.id)"
          >
            <X :size="11" aria-hidden="true" />
          </button>
          <span v-else class="tw:w-5" />
        </div>

        <!-- Форма добавления нового свойства -->
        <form
          v-if="addingOpen && !readonly"
          data-testid="note-properties-add-form"
          class="tw:flex tw:flex-wrap tw:items-center tw:gap-2 tw:px-1 tw:py-1"
          :class="{ 'tw:mt-1 tw:pt-2 tw:border-x-0 tw:border-b-0 tw:border-t tw:border-solid tw:border-t-(--border-subtle)': !isEmpty }"
          @submit.prevent="submitNewProperty"
        >
          <PropertySuggestInput
            ref="newKeyInputRef"
            v-model="newKey"
            input-test-id="note-properties-new-key"
            :suggestions="facetKeys"
            :placeholder="t('workspace.noteProperties.keyPlaceholder')"
            input-class="tw:h-8 tw:w-[148px] tw:px-2.5 tw:border tw:border-solid tw:border-transparent tw:rounded-[calc(8px*var(--radius-scale,1))] tw:bg-(--input-bg) tw:text-xs tw:font-medium tw:text-content-primary tw:caret-accent tw:outline-none tw:transition-[background-color,box-shadow] tw:duration-140 tw:placeholder:font-normal tw:placeholder:text-content-muted tw:focus:bg-(--surface-raised) tw:focus:shadow-[0_0_0_2px_var(--input-ring)]"
            @keydown="(e) => { if (e.key === 'Escape') { e.preventDefault(); cancelAddForm() } }"
          />
          <NvSelect
            v-model="newType"
            :options="customTypeOptions"
            :min-width="116"
          />
          <PropertySuggestInput
            v-if="newType === 'text' || newType === 'multi_select'"
            v-model="newValue"
            input-test-id="note-properties-new-value"
            :suggestions="facetValuesForKey(newKey)"
            :placeholder="t('workspace.noteProperties.valuePlaceholder')"
            input-class="tw:flex-1 tw:min-w-[150px] tw:h-8 tw:px-2.5 tw:border tw:border-solid tw:border-transparent tw:rounded-[calc(8px*var(--radius-scale,1))] tw:bg-(--input-bg) tw:text-xs tw:font-medium tw:text-content-primary tw:caret-accent tw:outline-none tw:transition-[background-color,box-shadow] tw:duration-140 tw:placeholder:font-normal tw:placeholder:text-content-muted tw:focus:bg-(--surface-raised) tw:focus:shadow-[0_0_0_2px_var(--input-ring)]"
            @keydown="(e) => { if (e.key === 'Escape') { e.preventDefault(); cancelAddForm() } }"
          />
          <input
            v-else-if="newType !== 'checkbox' && newType !== 'note_link'"
            v-model="newValue"
            data-testid="note-properties-new-value"
            :type="newType === 'number' ? 'number' : 'date'"
            :step="newType === 'number' ? 'any' : undefined"
            class="tw:flex-1 tw:min-w-[150px] tw:h-8 tw:px-2.5 tw:border tw:border-solid tw:border-transparent tw:rounded-[calc(8px*var(--radius-scale,1))] tw:bg-(--input-bg) tw:text-xs tw:font-medium tw:text-content-primary tw:caret-accent tw:outline-none tw:transition-[background-color,box-shadow] tw:duration-140 tw:placeholder:font-normal tw:placeholder:text-content-muted tw:focus:bg-(--surface-raised) tw:focus:shadow-[0_0_0_2px_var(--input-ring)]"
            :placeholder="t('workspace.noteProperties.valuePlaceholder')"
            @keydown.escape.prevent="cancelAddForm"
          >
          <button
            type="submit"
            data-testid="note-properties-submit"
            class="tw:h-8 tw:px-3 tw:border-0 tw:rounded-[calc(8px*var(--radius-scale,1))] tw:bg-accent tw:text-content-on-accent tw:text-xs tw:font-medium tw:cursor-pointer tw:transition-[background-color] tw:duration-140 tw:hover:bg-(--accent-hover) tw:focus-visible:outline-2 tw:focus-visible:outline-(--focus-ring) tw:focus-visible:outline-offset-2"
          >
            {{ t('workspace.noteProperties.addConfirm') }}
          </button>
          <button
            type="button"
            class="tw:h-8 tw:px-2.5 tw:border-0 tw:rounded-[calc(8px*var(--radius-scale,1))] tw:bg-transparent tw:text-xs tw:text-content-muted tw:cursor-pointer tw:transition-[background-color,color] tw:duration-140 tw:hover:bg-(--hover) tw:hover:text-content-primary"
            @click="cancelAddForm"
          >
            {{ t('workspace.context.cancel') }}
          </button>
        </form>

        <div v-else-if="!readonly" class="tw:px-1 tw:pt-0.5">
          <button
            type="button"
            data-testid="note-properties-add-row"
            class="tw:inline-flex tw:items-center tw:gap-1.5 tw:h-6 tw:px-1.5 tw:border-0 tw:rounded-[calc(5px*var(--radius-scale,1))] tw:bg-transparent tw:text-[11.5px] tw:text-content-muted tw:cursor-pointer tw:hover:bg-(--hover) tw:hover:text-content-primary"
            @click="openAddForm"
          >
            <Plus :size="11" aria-hidden="true" />
            <span>{{ t('workspace.noteProperties.addProperty') }}</span>
          </button>
        </div>
      </div>
    </div>
  </section>
</template>
