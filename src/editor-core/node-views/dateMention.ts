import type { Node as PMNode } from 'prosemirror-model'
import type { EditorView, NodeView } from 'prosemirror-view'
import { formatDateMentionLabel, isPastDateMention } from '../../utils/dateMention'
import { parseDateOnly } from '../../utils/dateOnly'
import { getStringAttr, resolveNodePosition, selectNodeAt, type CoreNodeViewOptions, type NodeViewPosition } from './utils'

function documentLocale(): string | undefined {
  return (typeof document !== 'undefined' && document.documentElement.lang) || undefined
}

export function createDateMentionNodeView(node: PMNode, view: EditorView, getPos: NodeViewPosition, options?: CoreNodeViewOptions): NodeView {
  const dom = document.createElement('span')
  dom.className = 'nv-date-chip'
  dom.contentEditable = 'false'
  if (options?.onRequestDateMentionEdit) dom.dataset.editable = 'true'

  let currentNode = node

  const sync = () => {
    const iso = getStringAttr(currentNode, 'date')
    // An unparseable stored value is shown verbatim so no content is ever hidden.
    dom.textContent = formatDateMentionLabel(iso, documentLocale())
    dom.title = iso
    dom.classList.toggle('nv-date-chip--past', isPastDateMention(iso))
    dom.classList.toggle('nv-date-chip--invalid', parseDateOnly(iso) === null)
  }

  const onClick: EventListener = (event) => {
    if (!options?.onRequestDateMentionEdit) return
    event.preventDefault()
    event.stopPropagation()
    const position = resolveNodePosition(getPos)
    if (typeof position !== 'number') return
    selectNodeAt(view, position)
    options.onRequestDateMentionEdit({ view, position, node: currentNode, anchorRect: dom.getBoundingClientRect() })
  }

  dom.addEventListener('click', onClick)
  sync()

  return {
    dom,
    update(nextNode) {
      if (nextNode.type !== currentNode.type) return false
      currentNode = nextNode
      sync()
      return true
    },
    destroy() {
      dom.removeEventListener('click', onClick)
    },
  }
}
