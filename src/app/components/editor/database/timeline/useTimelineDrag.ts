import { getCurrentScope, onScopeDispose, shallowRef } from 'vue'
import type { DbTimelineConfig } from '../../../../../types/database-block'
import { shiftDay, type TimelineItem, type TimelineLayout } from './timelineLayout'

export interface TimelineDragState {
  recordId: string
  mode: 'move' | 'end'
  previewStartDay: number
  previewEndDay: number | null
  pointerY: number
}

export interface TimelineDates {
  startDay: number
  endDay: number | null
}

export interface TimelineDragOptions {
  layout: () => TimelineLayout
  config: () => DbTimelineConfig
  /** Converts a viewport Y into the layout's coordinate space (accounts for scroll/offset). */
  toLayoutY: (clientY: number) => number
  onCommit: (recordId: string, dates: TimelineDates) => void
}

const CLICK_SLOP = 4
const LONG_PRESS_MS = 400
const LONG_PRESS_SLOP = 8

/** Pointer-event drag (no HTML5 DnD: unreliable on WebKitGTK) plus Alt+Arrow keyboard shifting. */
export function useTimelineDrag(options: TimelineDragOptions) {
  const dragState = shallowRef<TimelineDragState | null>(null)
  let wasDragged = false
  let stop: (() => void) | null = null

  function begin(event: PointerEvent, item: TimelineItem, mode: 'move' | 'end') {
    if (event.button !== undefined && event.button > 0) return
    stop?.()
    // The mapping is frozen now so the layout reflowing under the pointer cannot move the target.
    const dayForY = options.layout().dayForY
    const grabDay = dayForY(options.toLayoutY(event.clientY))
    const startY = event.clientY
    const startX = event.clientX
    // Touch cards need a long press so a plain swipe keeps scrolling the page.
    const pending = event.pointerType === 'touch' && mode === 'move'
    const target = event.currentTarget as Element | null
    let lastY = startY
    let active = !pending
    let timer: ReturnType<typeof setTimeout> | null = null
    const base = mode === 'end' ? item.endDay ?? item.startDay : item.startDay
    let moved = false
    wasDragged = false

    const preview = (clientY: number): TimelineDragState => {
      const delta = dayForY(options.toLayoutY(clientY)) - grabDay
      if (mode === 'end') {
        return {
          recordId: item.recordId, mode, previewStartDay: item.startDay,
          previewEndDay: Math.max(item.startDay + 1, base + delta), pointerY: options.toLayoutY(clientY),
        }
      }
      return {
        recordId: item.recordId, mode, previewStartDay: item.startDay + delta,
        previewEndDay: item.endDay === null ? null : item.endDay + delta, pointerY: options.toLayoutY(clientY),
      }
    }
    const capture = () => {
      try {
        target?.setPointerCapture?.(event.pointerId)
      } catch { /* synthetic or already released pointers cannot be captured */ }
    }
    const activate = () => {
      timer = null
      active = true
      moved = true
      capture()
      dragState.value = preview(lastY)
      const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
      if (!reduced) {
        try { navigator.vibrate?.(10) } catch { /* haptics are optional */ }
      }
    }
    const onMove = (e: PointerEvent) => {
      lastY = e.clientY
      if (!active) {
        if (Math.abs(e.clientY - startY) > LONG_PRESS_SLOP || Math.abs(e.clientX - startX) > LONG_PRESS_SLOP) stop?.()
        return
      }
      if (!moved && Math.abs(e.clientY - startY) < CLICK_SLOP) return
      moved = true
      dragState.value = preview(e.clientY)
    }
    const finish = (commit: boolean) => {
      const state = dragState.value
      stop?.()
      dragState.value = null
      wasDragged = moved
      if (!commit || !moved || !state) return
      if (state.previewStartDay === item.startDay && state.previewEndDay === item.endDay) return
      options.onCommit(item.recordId, { startDay: state.previewStartDay, endDay: state.previewEndDay })
    }
    const onUp = () => finish(true)
    const onCancel = () => finish(false)
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      finish(false)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onCancel)
    window.addEventListener('keydown', onKey, true)
    const onTouchMove = (e: TouchEvent) => { if (active && e.cancelable) e.preventDefault() }
    const onContextMenu = (e: Event) => e.preventDefault()
    if (pending) {
      window.addEventListener('touchmove', onTouchMove, { passive: false })
      window.addEventListener('contextmenu', onContextMenu)
      timer = setTimeout(activate, LONG_PRESS_MS)
    }
    stop = () => {
      if (timer) clearTimeout(timer)
      window.removeEventListener('touchmove', onTouchMove)
      window.removeEventListener('contextmenu', onContextMenu)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onCancel)
      window.removeEventListener('keydown', onKey, true)
      stop = null
    }
    if (!pending) capture()
  }

  /** True once after a drag so the trailing click does not also open the record. */
  function consumeDragged(): boolean {
    const value = wasDragged
    wasDragged = false
    return value
  }

  function shiftByKeyboard(item: TimelineItem, event: KeyboardEvent): boolean {
    if (!event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return false
    const config = options.config()
    // In desc order the top of the axis is the latest date.
    const delta = (event.key === 'ArrowUp' ? -1 : 1) * (config.order === 'desc' ? -1 : 1)
    event.preventDefault()
    if (event.shiftKey) {
      if (!config.endField) return true
      let end = shiftDay(item.endDay ?? item.startDay, config.scale, delta)
      if (item.endDay === null && end <= item.startDay) end = shiftDay(item.startDay, config.scale, 1)
      options.onCommit(item.recordId, { startDay: item.startDay, endDay: end > item.startDay ? end : null })
      return true
    }
    const startDay = shiftDay(item.startDay, config.scale, delta)
    const shift = startDay - item.startDay
    options.onCommit(item.recordId, { startDay, endDay: item.endDay === null ? null : item.endDay + shift })
    return true
  }

  if (getCurrentScope()) onScopeDispose(() => stop?.())

  return { dragState, begin, consumeDragged, shiftByKeyboard, cancel: () => { stop?.(); dragState.value = null } }
}
