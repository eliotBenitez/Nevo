import type { Node as PMNode } from 'prosemirror-model'
import type { EditorView, NodeView } from 'prosemirror-view'
import { resolveNodePosition, type CoreNodeViewOptions, type NodeViewPosition } from './utils'

function autoResizeTextarea(el: HTMLTextAreaElement) {
  el.style.height = 'auto'
  el.style.height = `${Math.max(el.scrollHeight, 36)}px`
}

function translate(
  options: CoreNodeViewOptions | undefined,
  key: string,
  fallback: string,
): string {
  const value = options?.t?.(key)
  return value && value !== key ? value : fallback
}

export function createFlashcardNodeView(
  initialNode: PMNode,
  view: EditorView,
  getPos: NodeViewPosition,
  options?: CoreNodeViewOptions,
): NodeView {
  let currentNode = initialNode

  const dom = document.createElement('div')
  dom.className = 'nv-flashcard-block'
  dom.dataset.type = 'flashcard-block'
  dom.setAttribute('contenteditable', 'false')

  const header = document.createElement('div')
  header.className = 'nv-flashcard-block__header'

  const titleEl = document.createElement('span')
  titleEl.className = 'nv-flashcard-block__title'
  titleEl.textContent = translate(options, 'editor.flashcard.title', 'Flashcard')

  const controls = document.createElement('div')
  controls.className = 'nv-flashcard-block__controls'

  const reverseBtn = document.createElement('button')
  reverseBtn.type = 'button'
  reverseBtn.className = 'nv-flashcard-block__btn'
  reverseBtn.title = translate(options, 'editor.flashcard.reverseTooltip', 'Create reverse card too')

  const removeBtn = document.createElement('button')
  removeBtn.type = 'button'
  removeBtn.className = 'nv-flashcard-block__btn nv-flashcard-block__btn--danger'
  removeBtn.textContent = '×'
  removeBtn.title = translate(options, 'editor.flashcard.removeTooltip', 'Remove flashcard')
  removeBtn.setAttribute('aria-label', removeBtn.title)

  controls.append(reverseBtn, removeBtn)
  header.append(titleEl, controls)

  const body = document.createElement('div')
  body.className = 'nv-flashcard-block__body'

  const frontField = document.createElement('label')
  frontField.className = 'nv-flashcard-block__field'
  const frontLabel = document.createElement('span')
  frontLabel.className = 'nv-flashcard-block__label'
  frontLabel.textContent = translate(options, 'editor.flashcard.frontLabel', 'Front')
  const frontInput = document.createElement('textarea')
  frontInput.className = 'nv-flashcard-block__input'
  frontInput.rows = 1
  frontInput.placeholder = translate(options, 'editor.flashcard.frontPlaceholder', 'Question or prompt…')
  frontField.append(frontLabel, frontInput)

  const backField = document.createElement('label')
  backField.className = 'nv-flashcard-block__field'
  const backLabel = document.createElement('span')
  backLabel.className = 'nv-flashcard-block__label'
  backLabel.textContent = translate(options, 'editor.flashcard.backLabel', 'Back')
  const backInput = document.createElement('textarea')
  backInput.className = 'nv-flashcard-block__input'
  backInput.rows = 1
  backInput.placeholder = translate(options, 'editor.flashcard.backPlaceholder', 'Answer…')
  backField.append(backLabel, backInput)

  body.append(frontField, backField)
  dom.append(header, body)

  function syncFromNode(node: PMNode) {
    currentNode = node
    const front = typeof node.attrs.front === 'string' ? node.attrs.front : ''
    const back = typeof node.attrs.back === 'string' ? node.attrs.back : ''
    const reversed = Boolean(node.attrs.reversed)

    if (document.activeElement !== frontInput && frontInput.value !== front) {
      frontInput.value = front
    }
    if (document.activeElement !== backInput && backInput.value !== back) {
      backInput.value = back
    }
    reverseBtn.textContent = reversed
      ? translate(options, 'editor.flashcard.twoSided', '2-sided')
      : translate(options, 'editor.flashcard.oneSided', '1-sided')
    reverseBtn.classList.toggle('is-active', reversed)
    reverseBtn.setAttribute('aria-pressed', reversed ? 'true' : 'false')
    autoResizeTextarea(frontInput)
    autoResizeTextarea(backInput)
  }

  function updateAttrs(patch: Record<string, unknown>) {
    const pos = resolveNodePosition(getPos)
    if (typeof pos !== 'number') return
    const nextAttrs = {
      ...currentNode.attrs,
      ...patch,
    }
    view.dispatch(view.state.tr.setNodeMarkup(pos, undefined, nextAttrs))
  }

  function onFrontInput() {
    autoResizeTextarea(frontInput)
    updateAttrs({ front: frontInput.value })
  }

  function onBackInput() {
    autoResizeTextarea(backInput)
    updateAttrs({ back: backInput.value })
  }

  function onToggleReverse(event: MouseEvent) {
    event.preventDefault()
    event.stopPropagation()
    updateAttrs({ reversed: !currentNode.attrs.reversed })
  }

  function onRemove(event: MouseEvent) {
    event.preventDefault()
    event.stopPropagation()
    const pos = resolveNodePosition(getPos)
    if (typeof pos !== 'number') return
    view.dispatch(view.state.tr.delete(pos, pos + currentNode.nodeSize).scrollIntoView())
    view.focus()
  }

  frontInput.addEventListener('input', onFrontInput)
  backInput.addEventListener('input', onBackInput)
  reverseBtn.addEventListener('click', onToggleReverse)
  removeBtn.addEventListener('click', onRemove)

  syncFromNode(initialNode)

  return {
    dom,
    update(nextNode) {
      if (nextNode.type !== currentNode.type) return false
      syncFromNode(nextNode)
      return true
    },
    stopEvent(event) {
      const target = event.target
      return target instanceof HTMLElement && Boolean(target.closest('textarea, input, button'))
    },
    ignoreMutation() {
      return true
    },
    destroy() {
      frontInput.removeEventListener('input', onFrontInput)
      backInput.removeEventListener('input', onBackInput)
      reverseBtn.removeEventListener('click', onToggleReverse)
      removeBtn.removeEventListener('click', onRemove)
    },
  }
}
