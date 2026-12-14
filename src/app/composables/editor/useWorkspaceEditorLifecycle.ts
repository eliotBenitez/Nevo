import { nextTick, onBeforeUnmount, onMounted, toRaw, watch, type Ref } from 'vue'
import { refreshSpellcheck } from '@nevo/editor'
import { isOfflineSpellcheckSupported } from '../../../tauri/spellcheck'
import type { EditorCore } from './useEditorCore'
import { applyCaretAnimation } from './caretAnimation'
import { applyNoteViewState, captureNoteViewState, isViewUntouched, markRestoredView, noteViewEpoch, recallNoteView, rememberNoteView } from './noteViewMemory'
import type { SaveStatus } from '../../../stores/note'
import type { NoteDocument } from '../../../types/note'
import type { WorkspaceSettings } from '../../../types/workspace'

interface WorkspaceEditorLifecycleSetup {
  setupEditorForNote: (
    note: NoteDocument,
    editorRoot: HTMLDivElement,
    settings: WorkspaceSettings,
  ) => Promise<void>
  destroyEditorView: () => void
  flushDatabaseCleanup: () => void
}

interface WorkspaceEditorLifecycleOptions {
  core: EditorCore
  editorSetup: WorkspaceEditorLifecycleSetup
  editorRoot: Ref<HTMLDivElement | null>
  getScrollEl: () => HTMLElement | null
  isTouch: Ref<boolean>
  scrollbarVisible: Ref<boolean>
  locale: Ref<string>
  localGraphOpen: Ref<boolean>
  getNote: () => NoteDocument | null
  getSettings: () => WorkspaceSettings
  getSaveStatus: () => SaveStatus
  getPendingBlockTargetKey: () => string | null
  getPendingDrawUpdateKey: () => string | null
  getTreeSize: () => number
  isPluginRuntimeReady: () => boolean
  isPluginRuntimePaused: () => boolean
  mountBlockHandle: () => void
  unmountBlockHandle: () => void
  closeBlockTypeMenu: () => void
  mountNotePreload: (root: HTMLDivElement) => void
  unmountNotePreload: () => void
  closeEditorUi: () => void
  closeSlashEmojiPicker: () => void
  isSlashOverlayOpen: () => boolean
  updateEditorStatsNow: () => void
  resetStatsTracking: () => void
  clearStatsTimers: () => void
  refreshScrollbarMetrics: () => Promise<void>
  applyPendingBlockTarget: () => Promise<void>
  resetPendingBlockTarget: () => void
  applyPendingDrawUpdate: () => void
  afterSuccessfulSave: () => void
  flushPendingContent: () => void
  loadNoteGraph: (noteId: string) => void
  clearGraph: () => void
  onDocumentMouseDown: (event: MouseEvent) => void
  resizeTitle: () => void
  startPluginRuntimeGuard: () => void
  disposePluginRuntime: () => Promise<void>
}

const LATE_LAYOUT_RESTORE_MS = 250

