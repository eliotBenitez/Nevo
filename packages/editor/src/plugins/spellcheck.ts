import { Plugin, PluginKey, type EditorState } from 'prosemirror-state'
import { Decoration, DecorationSet, type EditorView } from 'prosemirror-view'
import type { Node as PMNode } from 'prosemirror-model'
import {
  extractCheckableBlocks,
  mapUtf16SpanToPmRange,
  type ExtractedBlock,
  type SpellcheckBlockInput,
  type SpellcheckBlockResult,
  type SpellErrorSpan,
} from './spellcheck-extract'

export type { SpellcheckBlockInput, SpellcheckBlockResult, SpellErrorSpan }

export interface SpellErrorInfo {
  word: string
  from: number
  to: number
}

export interface SpellcheckPluginOptions {
  enabled: () => boolean
  checkBlocks: (blocks: SpellcheckBlockInput[]) => Promise<SpellcheckBlockResult[]>
  debounceMs?: number
  /** Optional shared block cache persisted across note switches. */
  cache?: Map<string, SpellErrorSpan[]>
  /** Optional delay before initial IPC check on mount when uncached blocks exist. */
  initialDelayMs?: number
}

interface SpellcheckPluginState {
  decorations: DecorationSet
  ignoredWords: Set<string>
  refreshSeq: number
}

interface SpellcheckMeta {
  decorations?: DecorationSet
  ignoreWord?: string
  refresh?: boolean
  invalidateCache?: boolean
}

export const spellcheckPluginKey = new PluginKey<SpellcheckPluginState>('nevo-spellcheck')

const MAX_CACHE_ENTRIES = 2000
const DEFAULT_DEBOUNCE_MS = 350

function normalizeIgnored(word: string): string {
  return word.trim().toLocaleLowerCase()
}

function setBoundedCache(
  cache: Map<string, SpellErrorSpan[]>,
  key: string,
  value: SpellErrorSpan[],
): void {
  if (cache.has(key)) {
    cache.delete(key)
  } else if (cache.size >= MAX_CACHE_ENTRIES) {
    const oldest = cache.keys().next().value
    if (oldest !== undefined) cache.delete(oldest)
  }
  cache.set(key, value)
}

function buildDecorationsFromBlocks(
  doc: PMNode,
  blocks: ExtractedBlock[],
  cache: Map<string, SpellErrorSpan[]>,
  ignoredWords: Set<string>,
): DecorationSet {
  const decorations: Decoration[] = []

  for (const block of blocks) {
    const spans = cache.get(block.text)
    if (!spans || spans.length === 0) continue

    for (const span of spans) {
      if (ignoredWords.has(normalizeIgnored(span.word))) continue
      const pmRange = mapUtf16SpanToPmRange(block.segments, span.from, span.to)
      if (!pmRange) continue
      decorations.push(
        Decoration.inline(
          pmRange.from,
          pmRange.to,
          {
            class: 'nv-spell-error',
            'data-spell-word': span.word,
          },
          {
            spellError: {
              word: span.word,
              from: pmRange.from,
              to: pmRange.to,
            } satisfies SpellErrorInfo,
          },
        ),
      )
    }
  }

  return decorations.length > 0 ? DecorationSet.create(doc, decorations) : DecorationSet.empty
}

export function getSpellErrorAtPos(state: EditorState, pos: number): SpellErrorInfo | null {
  const pluginState = spellcheckPluginKey.getState(state)
  if (!pluginState) return null

  const found = pluginState.decorations.find(pos, pos)
  for (const deco of found) {
    const spec = (deco as unknown as { spec?: { spellError?: SpellErrorInfo } }).spec
    if (spec?.spellError) {
      return {
        word: spec.spellError.word,
        from: deco.from,
        to: deco.to,
      }
    }
  }
  return null
}

export function ignoreSpellWord(view: EditorView, word: string): void {
  const normalized = normalizeIgnored(word)
  if (!normalized) return
  view.dispatch(
    view.state.tr.setMeta(spellcheckPluginKey, {
      ignoreWord: normalized,
      refresh: true,
    } satisfies SpellcheckMeta),
  )
}

export function refreshSpellcheck(view: EditorView, invalidateCache = false): void {
  view.dispatch(
    view.state.tr.setMeta(spellcheckPluginKey, {
      refresh: true,
      invalidateCache,
    } satisfies SpellcheckMeta),
  )
}

export function replaceSpellRange(
  view: EditorView,
  from: number,
  to: number,
  replacement: string,
): boolean {
  if (from < 0 || to < from || to > view.state.doc.content.size) {
    return false
  }
  const tr = view.state.tr.insertText(replacement, from, to).scrollIntoView()
  view.dispatch(tr)
  return true
}

