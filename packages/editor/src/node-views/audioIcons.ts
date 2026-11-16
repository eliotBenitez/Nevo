import type { EditorIconName, EditorUiHost } from './uiHost'

/** Icon buttons for the audio views; icons are skipped when no UI host is provided. */
export function createAudioIcons(ui?: EditorUiHost) {
  const cleanups = new WeakMap<HTMLElement, () => void>()
  const set = (mount: HTMLElement, name: EditorIconName) => {
    if (ui) cleanups.set(mount, ui.icon(mount, name))
  }
  const clear = (mount: HTMLElement) => {
    cleanups.get(mount)?.()
    cleanups.delete(mount)
  }
  const button = (label: string, icon: EditorIconName, className: string) => {
    const el = document.createElement('button')
    el.type = 'button'
    el.className = className
    el.setAttribute('aria-label', label)
    const mount = document.createElement('span')
    mount.setAttribute('aria-hidden', 'true')
    el.append(mount)
    set(mount, icon)
    return el
  }
  return { set, clear, button }
}
