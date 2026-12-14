const ZOOM_KEY_CODES = new Set([
  'Equal',
  'Minus',
  'Digit0',
  'NumpadAdd',
  'NumpadSubtract',
  'Numpad0',
])

const ZOOM_KEYS = new Set(['+', '=', '-', '_', '0'])

/**
 * Blocks user-initiated global webview/browser zooming (Ctrl/Cmd + wheel,
 * trackpad/Safari pinch gestures, and browser zoom hotkeys) while leaving
 * propagation intact so canvas, draw, graph, notebook, and PDF views keep
 * handling their own local zoom.
 */
export function installGlobalZoomGuard(target: Window = window): () => void {
  const onWheel = (event: WheelEvent) => {
    if (event.ctrlKey || event.metaKey) {
      event.preventDefault()
    }
  }

  const onGesture = (event: Event) => {
    event.preventDefault()
  }

  const onKeydown = (event: KeyboardEvent) => {
    if (event.defaultPrevented) return
    if (!(event.ctrlKey || event.metaKey) || event.altKey) return
    if (ZOOM_KEY_CODES.has(event.code) || ZOOM_KEYS.has(event.key)) {
      event.preventDefault()
    }
  }

  target.addEventListener('wheel', onWheel, { capture: true, passive: false })
  target.addEventListener('gesturestart', onGesture, { capture: true, passive: false })
  target.addEventListener('gesturechange', onGesture, { capture: true, passive: false })
  target.addEventListener('gestureend', onGesture, { capture: true, passive: false })
  target.addEventListener('keydown', onKeydown)

  return () => {
    target.removeEventListener('wheel', onWheel, true)
    target.removeEventListener('gesturestart', onGesture, true)
    target.removeEventListener('gesturechange', onGesture, true)
    target.removeEventListener('gestureend', onGesture, true)
    target.removeEventListener('keydown', onKeydown)
  }
}
