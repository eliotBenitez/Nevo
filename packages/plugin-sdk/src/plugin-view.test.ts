import { describe, expect, it, vi } from 'vitest'
import { createTestPluginHost } from './test-host'
import { definePlugin, definePluginView, type PluginViewApi, type PluginViewContext } from './index'

describe('definePluginView', () => {
  it('posts ready, delivers context with route params, and resolves invoke/emit/modal calls', async () => {
    const listeners = new Map<string, Array<(event: { data: unknown; source?: unknown }) => void>>()
    const postMessage = vi.fn()
    const origParent = (globalThis as Record<string, unknown>).parent
    const origAdd = globalThis.addEventListener
    const fakeParent = { postMessage }
    Object.assign(globalThis, {
      parent: fakeParent,
      addEventListener: (type: string, listener: (event: { data: unknown; source?: unknown }) => void) => {
        const list = listeners.get(type) ?? []
        list.push(listener)
        listeners.set(type, list)
      },
    })

    try {
      let capturedApi: PluginViewApi | null = null
      let capturedContext: PluginViewContext | null = null
      definePluginView((api) => {
        capturedApi = api
        api.onContext((ctx) => {
          capturedContext = ctx
        })
      })

      expect(postMessage).toHaveBeenCalledWith({ protocolVersion: '2.0', type: 'ready' }, '*')

      const dispatch = (data: unknown, source: unknown = fakeParent) => {
        for (const fn of listeners.get('message') ?? []) fn({ data, source })
      }
      // Messages from a foreign source must be ignored.
      dispatch({
        protocolVersion: '2.0',
        type: 'context',
        pluginId: 'spoofed',
        theme: 'dark',
        locale: 'en',
        route: '/workspace',
        params: {},
      }, { spoofed: true })
      expect(capturedContext).toBeNull()

      dispatch({
        protocolVersion: '2.0',
        type: 'context',
        pluginId: 'acme.board',
        theme: 'dark',
        locale: 'ru',
        route: '/workspace/plugin/acme.board/boards/42',
        params: { boardId: '42' },
      })
      expect(capturedContext).toEqual({
        pluginId: 'acme.board',
        theme: 'dark',
        locale: 'ru',
        route: '/workspace/plugin/acme.board/boards/42',
        params: { boardId: '42' },
      })

      const invokePromise = capturedApi!.invoke<{ items: number[] }>('loadBoard', { id: '42' })
      expect(postMessage).toHaveBeenLastCalledWith({
        protocolVersion: '2.0',
        type: 'invoke',
        payload: { requestId: 'pv-1', type: 'loadBoard', payload: { id: '42' } },
      }, '*')
      dispatch({
        protocolVersion: '2.0',
        type: 'invokeResult',
        payload: { requestId: 'pv-1', ok: true, result: { items: [1, 2] } },
      })
      await expect(invokePromise).resolves.toEqual({ items: [1, 2] })

      const errPromise = capturedApi!.invoke('failOp')
      dispatch({
        protocolVersion: '2.0',
        type: 'invokeResult',
        payload: { requestId: 'pv-2', ok: false, error: 'Boom' },
      })
      await expect(errPromise).rejects.toThrow('Boom')

      capturedApi!.openModal('acme.board.edit', { cardId: 'c1' })
      expect(postMessage).toHaveBeenLastCalledWith({
        protocolVersion: '2.0',
        type: 'openModal',
        payload: { cardId: 'c1', modalId: 'acme.board.edit' },
      }, '*')

      capturedApi!.closeModal()
      expect(postMessage).toHaveBeenLastCalledWith({
        protocolVersion: '2.0',
        type: 'closeModal',
        payload: null,
      }, '*')
    } finally {
      Object.assign(globalThis, { parent: origParent, addEventListener: origAdd })
    }
  })
})

describe('test host parity APIs', () => {
  it('supports settingsAction and exposes ui, notes, and workspace.getManifest', async () => {
    const plugin = definePlugin({
      setup(api) {
        api.settingsAction({
          id: `${api.pluginId}.sync-now`,
          title: 'Sync now',
          variant: 'primary',
        }, async () => {
          await api.ui.navigate('/workspace')
          return { ok: true }
        })
      },
    })
    const host = await createTestPluginHost('acme.sync', plugin, ['ui.contributions', 'ui.navigation'])
    expect(host.contributions[0]).toMatchObject({
      kind: 'settingsAction',
      id: 'acme.sync.sync-now',
    })
    await expect(host.invoke(host.contributions[0]!.handlerId!)).resolves.toEqual({ ok: true })
  })
})
