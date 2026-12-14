import { computed, getCurrentScope, onScopeDispose, ref, type Ref } from 'vue'
import type { RouteLocationNormalizedLoaded } from 'vue-router'
import type {
  NevoSandboxModal,
  NevoSandboxUiContributionSnapshot,
  NevoSandboxWorkspaceView,
} from '../../../types/editor-plugin'
import type { WorkspaceRouteState } from './useWorkspaceRouteState'
import { claimPluginSettingsActionsOwner } from '../../../core/plugins/pluginUiBridge'

export interface UseWorkspacePluginUiOptions {
  route: RouteLocationNormalizedLoaded
  routeState: WorkspaceRouteState
  dispatchPluginUiEvent: (
    pluginId: string,
    contributionId: string,
    event: { type: string; payload: unknown },
  ) => Promise<unknown> | undefined
}

const RESERVED_PARAM_NAMES = new Set(['__proto__', 'constructor', 'prototype'])

export function matchPluginRoute(pattern: string, path: string): Record<string, string> | null {
  const patternParts = pattern.split('/').filter(Boolean)
  const pathParts = path.split('/').filter(Boolean)
  if (patternParts.length !== pathParts.length) return null
  const params: Record<string, string> = {}
  for (let i = 0; i < patternParts.length; i += 1) {
    const pat = patternParts[i]
    const seg = pathParts[i]
    if (pat.startsWith(':') && pat.length > 1) {
      const paramName = pat.slice(1)
      if (RESERVED_PARAM_NAMES.has(paramName)) return null
      try {
        params[paramName] = decodeURIComponent(seg)
      } catch {
        return null
      }
    } else if (pat !== seg) {
      return null
    }
  }
  return params
}

// UI contributions published by sandboxed plugins (workspace views, sidebar
// items, modals) and the routing of events coming back from their frames.
export function useWorkspacePluginUi({ route, routeState, dispatchPluginUiEvent }: UseWorkspacePluginUiOptions) {
  const settingsActionsOwner = claimPluginSettingsActionsOwner()
  if (getCurrentScope()) {
    onScopeDispose(() => settingsActionsOwner.release())
  }
  const { routePluginId, routePluginViewId } = routeState
  const pluginUiContributions = ref<NevoSandboxUiContributionSnapshot>({
    workspaceViews: [],
    sidebarItems: [],
    modals: [],
    settingsActions: [],
  })
  const pluginUiReady = ref(false)
  const activePluginModal: Ref<NevoSandboxModal | null> = ref(null)
  const activePluginViewMatch = computed<{ view: NevoSandboxWorkspaceView; params: Record<string, string> } | null>(() => {
    const pluginId = routePluginId.value
    if (!pluginId) return null
    const exact = pluginUiContributions.value.workspaceViews.find(view => view.route === route.path)
    if (exact) return { view: exact, params: {} }
    for (const view of pluginUiContributions.value.workspaceViews) {
      if (view.pluginId !== pluginId) continue
      const params = matchPluginRoute(view.route, route.path)
      if (params) return { view, params }
    }
    const viewId = routePluginViewId.value
    const fallback = pluginUiContributions.value.workspaceViews.find(view =>
      view.pluginId === pluginId
      && (!viewId || view.id === viewId || view.id.endsWith(`.${viewId}`))) ?? null
    return fallback ? { view: fallback, params: {} } : null
  })
  const activePluginView = computed<NevoSandboxWorkspaceView | null>(() =>
    activePluginViewMatch.value?.view ?? null,
  )
  const activePluginRouteParams = computed<Record<string, string>>(() =>
    activePluginViewMatch.value?.params ?? {},
  )

  function openPluginModal(pluginId: string, modalId: string): boolean {
    const modal = pluginUiContributions.value.modals.find(item =>
      item.pluginId === pluginId && item.id === modalId) ?? null
    if (!modal) return false
    activePluginModal.value = modal
    return true
  }

  function closePluginModal(pluginId?: string): void {
    if (!activePluginModal.value) return
    if (pluginId && activePluginModal.value.pluginId !== pluginId) return
    activePluginModal.value = null
  }

  function updatePluginContributions(snapshot: NevoSandboxUiContributionSnapshot) {
    pluginUiContributions.value = snapshot
    settingsActionsOwner.update(snapshot.settingsActions ?? [])
    pluginUiReady.value = true
    if (
      activePluginModal.value
      && !snapshot.modals.some(modal => modal.id === activePluginModal.value?.id)
    ) {
      activePluginModal.value = null
    }
  }
  async function handlePluginFrameEvent(
    contribution: NevoSandboxWorkspaceView | NevoSandboxModal,
    event: { type: string; payload: unknown },
  ): Promise<unknown> {
    const payload = event.payload && typeof event.payload === 'object' && !Array.isArray(event.payload)
      ? event.payload as Record<string, unknown>
      : {}
    if (event.type === 'openModal' && typeof payload.modalId === 'string') {
      openPluginModal(contribution.pluginId, payload.modalId)
    } else if (event.type === 'closeModal') {
      closePluginModal(contribution.pluginId)
    }
    return await dispatchPluginUiEvent(contribution.pluginId, contribution.id, event)
  }

  function handlePluginFrameNotify(
    contribution: NevoSandboxWorkspaceView | NevoSandboxModal,
    event: { type: string; payload: unknown },
  ): void {
    void handlePluginFrameEvent(contribution, event).catch((error) => {
      console.warn('[plugin-ui] event dispatch failed', error)
    })
  }

  return {
    pluginUiContributions,
    pluginUiReady,
    activePluginModal,
    activePluginView,
    activePluginRouteParams,
    openPluginModal,
    closePluginModal,
    updatePluginContributions,
    handlePluginFrameEvent,
    handlePluginFrameNotify,
  }
}
