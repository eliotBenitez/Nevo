import type { Node as PMNode } from 'prosemirror-model'
import type { EditorView, NodeView } from 'prosemirror-view'
import { resolveNodePosition, getStringAttr, renderNodeOverflowMenu, type CoreNodeViewOptions, type NodeViewPosition } from './utils'
import type { EditorPdfPreviewProps, EditorPopupMenuProps, MountedWidget } from './uiHost'

function getMimeCategory(mime: string): string {
  if (mime === 'application/pdf') return 'pdf'
  if (mime.startsWith('audio/')) return 'audio'
  if (mime.startsWith('video/')) return 'video'
  if (mime.startsWith('image/')) return 'image'
  if (mime.includes('zip') || mime.includes('rar') || mime.includes('tar') || mime.includes('7z') || mime.includes('gzip')) return 'archive'
  if (mime.includes('word') || mime.includes('document')) return 'document'
  if (mime.includes('sheet') || mime.includes('excel') || mime.includes('spreadsheet')) return 'spreadsheet'
  if (mime.includes('presentation') || mime.includes('powerpoint')) return 'slides'
  if (mime.startsWith('text/')) return 'text'
  return 'generic'
}

const CATEGORY_LABELS: Record<string, string> = {
  pdf: 'PDF', audio: 'Audio', video: 'Video', image: 'Image',
  archive: 'Archive', document: 'Doc', spreadsheet: 'Sheet',
  slides: 'Slides', text: 'Text', generic: 'File',
}

function formatFileSize(bytes: number): string {
  if (!bytes || bytes <= 0) return ''
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1073741824) return `${(bytes / 1048576).toFixed(1)} MB`
  return `${(bytes / 1073741824).toFixed(1)} GB`
}

