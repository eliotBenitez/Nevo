<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { PluginManifest } from '../../../../types/workspace'
import type { PluginCatalogMessages } from '../../../../core/plugins/pluginMessages'
import { activePluginSettingsActions, getPluginShellHandlers } from '../../../../core/plugins/pluginUiBridge'
import NvButton from '../../../../ui/primitives/NvButton.vue'
import NvModal from '../../../../ui/primitives/NvModal.vue'
import PluginSettingsForm from '../PluginSettingsForm.vue'
import GithubSyncActions from '../GithubSyncActions.vue'
import { pluginTitle } from './pluginDisplay'

const props = defineProps<{ open: boolean; plugin: PluginManifest | null; messages?: PluginCatalogMessages }>()
const emit = defineEmits<{ (e: 'close'): void }>()

const { t } = useI18n()
const title = computed(() => t('settings.plugins.settings.modalTitle', {
  plugin: props.plugin ? pluginTitle(props.plugin, t, props.messages) : '',
}))
const pluginActions = computed(() => {
  const pluginId = props.plugin?.id
  if (!pluginId) return []
  return activePluginSettingsActions.value.filter(action => action.pluginId === pluginId)
})
const runningActionId = ref<string | null>(null)
const actionStatus = ref<{ kind: 'success' | 'error'; text: string } | null>(null)
let actionToken = 0

watch(() => [props.plugin?.id, props.open], () => {
  actionToken += 1
  runningActionId.value = null
  actionStatus.value = null
})

async function runSettingsAction(actionId: string) {
  const pluginId = props.plugin?.id
  const dispatch = getPluginShellHandlers().dispatchSettingsAction
  if (!pluginId || !dispatch) return
  const token = ++actionToken
  runningActionId.value = actionId
  actionStatus.value = null
  try {
    const result = await dispatch(pluginId, actionId)
    if (token !== actionToken || props.plugin?.id !== pluginId) return
    if (result && typeof result === 'object' && !Array.isArray(result) && typeof (result as { message?: unknown }).message === 'string') {
      actionStatus.value = { kind: 'success', text: String((result as { message: string }).message) }
    }
  } catch (error) {
    if (token !== actionToken || props.plugin?.id !== pluginId) return
    actionStatus.value = {
      kind: 'error',
      text: error instanceof Error ? error.message : String(error),
    }
  } finally {
    if (token === actionToken) {
      runningActionId.value = null
    }
  }
}
</script>

<template>
  <NvModal :open="open && !!plugin" size="md" :title="title" @close="emit('close')">
    <template v-if="plugin">
      <PluginSettingsForm :plugin="plugin" :messages="messages" />
      <div v-if="pluginActions.length" class="tw:mt-4 tw:flex tw:flex-col tw:gap-2 tw:border-t tw:border-border-subtle tw:pt-4">
        <div
          v-for="action in pluginActions"
          :key="action.id"
          class="tw:flex tw:items-center tw:justify-between tw:gap-3"
        >
          <p v-if="action.description" class="tw:text-xs tw:text-content-muted">{{ action.description }}</p>
          <NvButton
            :variant="action.variant === 'secondary' || !action.variant ? 'default' : action.variant"
            :disabled="runningActionId !== null"
            @click="runSettingsAction(action.id)"
          >
            {{ action.title }}
          </NvButton>
        </div>
        <p
          v-if="actionStatus"
          role="status"
          class="tw:text-xs"
          :class="actionStatus.kind === 'error' ? 'tw:text-danger' : 'tw:text-content-muted'"
        >
          {{ actionStatus.text }}
        </p>
      </div>
      <GithubSyncActions v-if="plugin.id === 'nevo.github-sync'" :plugin="plugin" />
    </template>
    <template #footer>
      <NvButton variant="primary" @click="emit('close')">{{ t('settings.plugins.settings.done') }}</NvButton>
    </template>
  </NvModal>
</template>
