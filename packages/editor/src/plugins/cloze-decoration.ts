import { Plugin, PluginKey } from 'prosemirror-state'
import type { Node as PMNode } from 'prosemirror-model'
import { Decoration, DecorationSet } from 'prosemirror-view'

export const clozeDecorationPluginKey = new PluginKey<DecorationSet>('nevo-cloze-decoration')

const CLOZE_REGEX = /\{\{(?:c\d+::)?([^{}]+?)(?:::[^{}]+?)?\}\}/g
const SKIPPED_BLOCK_TYPES = new Set([
  'code_block',
  'math_block',
  'html_block',
  'mermaid_block',
  'vega_block',
  'markmap_block',
  'flashcard_block',
])

function buildClozeDecorations(doc: PMNode): DecorationSet {
  const codeMark = doc.type.schema.marks.code
  const decorations: Decoration[] = []

  doc.descendants((node, pos) => {
    if (SKIPPED_BLOCK_TYPES.has(node.type.name)) {
      return false
    }
    if (!node.isText || !node.text) return true
    if (codeMark && codeMark.isInSet(node.marks)) return true
    if (!node.text.includes('{{')) return true

    CLOZE_REGEX.lastIndex = 0
    let match: RegExpExecArray | null
    while ((match = CLOZE_REGEX.exec(node.text)) !== null) {
      const answer = match[1]?.trim() ?? ''
      if (!answer) continue
      const from = pos + match.index
      const to = from + match[0].length
      decorations.push(
        Decoration.inline(from, to, {
          class: 'nv-cloze-highlight',
        }),
      )
    }
    return true
  })

  return decorations.length ? DecorationSet.create(doc, decorations) : DecorationSet.empty
}

export function createClozeDecorationPlugin(): Plugin {
  return new Plugin({
    key: clozeDecorationPluginKey,
    state: {
      init(_, instance) {
        return buildClozeDecorations(instance.doc)
      },
      apply(tr, prev, _oldState, newState) {
        if (!tr.docChanged) return prev
        return buildClozeDecorations(newState.doc)
      },
    },
    props: {
      decorations(state) {
        return clozeDecorationPluginKey.getState(state)
      },
    },
  })
}