export function createFileNodeView(
  node: PMNode,
  view: EditorView,
  getPos: NodeViewPosition,
  options?: CoreNodeViewOptions,
): NodeView {
  const t = options?.t || ((key: string) => key)
  const dom = document.createElement('div')
  dom.className = 'nv-file-block'

  const card = document.createElement('div')
  card.className = 'nv-file-card'

  const iconEl = document.createElement('div')
  iconEl.className = 'nv-file-icon'

  const info = document.createElement('div')
  info.className = 'nv-file-info'

  const nameEl = document.createElement('span')
  nameEl.className = 'nv-file-name'

  const sizeEl = document.createElement('span')
  sizeEl.className = 'nv-file-size'

  info.append(nameEl, sizeEl)

  const moreBtnContainer = document.createElement('div')
  moreBtnContainer.className = 'nv-file-more-container'

  card.append(iconEl, info, moreBtnContainer)
  dom.append(card)

  let currentNode = node
  let previewEl: HTMLIFrameElement | null = null
  let previewContainer: HTMLDivElement | null = null
  let previewWidget: MountedWidget<EditorPdfPreviewProps> | null = null
  let previewRetry: ReturnType<typeof setTimeout> | null = null

  const clearPreviewRetry = () => {
    if (previewRetry) { clearTimeout(previewRetry); previewRetry = null }
  }

  const onPreviewMouseDown = (event: MouseEvent) => {
    const target = event.target instanceof Element ? event.target : null
    if (target?.closest('input, textarea, select, button')) return
    if (document.activeElement === view.dom) {
      ;(view.dom as HTMLElement).blur()
    }
  }

  let pressedInsidePreview = false

  const syncDomDraggableForPress = (event: Event) => {
    pressedInsidePreview = Boolean(previewContainer?.contains(event.target as Node | null))
    dom.draggable = !pressedInsidePreview
  }

  const onDomDragStart = (event: DragEvent) => {
    if (pressedInsidePreview || previewContainer?.contains(event.target as Node | null)) {
      event.preventDefault()
      event.stopPropagation()
    }
  }

  const onPreviewDragStart = (event: DragEvent) => {
    event.preventDefault()
  }

  const teardownPreviewContainer = () => {
    pressedInsidePreview = false
    dom.draggable = true
    previewWidget?.destroy()
    previewWidget = null
    if (previewContainer) {
      previewContainer.removeEventListener('mousedown', onPreviewMouseDown)
      previewContainer.removeEventListener('dragstart', onPreviewDragStart)
      previewContainer.remove()
      previewContainer = null
    }
  }

  // Prefer the app-supplied PdfViewerView widget; fall back to the localhost media iframe when absent.
  const syncPreview = (src: string, show: boolean, attempt = 0) => {
    clearPreviewRetry()
    if (!show) {
      teardownPreviewContainer()
      previewEl?.remove()
      previewEl = null
      return
    }
    if (options?.ui?.pdfPreview) {
      previewEl?.remove()
      previewEl = null
      if (!previewContainer) {
        previewContainer = document.createElement('div')
        previewContainer.className = 'nv-file-preview nv-file-preview--pdf'
        previewContainer.contentEditable = 'false'
        previewContainer.tabIndex = -1
        previewContainer.draggable = false
        previewContainer.addEventListener('mousedown', onPreviewMouseDown)
        previewContainer.addEventListener('dragstart', onPreviewDragStart)
        dom.append(previewContainer)
      }
      const previewProps: EditorPdfPreviewProps = {
        src,
        filename: getStringAttr(currentNode, 'filename') || 'PDF',
      }
      if (previewWidget) {
        previewWidget.update(previewProps)
      } else {
        previewWidget = options.ui.pdfPreview(previewContainer, previewProps)
      }
      return
    }
    const url = options?.resolveMediaSrc?.(src) ?? null
    if (!url) {
      // Media server not ready yet; give up after ~6s like the media node view.
      if (attempt < 40 && options?.resolveMediaSrc) previewRetry = setTimeout(() => syncPreview(src, show, attempt + 1), 150)
      return
    }
    if (!previewEl) {
      previewEl = document.createElement('iframe')
      previewEl.className = 'nv-file-preview'
      previewEl.loading = 'lazy'
      dom.append(previewEl)
    }
    previewEl.title = getStringAttr(currentNode, 'filename') || 'PDF'
    if (previewEl.getAttribute('src') !== url) previewEl.src = url
  }

  let overflowMenu: MountedWidget<EditorPopupMenuProps> | null = null
  const sync = () => {
    const src = getStringAttr(currentNode, 'src')
    const filename = getStringAttr(currentNode, 'filename')
    const mime = getStringAttr(currentNode, 'mime')
    const size = typeof currentNode.attrs.size === 'number' ? currentNode.attrs.size : 0
    const category = getMimeCategory(mime)

    dom.dataset.hasFile = src ? 'true' : 'false'
    iconEl.dataset.category = category
    iconEl.textContent = CATEGORY_LABELS[category] ?? 'File'
    nameEl.textContent = filename || (src ? 'File' : 'Attach a file…')
    sizeEl.textContent = src ? formatFileSize(size) : ''

    moreBtnContainer.style.display = src ? '' : 'none'

    const canPreview = Boolean(src) && category === 'pdf'
    const showPreview = canPreview && currentNode.attrs.preview === true
    syncPreview(src, showPreview)

    if (src) {
      overflowMenu = renderNodeOverflowMenu(options?.ui, overflowMenu, moreBtnContainer, [
        ...(canPreview
          ? [{
              label: t(showPreview ? 'media.hidePreview' : 'media.showPreview'),
              icon: showPreview ? 'EyeOff' as const : 'Eye' as const,
              action: onTogglePreview,
            },
            ...(options?.onOpenFileExternal
              ? [{
                  label: t('media.openExternal'),
                  icon: 'ExternalLink' as const,
                  action: onOpenExternal,
                }]
              : [])]
          : []),
        { label: t('media.replace'), icon: 'FolderOpen', action: onPick },
        { type: 'separator' },
        { label: t('media.remove'), icon: 'Trash2', danger: true, action: onRemove },
      ], 'nv-file-more-btn')
    } else {
      overflowMenu?.destroy()
      overflowMenu = null
    }
  }

  const onPick = () => {
    const position = resolveNodePosition(getPos)
    if (typeof position !== 'number') return
    options?.onRequestFileAsset?.({ view, position, attrs: currentNode.attrs })
  }

  const onOpen = () => {
    const src = getStringAttr(currentNode, 'src')
    if (!src) {
      onPick()
      return
    }
    const position = resolveNodePosition(getPos)
    if (typeof position !== 'number') return
    options?.onOpenFileAsset?.({ view, position, attrs: currentNode.attrs, src })
  }

  const onOpenExternal = () => {
    const src = getStringAttr(currentNode, 'src')
    if (!src) return
    const position = resolveNodePosition(getPos)
    if (typeof position !== 'number') return
    options?.onOpenFileExternal?.({ view, position, attrs: currentNode.attrs, src })
  }

  const onTogglePreview = () => {
    const position = resolveNodePosition(getPos)
    if (typeof position !== 'number') return
    view.dispatch(view.state.tr.setNodeMarkup(position, undefined, {
      ...currentNode.attrs,
      preview: currentNode.attrs.preview !== true,
    }))
  }

  const onRemove = () => {
    const position = resolveNodePosition(getPos)
    if (typeof position !== 'number') return
    view.dispatch(view.state.tr.delete(position, position + currentNode.nodeSize).scrollIntoView())
  }

  const onCardMouseDown = (event: MouseEvent) => {
    if (moreBtnContainer.contains(event.target as Node)) return
    event.preventDefault()
  }

  const onCardClick = (event: MouseEvent) => {
    if (event.button !== 0 || moreBtnContainer.contains(event.target as Node)) return
    event.preventDefault()
    event.stopPropagation()
    onOpen()
  }

  card.addEventListener('mousedown', onCardMouseDown)
  card.addEventListener('click', onCardClick)
  dom.addEventListener('pointerdown', syncDomDraggableForPress, true)
  dom.addEventListener('mousedown', syncDomDraggableForPress, true)
  dom.addEventListener('dragstart', onDomDragStart)

  sync()

  return {
    dom,
    stopEvent(event) {
      const target = event.target as Node | null
      return card.contains(target) || Boolean(previewContainer?.contains(target))
    },
    update(nextNode) {
      if (nextNode.type !== currentNode.type) return false
      currentNode = nextNode
      sync()
      return true
    },
    ignoreMutation() {
      return true
    },
    destroy() {
      card.removeEventListener('mousedown', onCardMouseDown)
      card.removeEventListener('click', onCardClick)
      dom.removeEventListener('pointerdown', syncDomDraggableForPress, true)
      dom.removeEventListener('mousedown', syncDomDraggableForPress, true)
      dom.removeEventListener('dragstart', onDomDragStart)
      clearPreviewRetry()
      teardownPreviewContainer()
      overflowMenu?.destroy()
      overflowMenu = null
    },
  }
}
