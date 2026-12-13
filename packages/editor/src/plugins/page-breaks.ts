import type { Node as PMNode } from 'prosemirror-model'
import { Plugin, PluginKey } from 'prosemirror-state'
import { Decoration, DecorationSet, type EditorView } from 'prosemirror-view'

export interface PageBreakEntry {
  blockId: string
  page: number
  guardText?: string
}

export interface PageBreaksPayload {
  enabled: boolean
  totalPages: number
  title: string
  profileLabel: string
  breaksByBlockId: Map<string, PageBreakEntry>
  guardsByBlockId: Map<string, string>
}

export interface PageBreaksPluginState {
  enabled: boolean
  totalPages: number
  title: string
  profileLabel: string
  breaksByBlockId: Map<string, PageBreakEntry>
  guardsByBlockId: Map<string, string>
  decorations: DecorationSet
}

export const pageBreaksPluginKey = new PluginKey<PageBreaksPluginState>('nevo-page-breaks')

function emptyState(): PageBreaksPluginState {
  return {
    enabled: false,
    totalPages: 1,
    title: '',
    profileLabel: '',
    breaksByBlockId: new Map(),
    guardsByBlockId: new Map(),
    decorations: DecorationSet.empty,
  }
}

function createBreakWidget(
  page: number,
  totalPages: number,
  title: string,
  profileLabel: string,
  guardText?: string,
): HTMLElement {
  const spacer = document.createElement('div')
  spacer.className = 'nv-page-break-spacer'
  spacer.setAttribute('contenteditable', 'false')
  spacer.setAttribute('aria-hidden', 'true')
  spacer.dataset.page = String(page)

  const prevFoot = document.createElement('div')
  prevFoot.className = 'nv-page-break-foot'
  const fill = document.createElement('div')
  fill.className = 'nv-page-break-fill'
  const prevFootLeft = document.createElement('span')
  prevFootLeft.textContent = title || 'Nevo'
  const prevFootRight = document.createElement('span')
  prevFootRight.textContent = `${page - 1} / ${Math.max(totalPages, page)}`
  prevFoot.append(prevFootLeft, prevFootRight)

  const gap = document.createElement('div')
  gap.className = 'nv-page-break-gap'

  const nextHead = document.createElement('div')
  nextHead.className = 'nv-page-break-head'
  const nextHeadLeft = document.createElement('span')
  nextHeadLeft.textContent = title || 'Nevo'
  const nextHeadRight = document.createElement('span')
  nextHeadRight.textContent = profileLabel.toUpperCase()
  nextHead.append(nextHeadLeft, nextHeadRight)

  spacer.append(fill, prevFoot, gap, nextHead)

  if (guardText) {
    const guard = document.createElement('span')
    guard.className = 'nv-page-guard-badge'
    guard.textContent = guardText
    spacer.appendChild(guard)
  }

  return spacer
}

function createGuardWidget(guardText: string): HTMLElement {
  const badge = document.createElement('div')
  badge.className = 'nv-page-guard-inline'
  badge.setAttribute('contenteditable', 'false')
  badge.setAttribute('aria-hidden', 'true')
  badge.textContent = guardText
  return badge
}

function buildDecorations(doc: PMNode, state: Omit<PageBreaksPluginState, 'decorations'>): DecorationSet {
  if (!state.enabled) return DecorationSet.empty
  if (state.breaksByBlockId.size === 0 && state.guardsByBlockId.size === 0) {
    return DecorationSet.empty
  }

  const decorations: Decoration[] = []
  doc.forEach((node, pos, index) => {
    const explicit = typeof node.attrs?.id === 'string' ? node.attrs.id.trim() : ''
    const id = explicit || `nevo-top-${index}`
    const br = state.breaksByBlockId.get(id)
    const guard = state.guardsByBlockId.get(id)
    if (br) {
      decorations.push(
        Decoration.widget(
          pos,
          () => createBreakWidget(br.page, state.totalPages, state.title, state.profileLabel, guard ?? br.guardText),
          { side: -1, ignoreSelection: true, key: `page-break-${id}-${br.page}-${state.totalPages}-${state.title}-${state.profileLabel}-${guard ?? br.guardText ?? ''}` },
        ),
      )
    } else if (guard) {
      decorations.push(
        Decoration.widget(
          pos,
          () => createGuardWidget(guard),
          { side: -1, ignoreSelection: true, key: `page-guard-${id}-${guard}` },
        ),
      )
    }
  })

  return decorations.length > 0 ? DecorationSet.create(doc, decorations) : DecorationSet.empty
}