export function createSpellcheckPlugin(options: SpellcheckPluginOptions): Plugin<SpellcheckPluginState> {
  const blockCache = options.cache ?? new Map<string, SpellErrorSpan[]>()
  const debounceMs = options.debounceMs ?? DEFAULT_DEBOUNCE_MS
  const initialDelayMs = options.initialDelayMs ?? 0

  return new Plugin<SpellcheckPluginState>({
    key: spellcheckPluginKey,
    state: {
      init() {
        return {
          decorations: DecorationSet.empty,
          ignoredWords: new Set(),
          refreshSeq: 0,
        }
      },
      apply(tr, prev, _oldState, newState) {
        const meta = tr.getMeta(spellcheckPluginKey) as SpellcheckMeta | undefined
        if (meta?.invalidateCache) {
          blockCache.clear()
        }

        const nextRefreshSeq = meta?.refresh ? prev.refreshSeq + 1 : prev.refreshSeq

        let ignoredWords = prev.ignoredWords
        if (meta?.ignoreWord) {
          ignoredWords = new Set(prev.ignoredWords)
          ignoredWords.add(meta.ignoreWord)
        }

        if (!options.enabled()) {
          return {
            decorations: DecorationSet.empty,
            ignoredWords,
            refreshSeq: nextRefreshSeq,
          }
        }

        if (meta?.decorations) {
          return {
            decorations: meta.decorations,
            ignoredWords,
            refreshSeq: nextRefreshSeq,
          }
        }

        const mapped = tr.docChanged
          ? prev.decorations.map(tr.mapping, newState.doc)
          : prev.decorations

        if (meta?.ignoreWord) {
          const blocks = extractCheckableBlocks(newState.doc)
          return {
            decorations: buildDecorationsFromBlocks(newState.doc, blocks, blockCache, ignoredWords),
            ignoredWords,
            refreshSeq: nextRefreshSeq,
          }
        }

        return {
          decorations: mapped,
          ignoredWords,
          refreshSeq: nextRefreshSeq,
        }
      },
    },
    props: {
      decorations(state) {
        return spellcheckPluginKey.getState(state)?.decorations ?? DecorationSet.empty
      },
    },
    view(editorView) {
      let timer: ReturnType<typeof setTimeout> | null = null
      let destroyed = false
      let requestSeq = 0

      function clearTimer() {
        if (timer !== null) {
          clearTimeout(timer)
          timer = null
        }
      }

      async function runCheck(docToCheck: PMNode) {
        if (destroyed || !options.enabled()) return

        const currentSeq = ++requestSeq
        const blocks = extractCheckableBlocks(docToCheck)
        const uncachedMap = new Map<string, SpellcheckBlockInput>()

        for (const block of blocks) {
          if (!blockCache.has(block.text) && !uncachedMap.has(block.text)) {
            uncachedMap.set(block.text, { id: block.id, text: block.text })
          }
        }

        if (uncachedMap.size > 0) {
          try {
            const results = await options.checkBlocks(Array.from(uncachedMap.values()))
            if (destroyed || currentSeq !== requestSeq) return
            const uncachedById = new Map<string, SpellcheckBlockInput>()
            for (const input of uncachedMap.values()) {
              uncachedById.set(input.id, input)
            }
            for (const res of results) {
              const input = uncachedById.get(res.id)
              if (input) {
                setBoundedCache(blockCache, input.text, res.errors)
              }
            }
          } catch {
            return
          }
        }

        if (destroyed || currentSeq !== requestSeq || !options.enabled()) return
        if (editorView.state.doc !== docToCheck) return

        const pluginState = spellcheckPluginKey.getState(editorView.state)
        const ignoredWords = pluginState?.ignoredWords ?? new Set<string>()
        const nextDecorations = buildDecorationsFromBlocks(
          docToCheck,
          blocks,
          blockCache,
          ignoredWords,
        )

        editorView.dispatch(
          editorView.state.tr
            .setMeta(spellcheckPluginKey, { decorations: nextDecorations } satisfies SpellcheckMeta)
            .setMeta('addToHistory', false),
        )
      }

      function scheduleCheck(doc: PMNode, immediate = false) {
        clearTimer()
        if (!options.enabled()) return
        if (immediate) {
          void runCheck(doc)
          return
        }
        timer = setTimeout(() => {
          timer = null
          void runCheck(editorView.state.doc)
        }, debounceMs)
      }

      // Initial check on mount: if all blocks are already cached (e.g. switching back
      // to a previously viewed note), defer by a microtask so EditorView finishes
      // constructing before dispatch() runs; otherwise optionally defer IPC.
      const deferInitialCheck = () => {
        queueMicrotask(() => {
          if (!destroyed) void runCheck(editorView.state.doc)
        })
      }

      if (initialDelayMs > 0) {
        if (options.enabled()) {
          const initialBlocks = extractCheckableBlocks(editorView.state.doc)
          const hasUncached = initialBlocks.some((b) => !blockCache.has(b.text))
          if (!hasUncached) {
            deferInitialCheck()
          } else {
            timer = setTimeout(() => {
              timer = null
              void runCheck(editorView.state.doc)
            }, initialDelayMs)
          }
        }
      } else if (options.enabled()) {
        deferInitialCheck()
      }

      return {
        update(view, prevState) {
          const prevPluginState = spellcheckPluginKey.getState(prevState)
          const nextPluginState = spellcheckPluginKey.getState(view.state)
          if (
            prevPluginState &&
            nextPluginState &&
            nextPluginState.refreshSeq !== prevPluginState.refreshSeq
          ) {
            scheduleCheck(view.state.doc, true)
            return
          }
          if (view.state.doc !== prevState.doc) {
            scheduleCheck(view.state.doc, false)
          }
        },
        destroy() {
          destroyed = true
          clearTimer()
        },
      }
    },
  })
}
