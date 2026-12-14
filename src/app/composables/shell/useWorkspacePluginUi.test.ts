import { describe, expect, it, vi } from 'vitest'
import { reactive } from 'vue'
import type { RouteLocationNormalizedLoaded } from 'vue-router'
import { matchPluginRoute, useWorkspacePluginUi } from './useWorkspacePluginUi'
import { useWorkspaceRouteState } from './useWorkspaceRouteState'
import {
  activePluginSettingsActions,
  clearPluginShellHandlers,
  getPluginShellHandlers,
  registerPluginShellHandlers,
} from '../../../core/plugins/pluginUiBridge'

describe('matchPluginRoute', () => {
  it('matches exact and parameterized routes and rejects mismatches', () => {
    expect(matchPluginRoute('/workspace/plugin/acme.kb/boards', '/workspace/plugin/acme.kb/boards')).toEqual({})
    expect(matchPluginRoute('/workspace/plugin/acme.kb/boards/:boardId', '/workspace/plugin/acme.kb/boards/b%201')).toEqual({
      boardId: 'b 1',
    })
    expect(matchPluginRoute('/workspace/plugin/acme.kb/boards/:boardId', '/workspace/plugin/acme.kb/boards')).toBeNull()
    expect(matchPluginRoute('/workspace/plugin/acme.kb/boards/:boardId', '/workspace/plugin/acme.kb/boards/%ZZ')).toBeNull()
  })
})

describe('useWorkspacePluginUi', () => {
  it('resolves parameterized workspace views, modal lifecycle, and invoke return values', async () => {
    const route = reactive({
      path: '/workspace/plugin/acme.kb/boards/main',
      params: { pluginId: 'acme.kb', viewPath: ['boards', 'main'] },
      query: {},
    }) as unknown as RouteLocationNormalizedLoaded
    const routeState = useWorkspaceRouteState(route)
    const dispatchPluginUiEvent = vi.fn(async () => ({ cards: ['a', 'b'] }))
    const ui = useWorkspacePluginUi({ route, routeState, dispatchPluginUiEvent })

    ui.updatePluginContributions({
      workspaceViews: [{
        id: 'acme.kb.board',
        pluginId: 'acme.kb',
        title: 'Board',
        route: '/workspace/plugin/acme.kb/boards/:boardId',
        frame: {
          type: 'sandboxed-plugin-iframe',
          pluginId: 'acme.kb',
          source: 'nevoplugin://0123456789abcdef0123456789abcdef/board.html',
          sandbox: 'allow-scripts',
        },
      }],
      sidebarItems: [],
      modals: [{
        id: 'acme.kb.card-modal',
        pluginId: 'acme.kb',
        frame: {
          type: 'sandboxed-plugin-iframe',
          pluginId: 'acme.kb',
          source: 'nevoplugin://0123456789abcdef0123456789abcdef/modal.html',
          sandbox: 'allow-scripts',
        },
      }],
      settingsActions: [],
    })

    expect(ui.activePluginView.value?.id).toBe('acme.kb.board')
    expect(ui.activePluginRouteParams.value).toEqual({ boardId: 'main' })

    expect(ui.openPluginModal('acme.kb', 'acme.kb.card-modal')).toBe(true)
    expect(ui.activePluginModal.value?.id).toBe('acme.kb.card-modal')
    ui.closePluginModal('other.plugin')
    expect(ui.activePluginModal.value?.id).toBe('acme.kb.card-modal')
    ui.closePluginModal('acme.kb')
    expect(ui.activePluginModal.value).toBeNull()

    const result = await ui.handlePluginFrameEvent(ui.activePluginView.value!, {
      type: 'loadBoard',
      payload: { boardId: 'main' },
    })
    expect(result).toEqual({ cards: ['a', 'b'] })
  })

  it('catches rejections on fire-and-forget handlePluginFrameNotify', async () => {
    const route = reactive({
      path: '/workspace/plugin/acme.kb/boards',
      params: { pluginId: 'acme.kb', viewPath: ['boards'] },
      query: {},
    }) as unknown as RouteLocationNormalizedLoaded
    const routeState = useWorkspaceRouteState(route)
    const dispatchPluginUiEvent = vi.fn(async () => {
      throw new Error('worker crashed')
    })
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const ui = useWorkspacePluginUi({ route, routeState, dispatchPluginUiEvent })

    ui.updatePluginContributions({
      workspaceViews: [{
        id: 'acme.kb.board',
        pluginId: 'acme.kb',
        title: 'Board',
        route: '/workspace/plugin/acme.kb/boards',
        frame: {
          type: 'sandboxed-plugin-iframe',
          pluginId: 'acme.kb',
          source: 'nevoplugin://0123456789abcdef0123456789abcdef/board.html',
          sandbox: 'allow-scripts',
        },
      }],
      sidebarItems: [],
      modals: [],
      settingsActions: [],
    })

    ui.handlePluginFrameNotify(ui.activePluginView.value!, { type: 'ping', payload: null })
    await Promise.resolve()
    await Promise.resolve()
    expect(warnSpy).toHaveBeenCalledOnce()
    warnSpy.mockRestore()
  })

  it('does not clear newer shell handlers when an older shell unregisters', () => {
    clearPluginShellHandlers()
    const first = { openRoute: vi.fn() }
    const second = { openRoute: vi.fn() }
    const unregisterFirst = registerPluginShellHandlers(first)
    const unregisterSecond = registerPluginShellHandlers(second)

    unregisterFirst()
    expect(getPluginShellHandlers()).toBe(second)

    unregisterSecond()
    expect(getPluginShellHandlers()).toEqual({})
  })

  it('does not let an older shell overwrite activePluginSettingsActions of a newer shell', () => {
    clearPluginShellHandlers()
    const route = reactive({
      path: '/workspace',
      params: {},
      query: {},
    }) as unknown as RouteLocationNormalizedLoaded
    const routeState = useWorkspaceRouteState(route)
    const oldUi = useWorkspacePluginUi({ route, routeState, dispatchPluginUiEvent: vi.fn() })
    const newUi = useWorkspacePluginUi({ route, routeState, dispatchPluginUiEvent: vi.fn() })

    newUi.updatePluginContributions({
      workspaceViews: [],
      sidebarItems: [],
      modals: [],
      settingsActions: [{ id: 'acme.sync.run', pluginId: 'acme.sync', title: 'Run' }],
    })
    oldUi.updatePluginContributions({
      workspaceViews: [],
      sidebarItems: [],
      modals: [],
      settingsActions: [],
    })

    expect(activePluginSettingsActions.value).toHaveLength(1)
    expect(activePluginSettingsActions.value[0]?.id).toBe('acme.sync.run')
    clearPluginShellHandlers()
  })
})
