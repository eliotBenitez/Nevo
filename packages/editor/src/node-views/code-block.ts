import { Compartment, EditorState, StateEffect, StateField, type Range } from '@codemirror/state'
import {
  Decoration,
  EditorView as CMView,
  drawSelection,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap as cmKeymap,
  lineNumbers,
  type DecorationSet,
} from '@codemirror/view'
import { bracketMatching, codeFolding, foldGutter, foldKeymap, indentOnInput, indentUnit } from '@codemirror/language'
import { defaultKeymap, indentWithTab, insertNewlineAndIndent } from '@codemirror/commands'
import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete'
import type { Node as PMNode } from 'prosemirror-model'
import type { EditorView as PMView, NodeView } from 'prosemirror-view'
import { findInNotePluginKey } from '../plugins/find-in-note'
import type { EditorIconName, EditorSelectProps, MountedWidget } from './uiHost'
import { createViewportRenderController } from './viewportRenderController'
import {
  addClickHandler,
  getStringAttr,
  resolveNodePosition,
  type CoreNodeViewOptions,
  type NodeViewPosition,
} from './utils'
import {
  DEFAULT_CODE_LANGUAGES,
  formatLanguageLabel,
  loadCodeMirrorLanguage,
  normalizeCodeLanguage,
} from './code-block/languages'
import { nevoCodeMirrorTheme, nevoHighlightStyle } from './code-block/theme'
import { applyExternalTextToCodeMirror, createProseMirrorBridge } from './code-block/sync'

const setFindDecorations = StateEffect.define<DecorationSet>()

const findHighlightField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(decorations, tr) {
    let next = tr.docChanged ? decorations.map(tr.changes) : decorations
    for (const effect of tr.effects) {
      if (effect.is(setFindDecorations)) {
        next = effect.value
      }
    }
    return next
  },
  provide: (field) => CMView.decorations.from(field),
})

