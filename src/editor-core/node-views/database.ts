import type { Node as PMNode } from 'prosemirror-model'
import type { EditorView, NodeView } from 'prosemirror-view'
import {
  normalizeDatabaseData,
  type DatabaseBlockData,
} from '../../types/database-block'
import {
  resolveNodePosition,
  type CoreNodeViewOptions,
  type NodeViewPosition,
} from './utils'
import type { EditorDatabaseBlockProps, MountedWidget } from './uiHost'
import {
  createViewportRenderController,
  type ViewportRenderController,
} from './viewportRenderController'

export function createDatabaseNodeView(
  node: PMNode,
  view: EditorView,
  getPos: NodeViewPosition,
  options?: CoreNodeViewOptions,
): NodeView {
  const t = options?.t || ((key: string) => key)
  const dom = document.createElement('div')
  dom.className = 'nv-database-block'
  // The node is `draggable: true` but moves only via the pointer-based block handle, so any native
  // drag starting inside is unwanted. On Android a long press would otherwise drag the whole block,
  // and a tall table or timeline exceeds the GPU texture limit, so the app stops responding.
  const onDragStart = (event: DragEvent) => {
    event.preventDefault()
    event.stopPropagation()
  }
  dom.addEventListener('dragstart', onDragStart)

  let currentNode = node
  let viewportController: ViewportRenderController | null = null
  let widget: MountedWidget<EditorDatabaseBlockProps> | null = null

  const readData = (source: PMNode): DatabaseBlockData => normalizeDatabaseData(source.attrs.data)

  const writeData = (next: DatabaseBlockData): void => {
    const position = resolveNodePosition(getPos)
    if (typeof position !== 'number') return
    view.dispatch(view.state.tr.setNodeMarkup(position, undefined, { ...currentNode.attrs, data: next }))
  }

  const removeSelf = (): void => {
    const position = resolveNodePosition(getPos)
    if (typeof position !== 'number') return
    view.dispatch(view.state.tr.delete(position, position + currentNode.nodeSize).scrollIntoView())
  }

  const mount = (): void => {
    if (!options?.ui) return
    const props: EditorDatabaseBlockProps = {
      data: readData(currentNode),
      t,
      onChange: writeData,
      onRequestDelete: removeSelf,
    }
    if (widget) widget.update(props)
    else widget = options.ui.databaseBlock(dom, props)
  }

  const unmount = (): void => {
    widget?.destroy()
    widget = null
  }

  viewportController = createViewportRenderController(dom, {
    render: mount,
    suspend: unmount,
    initialPlaceholderHeight: 220,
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
      dom.removeEventListener('dragstart', onDragStart)
      viewportController?.destroy()
      unmount()
    },
  }
}
