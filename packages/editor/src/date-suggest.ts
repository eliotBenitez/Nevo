import { Plugin, PluginKey } from 'prosemirror-state'
import type { EditorState, Transaction } from 'prosemirror-state'
import type { EditorView } from 'prosemirror-view'
import { dateMentionSuggestions, documentLocale, type DateMentionSuggestion } from './utils/dateMention'
import { createReplaceRangeWithDateMentionCommand } from './commands/dateMention'

export interface DateSuggestRange {
  from: number
  to: number
}

export interface DateSuggestState {
  open: boolean
  query: string
  range: DateSuggestRange | null
  activeIndex: number
  suggestions: DateMentionSuggestion[]
  /** Escape pressed for the current `@`; stays closed until the trigger moves or goes away. */
  dismissed: boolean
}

type DateSuggestMeta = { type: 'move'; delta: number } | { type: 'dismiss' }

export const nevoDateSuggestKey = new PluginKey<DateSuggestState>('nevo-date-suggest')

// `@` only counts at the start of a text block or after whitespace / an inline atom,
// so e-mail addresses (a@b.c) never open the popup. At least one character must follow,
// so a bare `@` then Enter stays a line break.
const TRIGGER_PATTERN = /(?:^|[\s\0])@([^\s@\0]{1,20})$/

function createClosedState(): DateSuggestState {
  return { open: false, query: '', range: null, activeIndex: 0, suggestions: [], dismissed: false }
}

function resolveRange(state: EditorState): (DateSuggestRange & { query: string }) | null {
  const { selection } = state
  if (!selection.empty) return null
  const { $from } = selection
  if (!$from.parent.isTextblock || $from.parent.type.spec.code) return null
  if ($from.marks().some(mark => mark.type.name === 'code')) return null

  const textBefore = $from.parent.textBetween(0, $from.parentOffset, '\0', '\0')
  const match = TRIGGER_PATTERN.exec(textBefore)
  if (!match) return null

  const query = match[1]
  const atIndex = match.index + match[0].length - query.length - 1
  return { from: $from.start() + atIndex, to: $from.start() + $from.parentOffset, query }
}

function buildState(state: EditorState, prev: DateSuggestState, meta: DateSuggestMeta | undefined): DateSuggestState {
  if (!state.schema.nodes.date_mention) return createClosedState()
  const range = resolveRange(state)
  if (!range) return createClosedState()

  const suggestions = prev.query === range.query && prev.range
    ? prev.suggestions
    : dateMentionSuggestions(range.query, documentLocale())
  if (suggestions.length === 0) return createClosedState()

  let activeIndex = prev.query === range.query ? prev.activeIndex : 0
  if (meta?.type === 'move') activeIndex += meta.delta

  const dismissed = meta?.type === 'dismiss' || (prev.dismissed && prev.range?.from === range.from)
  return {
    open: !dismissed,
    query: range.query,
    range: { from: range.from, to: range.to },
    activeIndex,
    suggestions,
    dismissed,
  }
}

export function getDateSuggestState(state: EditorState): DateSuggestState {
  return nevoDateSuggestKey.getState(state) ?? createClosedState()
}

export function normalizeDateSuggestIndex(index: number, count: number): number {
  return count <= 0 ? 0 : ((index % count) + count) % count
}

/** Replaces the typed `@query` with the chip for the given (or currently active) suggestion. */
export function acceptDateSuggestion(view: EditorView, suggestionIndex?: number): boolean {
  const suggest = getDateSuggestState(view.state)
  const nodeType = view.state.schema.nodes.date_mention
  if (!suggest.open || !suggest.range || !nodeType) return false
  const index = normalizeDateSuggestIndex(suggestionIndex ?? suggest.activeIndex, suggest.suggestions.length)
  const suggestion = suggest.suggestions[index]
  if (!suggestion) return false
  return createReplaceRangeWithDateMentionCommand(nodeType, suggest.range.from, suggest.range.to, suggestion.iso)(view.state, view.dispatch)
}

export function createDateSuggestPlugin(): Plugin<DateSuggestState> {
  return new Plugin<DateSuggestState>({
    key: nevoDateSuggestKey,

    state: {
      init: () => createClosedState(),
      apply(transaction: Transaction, prev, _oldState, newState) {
        const meta = transaction.getMeta(nevoDateSuggestKey) as DateSuggestMeta | undefined
        if (!meta && !transaction.docChanged && !transaction.selectionSet) return prev
        return buildState(newState, prev, meta)
      },
    },

    props: {
      handleKeyDown(view, event) {
        if (!getDateSuggestState(view.state).open) return false
        if (event.isComposing || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return false

        const dispatchMeta = (meta: DateSuggestMeta) => view.dispatch(view.state.tr.setMeta(nevoDateSuggestKey, meta))
        switch (event.key) {
          case 'ArrowDown':
            dispatchMeta({ type: 'move', delta: 1 })
            return true
          case 'ArrowUp':
            dispatchMeta({ type: 'move', delta: -1 })
            return true
          case 'Escape':
            dispatchMeta({ type: 'dismiss' })
            return true
          case 'Enter':
            return acceptDateSuggestion(view)
          default:
            return false
        }
      },
    },
  })
}