export function createCodeBlockNodeView(
  node: PMNode,
  view: PMView,
  getPos: NodeViewPosition,
  options?: CoreNodeViewOptions,
): NodeView {
  const t = options?.t ?? ((key: string) => {
    switch (key) {
      case 'editor.codeBlock.plainText': return 'Plain text'
      case 'editor.codeBlock.languageAria': return 'Code language'
      case 'editor.codeBlock.copy': return 'Copy code'
      case 'editor.codeBlock.copied': return 'Copied'
      default: return key
    }
  })

  const dom = document.createElement('div')
  dom.className = 'nv-code-block'

  const controls = document.createElement('div')
  controls.className = 'nv-code-controls'

  const selectContainer = document.createElement('div')
  selectContainer.className = 'nv-code-lang-select'

  const copyBtn = document.createElement('button')
  copyBtn.type = 'button'
  copyBtn.className = 'nv-code-copy-btn'
  copyBtn.dataset.copied = 'false'

  const copyIconSlot = document.createElement('span')
  copyIconSlot.className = 'nv-code-copy-icon'
  copyBtn.append(copyIconSlot)

  controls.append(selectContainer, copyBtn)

  const surface = document.createElement('div')
  surface.className = 'nv-code-surface'
  dom.append(controls, surface)

  let currentNode = node
  let destroyed = false
  let updating = false
  let lastEditable = view.editable
  let languageRequestSeq = 0
  let loadedLanguageKey: string | null = null
  let copyTimer: number | null = null
  let copyIconCleanup: (() => void) | null = null
  let select: MountedWidget<EditorSelectProps> | null = null
  let cm: CMView | null = null
  let placeholder: HTMLPreElement | null = null

  const languageCompartment = new Compartment()
  const readOnlyCompartment = new Compartment()

  const baseLanguages = options?.codeLanguages ?? [...DEFAULT_CODE_LANGUAGES]
  const plainTextLabel = t('editor.codeBlock.plainText')

  const getNormalizedLanguage = () => normalizeCodeLanguage(getStringAttr(currentNode, 'language'))

  const updateLanguageAttribute = () => {
    const normalized = getNormalizedLanguage()
    if (normalized) dom.dataset.language = normalized
    else delete dom.dataset.language
  }

  const renderCopyButton = (copied: boolean) => {
    const label = copied ? t('editor.codeBlock.copied') : t('editor.codeBlock.copy')
    copyBtn.dataset.copied = copied ? 'true' : 'false'
    copyBtn.setAttribute('aria-label', label)
    copyBtn.title = label

    copyIconCleanup?.()
    copyIconCleanup = null

    if (options?.ui) {
      const iconName: EditorIconName = copied ? 'Check' : 'Copy'
      copyIconCleanup = options.ui.icon(copyIconSlot, iconName, 13)
    } else {
      copyIconSlot.textContent = copied ? '✓' : 'Copy'
    }
  }

  const updateSelect = () => {
    if (!options?.ui) return
    const currentLang = getNormalizedLanguage()
    const optionValues = new Set(baseLanguages.map((lang) => normalizeCodeLanguage(lang)))
    const selectOptions = [
      { value: '', label: plainTextLabel },
      ...baseLanguages.map((lang) => {
        const value = normalizeCodeLanguage(lang)
        return { value, label: formatLanguageLabel(value, plainTextLabel) }
      }),
    ]
    if (currentLang && !optionValues.has(currentLang)) {
      selectOptions.push({ value: currentLang, label: formatLanguageLabel(currentLang, plainTextLabel) })
    }

    const props: EditorSelectProps = {
      value: currentLang,
      options: selectOptions,
      placeholder: plainTextLabel,
      minWidth: 0,
      ariaLabel: t('editor.codeBlock.languageAria'),
      disabled: !view.editable,
      onChange: (val) => {
        if (!view.editable) return
        const nextLanguage = val || null
        const position = resolveNodePosition(getPos)
        if (typeof position === 'number' && view.state.doc.nodeAt(position)?.type === currentNode.type) {
          view.dispatch(
            view.state.tr.setNodeMarkup(position, undefined, { ...currentNode.attrs, language: nextLanguage }),
          )
        }
      },
    }

    if (select) select.update(props)
    else select = options.ui.select(selectContainer, props)
  }

  const bridge = createProseMirrorBridge({
    pmView: view,
    getPos,
    getNode: () => currentNode,
    getCm: () => cm!,
  })

  const renderPlaceholder = () => {
    if (!placeholder) {
      placeholder = document.createElement('pre')
      placeholder.className = 'nv-code-placeholder'
      placeholder.style.margin = '0'
      placeholder.style.padding = '12px 16px'
      placeholder.style.overflow = 'hidden'
      placeholder.style.fontFamily = 'var(--font-mono, monospace)'
      placeholder.style.fontSize = '13px'
      placeholder.style.lineHeight = '1.5'
      const code = document.createElement('code')
      placeholder.append(code)
      surface.append(placeholder)
    }
    const codeEl = placeholder.firstElementChild
    if (codeEl) codeEl.textContent = currentNode.textContent
  }

  const syncLanguage = async () => {
    if (!cm) return
    const activeCm = cm
    const langKey = getNormalizedLanguage()
    if (langKey === loadedLanguageKey) return
    loadedLanguageKey = langKey
    const reqId = ++languageRequestSeq

    if (!langKey) {
      activeCm.dispatch({ effects: languageCompartment.reconfigure([]) })
      return
    }

    const extension = await loadCodeMirrorLanguage(langKey)
    if (destroyed || reqId !== languageRequestSeq || cm !== activeCm) return
    activeCm.dispatch({ effects: languageCompartment.reconfigure(extension ? [extension] : []) })
  }

  let lastFindSignature = ''

  const syncFindHighlights = () => {
    if (!cm) return
    const findState = findInNotePluginKey.getState(view.state)
    const currentDecos = cm.state.field(findHighlightField)

    if (!findState || findState.matches.length === 0) {
      lastFindSignature = ''
      if (currentDecos.size > 0) {
        cm.dispatch({ effects: setFindDecorations.of(Decoration.none) })
      }
      return
    }

    const pos = resolveNodePosition(getPos)
    if (typeof pos !== 'number') return
    const contentStart = pos + 1
    const contentEnd = pos + currentNode.nodeSize - 1
    const cmLength = cm.state.doc.length

    const ranges: Range<Decoration>[] = []
    const sigParts: string[] = []
    findState.matches.forEach((match, index) => {
      if (match.to <= contentStart || match.from >= contentEnd) return
      const from = Math.max(0, Math.min(cmLength, match.from - contentStart))
      const to = Math.max(from, Math.min(cmLength, match.to - contentStart))
      if (from === to) return
      const active = index === findState.activeIndex
      sigParts.push(`${from}:${to}:${active ? 1 : 0}`)
      ranges.push(
        Decoration.mark({
          class: active ? 'nv-find-match nv-find-match--active' : 'nv-find-match',
        }).range(from, to),
      )
    })

    const signature = sigParts.join(',')
    if (signature === lastFindSignature) return
    lastFindSignature = signature

    if (ranges.length === 0 && currentDecos.size === 0) return
    cm.dispatch({ effects: setFindDecorations.of(Decoration.set(ranges, true)) })
  }

  const ensureMounted = (): CMView => {
    viewportController?.ensureActive()
    if (cm) return cm
    placeholder?.remove()
    placeholder = null
    lastEditable = view.editable
    loadedLanguageKey = null
    lastFindSignature = ''

    cm = new CMView({
      parent: surface,
      state: EditorState.create({
        doc: currentNode.textContent,
        extensions: [
          lineNumbers(),
          highlightActiveLine(),
          highlightActiveLineGutter(),
          drawSelection(),
          indentUnit.of('  '),
          indentOnInput(),
          bracketMatching(),
          closeBrackets(),
          codeFolding(),
          foldGutter(),
          nevoCodeMirrorTheme,
          nevoHighlightStyle,
          languageCompartment.of([]),
          readOnlyCompartment.of([
            EditorState.readOnly.of(!view.editable),
            CMView.editable.of(view.editable),
          ]),
          findHighlightField,
          cmKeymap.of([
            { key: 'ArrowUp', run: () => bridge.maybeEscape('line', -1) },
            { key: 'ArrowDown', run: () => bridge.maybeEscape('line', 1) },
            { key: 'ArrowLeft', run: () => bridge.maybeEscape('char', -1) },
            { key: 'ArrowRight', run: () => bridge.maybeEscape('char', 1) },
            { key: 'Mod-Enter', run: () => bridge.exitCodeBlock() },
            { key: 'Ctrl-Enter', run: () => bridge.exitCodeBlock() },
            { key: 'Shift-Enter', run: insertNewlineAndIndent },
            { key: 'Backspace', run: () => bridge.deleteEmptyOnBackspace() },
            { key: 'Mod-z', run: () => bridge.forwardUndo() },
            { key: 'Mod-Shift-z', run: () => bridge.forwardRedo() },
            { key: 'Mod-y', run: () => bridge.forwardRedo() },
            indentWithTab,
            ...closeBracketsKeymap,
            ...foldKeymap,
            ...defaultKeymap,
          ]),
          CMView.updateListener.of((update) => {
            if (updating) return
            if (update.docChanged) {
              bridge.forwardDocUpdate(update)
            } else if (update.selectionSet) {
              bridge.forwardSelection()
            }
          }),
        ],
      }),
    })

    updateSelect()
    void syncLanguage()
    syncFindHighlights()
    return cm
  }

  const suspendMounted = () => {
    if (cm) {
      cm.destroy()
      cm = null
    }
    select?.destroy()
    select = null
    loadedLanguageKey = null
    lastFindSignature = ''
    renderPlaceholder()
  }

  const onCopyClick = (event: MouseEvent) => {
    event.preventDefault()
    event.stopPropagation()

    const text = currentNode.textContent
    try {
      const result = navigator.clipboard?.writeText(text)
      if (result && typeof result.catch === 'function') {
        result.catch(() => {})
      }
    } catch {
      // Clipboard API may be unavailable in restricted contexts.
    }

    renderCopyButton(true)
    if (copyTimer !== null) window.clearTimeout(copyTimer)
    copyTimer = window.setTimeout(() => {
      copyTimer = null
      if (!destroyed) renderCopyButton(false)
    }, 1800)
  }

  const syncEditable = () => {
    if (!cm || view.editable === lastEditable) return
    lastEditable = view.editable
    cm.dispatch({
      effects: readOnlyCompartment.reconfigure([
        EditorState.readOnly.of(!view.editable),
        CMView.editable.of(view.editable),
      ]),
    })
    updateSelect()
  }

  const onContainerInteractionCapture = () => {
    ensureMounted()
    syncEditable()
  }

  dom.addEventListener('focusin', onContainerInteractionCapture, true)
  dom.addEventListener('mousedown', onContainerInteractionCapture, true)
  const removeCopyHandler = addClickHandler(copyBtn, onCopyClick)

  updateLanguageAttribute()
  renderCopyButton(false)

  let viewportController: ReturnType<typeof createViewportRenderController> | null = null
  if (typeof IntersectionObserver === 'undefined') {
    ensureMounted()
  } else {
    renderPlaceholder()
    const lineCount = Math.max(1, currentNode.textContent.split('\n').length)
    viewportController = createViewportRenderController(dom, {
      initialPlaceholderHeight: Math.min(480, Math.max(76, lineCount * 20 + 44)),
      render: () => {
        ensureMounted()
      },
      suspend: () => {
        suspendMounted()
      },
    })
  }

  return {
    dom,
    update(nextNode) {
      if (nextNode.type !== currentNode.type) return false
      const prevLanguage = getNormalizedLanguage()
      currentNode = nextNode
      const nextLanguage = getNormalizedLanguage()

      updateLanguageAttribute()

      if (cm) {
        updating = true
        try {
          applyExternalTextToCodeMirror(cm, currentNode.textContent)
        } finally {
          updating = false
        }

        if (nextLanguage !== prevLanguage) {
          void syncLanguage()
          updateSelect()
        }

        syncEditable()
        syncFindHighlights()
      } else {
        renderPlaceholder()
      }
      return true
    },
    setSelection(anchor, head) {
      const activeCm = ensureMounted()
      syncEditable()
      if (activeCm.composing) return
      const max = activeCm.state.doc.length
      const clampedAnchor = Math.max(0, Math.min(anchor, max))
      const clampedHead = Math.max(0, Math.min(head, max))
      if (!activeCm.hasFocus) activeCm.focus()
      const current = activeCm.state.selection.main
      if (current.anchor === clampedAnchor && current.head === clampedHead) return
      updating = true
      try {
        activeCm.dispatch({ selection: { anchor: clampedAnchor, head: clampedHead } })
      } finally {
        updating = false
      }
    },
    selectNode() {
      dom.classList.add('ProseMirror-selectednode')
    },
    deselectNode() {
      dom.classList.remove('ProseMirror-selectednode')
    },
    stopEvent(event) {
      const target = event.target
      return target instanceof Node && dom.contains(target)
    },
    ignoreMutation() {
      return true
    },
    destroy() {
      destroyed = true
      viewportController?.destroy()
      if (copyTimer !== null) {
        window.clearTimeout(copyTimer)
        copyTimer = null
      }
      dom.removeEventListener('focusin', onContainerInteractionCapture, true)
      dom.removeEventListener('mousedown', onContainerInteractionCapture, true)
      removeCopyHandler()
      copyIconCleanup?.()
      copyIconCleanup = null
      select?.destroy()
      select = null
      cm?.destroy()
      cm = null
    },
  }
}
