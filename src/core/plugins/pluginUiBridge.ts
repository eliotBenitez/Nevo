import { readonly, ref } from 'vue'
import type { NevoSandboxSettingsAction } from '../../types/editor-plugin'

export interface PluginShellHandlers {
  openRoute?: (route: string) => void
  openPluginModal?: (pluginId: string, modalId: string) => boolean | void
  closePluginModal?: (pluginId: string) => void
  dispatchSettingsAction?: (pluginId: string, actionId: string) => Promise<unknown> | undefined
}

const activePluginSettingsActionsRef = ref<NevoSandboxSettingsAction[]>([])
export const activePluginSettingsActions = readonly(activePluginSettingsActionsRef)

let shellHandlers: PluginShellHandlers = {}
let settingsActionsOwner: symbol | null = null

export function claimPluginSettingsActionsOwner(): {
  update: (actions: NevoSandboxSettingsAction[]) => void
  release: () => void
} {
  const token = Symbol('plugin-settings-actions-owner')
  settingsActionsOwner = token
  return {
    update(actions: NevoSandboxSettingsAction[]) {
      if (settingsActionsOwner === token) {
        activePluginSettingsActionsRef.value = actions
      }
    },
    release() {
      if (settingsActionsOwner === token) {
        settingsActionsOwner = null
        activePluginSettingsActionsRef.value = []
      }
    },
  }
}

export function registerPluginShellHandlers(handlers: PluginShellHandlers): () => void {
  shellHandlers = handlers
  return () => {
    if (shellHandlers === handlers) {
      clearPluginShellHandlers()
    }
  }
}

export function clearPluginShellHandlers(): void {
  shellHandlers = {}
  settingsActionsOwner = null
  activePluginSettingsActionsRef.value = []
}

export function getPluginShellHandlers(): PluginShellHandlers {
  return shellHandlers
}