export function createPageBreaksPlugin(): Plugin<PageBreaksPluginState> {
  return new Plugin<PageBreaksPluginState>({
    key: pageBreaksPluginKey,
    state: {
      init: () => emptyState(),
      apply(tr, prev) {
        const meta = tr.getMeta(pageBreaksPluginKey) as PageBreaksPayload | undefined
        if (meta) {
          const nextBase = {
            enabled: meta.enabled,
            totalPages: meta.totalPages,
            title: meta.title,
            profileLabel: meta.profileLabel,
            breaksByBlockId: meta.breaksByBlockId,
            guardsByBlockId: meta.guardsByBlockId,
          }
          return {
            ...nextBase,
            decorations: buildDecorations(tr.doc, nextBase),
          }
        }
        if (tr.docChanged && prev.enabled) {
          return {
            ...prev,
            decorations: prev.decorations.map(tr.mapping, tr.doc),
          }
        }
        return prev
      },
    },
    props: {
      decorations(state) {
        return pageBreaksPluginKey.getState(state)?.decorations ?? DecorationSet.empty
      },
    },
    view(view) {
      let frame = 0
      let measuredSheet: HTMLElement | null = null
      const measure = () => {
        const state = pageBreaksPluginKey.getState(view.state)
        const sheet = view.dom.closest<HTMLElement>('.doc-content--page-sheet')
        if (!state?.enabled || !sheet) {
          if (frame) cancelAnimationFrame(frame)
          frame = 0
          measuredSheet?.style.removeProperty('min-height')
          measuredSheet = null
          return
        }
        cancelAnimationFrame(frame)
        frame = requestAnimationFrame(() => {
          frame = 0
          if (view.isDestroyed || !pageBreaksPluginKey.getState(view.state)?.enabled) {
            measuredSheet?.style.removeProperty('min-height')
            measuredSheet = null
            return
          }
          const currentSheet = view.dom.closest<HTMLElement>('.doc-content--page-sheet')
          if (!currentSheet) {
            measuredSheet?.style.removeProperty('min-height')
            measuredSheet = null
            return
          }
          if (measuredSheet && measuredSheet !== currentSheet) measuredSheet.style.removeProperty('min-height')
          measuredSheet = currentSheet
          const pageHeight = currentSheet.getBoundingClientRect().width * (297 / 210)
          if (!Number.isFinite(pageHeight) || pageHeight <= 0) return
          const pageCount = Math.max(1, pageBreaksPluginKey.getState(view.state)?.totalPages ?? 1)
          const firstSpacer = view.dom.querySelector<HTMLElement>('.nv-page-break-spacer')
          const gapHeight = firstSpacer?.querySelector<HTMLElement>('.nv-page-break-gap')?.getBoundingClientRect().height ?? 18
          const sheetHeight = pageHeight * pageCount + gapHeight * (pageCount - 1)
          const currentMinHeight = Number.parseFloat(currentSheet.style.minHeight)
          if (!Number.isFinite(currentMinHeight) || Math.abs(currentMinHeight - sheetHeight) > 1) {
            currentSheet.style.minHeight = `${sheetHeight}px`
          }
          const sheetTop = currentSheet.getBoundingClientRect().top
          for (const spacer of view.dom.querySelectorAll<HTMLElement>('.nv-page-break-spacer')) {
            const fill = spacer.querySelector<HTMLElement>('.nv-page-break-fill')
            const foot = spacer.querySelector<HTMLElement>('.nv-page-break-foot')
            const gap = spacer.querySelector<HTMLElement>('.nv-page-break-gap')
            const head = spacer.querySelector<HTMLElement>('.nv-page-break-head')
            if (!fill || !foot || !gap || !head) continue
            const offset = spacer.getBoundingClientRect().top - sheetTop
            const footerHeight = foot.getBoundingClientRect().height
            const page = Math.max(2, Number(spacer.dataset.page) || 2)
            const targetGapY = (page - 1) * pageHeight + (page - 2) * gap.getBoundingClientRect().height
            const nextFillHeight = Math.max(0, targetGapY - offset - footerHeight)
            const fillHeight = fill.getBoundingClientRect().height
            if (Math.abs(nextFillHeight - fillHeight) > 1) fill.style.height = `${nextFillHeight}px`
          }
        })
      }
      const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
      observer?.observe(view.dom)
      measure()
      return {
        update: measure,
        destroy() {
          cancelAnimationFrame(frame)
          measuredSheet?.style.removeProperty('min-height')
          measuredSheet = null
          observer?.disconnect()
        },
      }
    },
  })
}

export function setPageBreaksState(view: EditorView, payload: PageBreaksPayload): void {
  if (!view || view.isDestroyed || !view.state?.tr || typeof view.dispatch !== 'function') return
  const tr = view.state.tr
    .setMeta(pageBreaksPluginKey, payload)
    .setMeta('addToHistory', false)
  view.dispatch(tr)
}