export function useWorkspaceEditorLifecycle(options: WorkspaceEditorLifecycleOptions) {
  // The note currently rendered in the view; the note prop already points at the next one when we rebuild.
  let displayedNoteId: string | null = null
  let displayedEpoch = noteViewEpoch()
  let lateRestoreTimer: ReturnType<typeof setTimeout> | null = null

  function rememberDisplayedNoteView() {
    const view = options.core.editorView
    const scrollEl = options.getScrollEl()
    if (!view?.state || !scrollEl || !displayedNoteId) return
    // Best effort: a failed capture must never block a note switch or unmount.
    try {
      rememberNoteView(displayedNoteId, captureNoteViewState(view, scrollEl), displayedEpoch)
    } catch {
      // Keep the previously remembered position.
    }
  }

  function restoreNoteView(noteId: string) {
    const remembered = recallNoteView(noteId)
    const view = options.core.editorView
    const scrollEl = options.getScrollEl()
    if (!remembered || !view?.state || !scrollEl) return
    try {
      applyNoteViewState(view, scrollEl, remembered)
    } catch {
      return
    }
    // Images above the anchor can change height once decoded; re-anchor unless the user already
    // scrolled, moved the caret or typed — the second restore would reset their selection.
    const restored = markRestoredView(view, scrollEl)
    if (lateRestoreTimer) clearTimeout(lateRestoreTimer)
    lateRestoreTimer = setTimeout(() => {
      lateRestoreTimer = null
      if (options.core.editorView === view && !view.isDestroyed && displayedNoteId === noteId && isViewUntouched(view, scrollEl, restored)) {
        try {
          applyNoteViewState(view, scrollEl, remembered)
        } catch {
          // Layout changed under us; the first restore already placed the reader.
        }
      }
    }, LATE_LAYOUT_RESTORE_MS)
  }

  async function reinitializeEditor(mountBlockHandle = false) {
    const note = options.getNote()
    if (!note) {
      options.unmountNotePreload()
      await options.refreshScrollbarMetrics()
      return
    }

    await nextTick()
    const root = options.editorRoot.value
    if (!root) return
    await options.editorSetup.setupEditorForNote(note, root, options.getSettings())
    displayedNoteId = note.id
    displayedEpoch = noteViewEpoch()
    restoreNoteView(note.id)
    options.mountNotePreload(root)
    options.updateEditorStatsNow()
    if (mountBlockHandle) options.mountBlockHandle()
    await options.applyPendingBlockTarget()
    options.applyPendingDrawUpdate()
    await options.refreshScrollbarMetrics()
  }

  watch(
    options.getSaveStatus,
    (status) => {
      if (status !== 'saved') return
      options.editorSetup.flushDatabaseCleanup()
      options.afterSuccessfulSave()
    },
  )

  watch(options.getTreeSize, () => {
    options.core.refreshBrokenLinks()
  })

  watch(
    () => [options.getSettings().editor.spellCheck, options.locale.value] as const,
    ([spellCheck]) => {
      const view = options.core.editorView
      if (!view) return
      const attrs = view.props.attributes
      const resolved = typeof attrs === 'function' ? attrs(view.state) : (attrs || {})
      const offline = isOfflineSpellcheckSupported()
      view.setProps({
        ...view.props,
        attributes: {
          ...resolved,
          spellcheck: offline ? 'false' : (spellCheck ? 'true' : 'false'),
          lang: document.documentElement.lang || 'ru',
        },
      })
      if (offline) {
        refreshSpellcheck(view, true)
      }
    },
    { immediate: true },
  )

  watch(
    () => options.getSettings().editor.caretAnimation,
    mode => applyCaretAnimation(options.core.editorView, mode),
  )

  watch(
    () => {
      const note = options.getNote()
      return {
        state: note ? { id: note.id, content: note.content } : null,
        ready: options.isPluginRuntimeReady(),
        paused: options.isPluginRuntimePaused(),
      }
    },
    async ({ state: noteState, ready, paused }) => {
      if (paused || !ready) return
      if (noteState && options.core.editorView && noteState.id === options.core.lastLoadedNoteId) {
        const rawContent = toRaw(noteState.content)
        if (rawContent === options.core.lastSerializedContentRef
          || JSON.stringify(rawContent) === options.core.lastSerializedContent) {
          options.core.lastSerializedContentRef = rawContent
          return
        }
      }
      options.unmountBlockHandle()
      rememberDisplayedNoteView()
      if (!noteState) {
        displayedNoteId = null
        options.unmountNotePreload()
        options.editorSetup.destroyEditorView()
        return
      }
      options.closeEditorUi()
      await reinitializeEditor(true)
    },
    { immediate: true },
  )

  watch(options.isTouch, (touch) => {
    if (touch) {
      options.closeBlockTypeMenu()
      options.scrollbarVisible.value = false
    }
    if (options.getNote()) {
      options.mountBlockHandle()
    }
  })

  watch(options.isSlashOverlayOpen, (open) => {
    if (!open) options.closeSlashEmojiPicker()
  })

  watch(
    options.getPendingBlockTargetKey,
    async (pendingTargetKey) => {
      if (pendingTargetKey === null) options.resetPendingBlockTarget()
      await options.applyPendingBlockTarget()
      await options.refreshScrollbarMetrics()
    },
  )

  watch(options.getPendingDrawUpdateKey, options.applyPendingDrawUpdate)

  watch(
    () => options.getNote()?.id,
    (noteId) => {
      if (noteId && options.localGraphOpen.value) options.loadNoteGraph(noteId)
      else options.clearGraph()
    },
    { immediate: true },
  )

  watch(
    () => {
      const settings = options.getSettings()
      return [
        settings.appearance.editorFontFamily,
        settings.appearance.editorFontSize,
        settings.appearance.editorLineWidth,
        options.localGraphOpen.value,
      ]
    },
    options.refreshScrollbarMetrics,
  )

  watch(
    () => options.getSettings().editor.editorStatsVisibility,
    options.resetStatsTracking,
    { immediate: true },
  )

  watch(() => options.getNote()?.title, () => {
    nextTick(options.resizeTitle)
  })
  watch(() => options.getNote()?.id, () => {
    nextTick(options.resizeTitle)
  })

  onMounted(async () => {
    document.addEventListener('mousedown', options.onDocumentMouseDown)
    options.startPluginRuntimeGuard()
    nextTick(options.resizeTitle)
    if (options.isPluginRuntimeReady() && !options.isPluginRuntimePaused() && !options.core.editorView) {
      await reinitializeEditor(true)
    }
  })

  onBeforeUnmount(async () => {
    document.removeEventListener('mousedown', options.onDocumentMouseDown)
    options.clearStatsTimers()
    options.flushPendingContent()
    rememberDisplayedNoteView()
    if (lateRestoreTimer) clearTimeout(lateRestoreTimer)
    options.unmountBlockHandle()
    options.unmountNotePreload()
    options.editorSetup.destroyEditorView()
    await options.disposePluginRuntime()
  })

  return { reinitializeEditor }
}
