import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import SandboxPluginFrame from './SandboxPluginFrame.vue'

describe('SandboxPluginFrame', () => {
  it('uses the strict iframe sandbox without same-origin, navigation or popups', () => {
    const wrapper = mount(SandboxPluginFrame, {
      props: {
        src: 'nevoplugin://0123456789abcdef0123456789abcdef/view.html',
        pluginId: 'plugin.frame',
        locale: 'en',
        theme: 'dark',
      },
    })
    const frame = wrapper.get('iframe')
    expect(frame.attributes('sandbox')).toBe('allow-scripts')
    expect(frame.attributes('sandbox')).not.toContain('allow-same-origin')
    expect(frame.attributes('sandbox')).not.toContain('allow-popups')
    expect(frame.attributes('referrerpolicy')).toBe('no-referrer')
  })

  it('renders explicit unsupported state without an iframe', () => {
    const wrapper = mount(SandboxPluginFrame, {
      props: {
        src: '',
        pluginId: 'plugin.frame',
        locale: 'en',
        theme: 'light',
        supported: false,
        unsupportedLabel: 'Unsupported on mobile',
      },
    })
    expect(wrapper.find('iframe').exists()).toBe(false)
    expect(wrapper.get('[role="status"]').text()).toBe('Unsupported on mobile')
  })

  it('brokers only versioned, size-limited messages from its own frame', async () => {
    const wrapper = mount(SandboxPluginFrame, {
      props: {
        src: 'nevoplugin://0123456789abcdef0123456789abcdef/view.html',
        pluginId: 'plugin.frame',
        locale: 'en',
        theme: 'light',
      },
    })
    const frame = wrapper.get('iframe').element
    const source = {} as Window
    Object.defineProperty(frame, 'contentWindow', { configurable: true, value: source })
    const dispatchMessage = (data: unknown, messageSource: Window | null = source) => {
      const event = new Event('message')
      Object.defineProperties(event, {
        data: { value: data },
        source: { value: messageSource },
      })
      globalThis.dispatchEvent(event)
    }

    dispatchMessage({ protocolVersion: '2.0', type: 'select', payload: { id: 1 } })
    dispatchMessage({
      protocolVersion: '2.0',
      type: 'oversized',
      payload: { value: 'x'.repeat(256 * 1024) },
    })
    dispatchMessage(
      { protocolVersion: '2.0', type: 'foreign', payload: null },
      {} as Window,
    )
    await wrapper.vm.$nextTick()

    expect(wrapper.emitted('event')).toEqual([
      [{ type: 'select', payload: { id: 1 } }],
    ])
  })

  it('sends route and params on ready and returns invokeResult for invoke messages', async () => {
    const postMessage = vi.fn()
    const wrapper = mount(SandboxPluginFrame, {
      props: {
        src: 'nevoplugin://0123456789abcdef0123456789abcdef/view.html',
        pluginId: 'plugin.frame',
        locale: 'ru',
        theme: 'dark',
        route: '/workspace/plugin/plugin.frame/boards/42',
        params: { boardId: '42' },
        invokeHandler: async ({ type, payload }) => ({ okType: type, got: payload }),
      },
    })
    const frame = wrapper.get('iframe').element
    const source = { postMessage } as unknown as Window
    Object.defineProperty(frame, 'contentWindow', { configurable: true, value: source })

    const dispatch = (data: unknown) => {
      const event = new Event('message')
      Object.defineProperties(event, { data: { value: data }, source: { value: source } })
      globalThis.dispatchEvent(event)
    }

    dispatch({ protocolVersion: '2.0', type: 'ready' })
    expect(postMessage).toHaveBeenCalledWith({
      protocolVersion: '2.0',
      type: 'context',
      pluginId: 'plugin.frame',
      locale: 'ru',
      theme: 'dark',
      route: '/workspace/plugin/plugin.frame/boards/42',
      params: { boardId: '42' },
    }, '*')

    dispatch({
      protocolVersion: '2.0',
      type: 'invoke',
      payload: { requestId: 'pv-1', type: 'fetchBoard', payload: { id: 42 } },
    })
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(postMessage).toHaveBeenLastCalledWith({
      protocolVersion: '2.0',
      type: 'invokeResult',
      payload: { requestId: 'pv-1', ok: true, result: { okType: 'fetchBoard', got: { id: 42 } } },
    }, '*')
  })

  it('drops stale invokeResult when iframe src changes before invoke resolves', async () => {
    const postMessage = vi.fn()
    let resolveInvoke!: (value: unknown) => void
    const invokeHandler = vi.fn(() => new Promise(resolve => {
      resolveInvoke = resolve
    }))
    const wrapper = mount(SandboxPluginFrame, {
      props: {
        src: 'nevoplugin://0123456789abcdef0123456789abcdef/view-a.html',
        pluginId: 'plugin.a',
        locale: 'en',
        theme: 'light',
        invokeHandler,
      },
    })
    const frame = wrapper.get('iframe').element
    const source = { postMessage } as unknown as Window
    Object.defineProperty(frame, 'contentWindow', { configurable: true, value: source })

    const event = new Event('message')
    Object.defineProperties(event, {
      data: {
        value: {
          protocolVersion: '2.0',
          type: 'invoke',
          payload: { requestId: 'pv-stale', type: 'slowOp', payload: null },
        },
      },
      source: { value: source },
    })
    globalThis.dispatchEvent(event)

    await wrapper.setProps({
      src: 'nevoplugin://fedcba9876543210fedcba9876543210/view-b.html',
      pluginId: 'plugin.b',
    })
    resolveInvoke({ ok: true })
    await new Promise(resolve => setTimeout(resolve, 0))

    expect(postMessage).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: 'invokeResult' }),
      '*',
    )
  })

  it('rejects oversized invoke messages with invokeResult and blocks invalid reactive src updates', async () => {
    const postMessage = vi.fn()
    const wrapper = mount(SandboxPluginFrame, {
      props: {
        src: 'nevoplugin://0123456789abcdef0123456789abcdef/view.html',
        pluginId: 'plugin.frame',
        locale: 'en',
        theme: 'light',
      },
    })
    const frame = wrapper.get('iframe').element
    const source = { postMessage } as unknown as Window
    Object.defineProperty(frame, 'contentWindow', { configurable: true, value: source })

    const event = new Event('message')
    Object.defineProperties(event, {
      data: {
        value: {
          protocolVersion: '2.0',
          type: 'invoke',
          payload: { requestId: 'pv-big', type: 'save', payload: { data: 'x'.repeat(256 * 1024) } },
        },
      },
      source: { value: source },
    })
    globalThis.dispatchEvent(event)

    expect(postMessage).toHaveBeenCalledWith({
      protocolVersion: '2.0',
      type: 'invokeResult',
      payload: {
        requestId: 'pv-big',
        ok: false,
        error: 'Plugin view invoke payload exceeds limit',
      },
    }, '*')

    await wrapper.setProps({ src: 'https://evil.example/frame.html' })
    expect(wrapper.find('iframe').exists()).toBe(false)
    expect(wrapper.find('[role="status"]').exists()).toBe(true)
  })
})
