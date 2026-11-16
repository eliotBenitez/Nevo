import type { Node as PMNode } from 'prosemirror-model'
import type { EditorView, NodeView } from 'prosemirror-view'
import { normalizeQueryBlockData, type QueryBlockData } from '../schema/queryBlockData'
import { resolveNodePosition, selectNodeAt, type CoreNodeViewOptions, type NodeViewPosition } from './utils'
import type { EditorQueryBlockProps, MountedWidget } from './uiHost'
import {
  createViewportRenderController,
  type ViewportRenderController,
} from './viewportRenderController'

export function createQueryNodeView(
  node: PMNode,
  view: EditorView,
  getPos: NodeViewPosition,
  options?: CoreNodeViewOptions,
): NodeView {
  const t = options?.t || ((key: string) => key)
  const dom = document.createElement('div')
  dom.className = 'nv-query-block'

  let currentNode = node
  let viewportController: ViewportRenderController | null = null
  let widget: MountedWidget<EditorQueryBlockProps> | null = null

  const readData = (source: PMNode): QueryBlockData => normalizeQueryBlockData(source.attrs.data)

  // Editing and deletion go through the block-handle and the query popover
  // (useQueryEditor), which dispatch ProseMirror transactions directly on the
  // live view — mirroring the mermaid_block popover pattern. This node view
  // only needs to render results and request the popover to open.
  const requestEdit = (event?: MouseEvent): void => {
    const position = resolveNodePosition(getPos)
    if (typeof position !== 'number') return
    selectNodeAt(view, position)
    const anchorRect = event
      ? new DOMRect(event.clientX - 5, event.clientY - 5, 10, 10)
      : dom.getBoundingClientRect()
    options?.onRequestQueryEdit?.({ view, position, node: currentNode, anchorRect })
  }

  const mount = (): void => {
    if (!options?.ui) return
    const props: EditorQueryBlockProps = {
      data: readData(currentNode),
      t,
      onQueryNotes: options.onQueryNotes,
      onOpenNote: options.onNoteEmbedOpen,
      onEditRequest: requestEdit,
    }
    if (widget) widget.update(props)
    else widget = options.ui.queryBlock(dom, props)
  }

  const unmount = (): void => {
    widget?.destroy()
    widget = null
  }

  viewportController = createViewportRenderController(dom, {
    render: mount,
    suspend: unmount,
    initialPlaceholderHeight: 180,
  })

  return {
    dom,
    stopEvent() {
      return true
    },
    ignoreMutation() {
      return true
    },
    update(nextNode) {
      if (nextNode.type !== currentNode.type) return false
      currentNode = nextNode
      viewportController?.requestRender()
      return true
    },
    destroy() {
      viewportController?.destroy()
      unmount()
    },
  }
}
