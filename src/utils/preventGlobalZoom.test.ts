import { afterEach, describe, expect, it, vi } from 'vitest'
import { installGlobalZoomGuard } from './preventGlobalZoom'

describe('preventGlobalZoom', () => {
  let cleanup: (() => void) | null = null

  afterEach(() => {
    cleanup?.()
    cleanup = null
    document.body.innerHTML = ''
  })

  it('prevents default on Ctrl/Meta + wheel while allowing plain wheel', () => {
    cleanup = installGlobalZoomGuard(window)

    const ctrlWheel = new WheelEvent('wheel', { ctrlKey: true, deltaY: -100, cancelable: true })
    window.dispatchEvent(ctrlWheel)
    expect(ctrlWheel.defaultPrevented).toBe(true)

    const metaWheel = new WheelEvent('wheel', { metaKey: true, deltaY: 100, cancelable: true })
    window.dispatchEvent(metaWheel)
    expect(metaWheel.defaultPrevented).toBe(true)

    const plainWheel = new WheelEvent('wheel', { deltaY: 100, cancelable: true })
    window.dispatchEvent(plainWheel)
    expect(plainWheel.defaultPrevented).toBe(false)
  })

  it('does not stop wheel propagation to children and still blocks default if a child stops propagation', () => {
    cleanup = installGlobalZoomGuard(window)

    const child = document.createElement('div')
    document.body.appendChild(child)

    const childWheel = vi.fn((event: WheelEvent) => {
      event.stopPropagation()
    })
    child.addEventListener('wheel', childWheel)

    const event = new WheelEvent('wheel', {
      ctrlKey: true,
      deltaY: -60,
      bubbles: true,
      cancelable: true,
    })
    child.dispatchEvent(event)

    expect(childWheel).toHaveBeenCalledTimes(1)
    expect(event.defaultPrevented).toBe(true)
  })

  it('prevents default on Safari/WebKit gesturestart, gesturechange, and gestureend events', () => {
    cleanup = installGlobalZoomGuard(window)

    for (const type of ['gesturestart', 'gesturechange', 'gestureend'] as const) {
      const event = new Event(type, { bubbles: true, cancelable: true })
      window.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(true)
    }
  })

  it('prevents default on browser zoom keyboard shortcuts unless Alt is held or already handled', () => {
    cleanup = installGlobalZoomGuard(window)

    const shortcuts: KeyboardEventInit[] = [
      { key: '=', code: 'Equal', ctrlKey: true },
      { key: '+', code: 'Equal', ctrlKey: true, shiftKey: true },
      { key: '-', code: 'Minus', ctrlKey: true },
      { key: '0', code: 'Digit0', ctrlKey: true },
      { key: '+', code: 'NumpadAdd', metaKey: true },
      { key: '-', code: 'NumpadSubtract', metaKey: true },
      { key: '0', code: 'Numpad0', metaKey: true },
    ]

    for (const init of shortcuts) {
      const event = new KeyboardEvent('keydown', { ...init, cancelable: true })
      window.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(true)
    }

    const altGr = new KeyboardEvent('keydown', {
      key: '=',
      code: 'Equal',
      ctrlKey: true,
      altKey: true,
      cancelable: true,
    })
    window.dispatchEvent(altGr)
    expect(altGr.defaultPrevented).toBe(false)

    const child = document.createElement('div')
    document.body.appendChild(child)
    child.addEventListener('keydown', (e) => e.preventDefault())

    const alreadyHandled = new KeyboardEvent('keydown', {
      key: '=',
      code: 'Equal',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    })
    const preventSpy = vi.spyOn(alreadyHandled, 'preventDefault')
    child.dispatchEvent(alreadyHandled)
    expect(preventSpy).toHaveBeenCalledTimes(1)

    const unrelated = new KeyboardEvent('keydown', {
      key: 'b',
      code: 'KeyB',
      ctrlKey: true,
      cancelable: true,
    })
    window.dispatchEvent(unrelated)
    expect(unrelated.defaultPrevented).toBe(false)
  })

  it('removes all listeners when cleanup is called', () => {
    cleanup = installGlobalZoomGuard(window)
    cleanup()
    cleanup = null

    const wheel = new WheelEvent('wheel', { ctrlKey: true, deltaY: -100, cancelable: true })
    window.dispatchEvent(wheel)
    expect(wheel.defaultPrevented).toBe(false)

    const gesture = new Event('gesturestart', { cancelable: true })
    window.dispatchEvent(gesture)
    expect(gesture.defaultPrevented).toBe(false)

    const key = new KeyboardEvent('keydown', { key: '=', code: 'Equal', ctrlKey: true, cancelable: true })
    window.dispatchEvent(key)
    expect(key.defaultPrevented).toBe(false)
  })
})
