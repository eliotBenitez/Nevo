import { ref, type Ref } from 'vue'
import { TextSelection } from 'prosemirror-state'
import type { Node } from 'prosemirror-model'
import type { WorkspaceSettings } from '../../../types/workspace'
import { useWorkspaceStore } from '../../../stores/workspace'
import { loadNoteEmbedHtml } from './noteEmbedHtml'
import {
  useEditorCore,
  type EditorCore,
  type EditorCoreCallbacks,
} from './useEditorCore'
import type { VoiceRecordingEditorBindings } from './useVoiceRecording'
import type { DictationEditorBindings } from './useDictation'

const TYPEWRITER_POSITION_RATIO: Record<string, number> = {
  upper: 0.30,
  center: 0.50,
  lower: 0.68,
}

type RequiredCallback<K extends keyof EditorCoreCallbacks> = NonNullable<EditorCoreCallbacks[K]>

export interface WorkspaceEditorCoreOptions {
  core: EditorCore
  editorScrollEl: Ref<HTMLElement | null>
  getSettings: () => WorkspaceSettings
  getNoteId: () => string | null
  getWorkspacePath: () => string | null
  updateOverlays: () => void
  closeOverlays: () => void
  closeSlashEmojiPicker: () => void
  closeEmbedUrlPopover: () => void
  emitContentUpdate: EditorCoreCallbacks['onContentUpdate']
  emitContentDirty: () => void
  onTransactionDoc: (doc: Node) => void
  markRemovedEditorAssets: RequiredCallback<'onAssetSrcsRemoved'>
  openInternalLink: RequiredCallback<'onInternalLinkOpen'>
  openPdfLink?: RequiredCallback<'onPdfLinkOpen'>
  internalLinkExists: RequiredCallback<'internalLinkExists'>
  resolveWikiLink: RequiredCallback<'resolveWikiLink'>
  resolveAssetSrc: RequiredCallback<'resolveAssetSrc'>
  resolveMediaSrc: RequiredCallback<'resolveMediaSrc'>
  backendSupportsPathImport: () => boolean
  pickAndInsertImage: (pos?: number) => Promise<unknown>
  requestImageInput: () => void
  onImagePaste: RequiredCallback<'onImagePaste'>
  openImageContextMenu: RequiredCallback<'onImageContextMenuRequest'>
  onContextMenuRequest?: EditorCoreCallbacks['onContextMenuRequest']
  pickAndInsertFile: (pos?: number) => Promise<unknown>
  requestFileInput: () => void
  openFileAsset: (src: string, attrs?: Record<string, unknown>) => Promise<unknown> | void
  openFileExternal?: (src: string) => Promise<unknown> | void
  requestMediaPicker: RequiredCallback<'onMediaPickerRequest'>
  voiceRecording?: VoiceRecordingEditorBindings
  dictation?: DictationEditorBindings
  openNoteEmbedPicker: RequiredCallback<'onNoteEmbedPickRequest'>
  openEmbedUrlPopover: RequiredCallback<'onEmbedUrlRequest'>
  openNoteEmbed: (noteId: string) => void
  /** Reuses the same "open referenced note" behavior for `block_embed`'s
   *  header click-to-open — callers typically pass the same function as
   *  `openNoteEmbed`. */
  openBlockRefSource?: RequiredCallback<'onOpenBlockRefSource'>
  subscribeNoteSaved?: RequiredCallback<'onSubscribeNoteSaved'>
  openMathEditor: RequiredCallback<'onMathEditRequest'>
  openFormulaEditor: RequiredCallback<'onFormulaEditRequest'>
  openMermaidEditor: RequiredCallback<'onMermaidEditRequest'>
  openQueryEditor: RequiredCallback<'onQueryEditRequest'>
  openPluginNodeEditor: RequiredCallback<'onPluginNodeEditRequest'>
  openMarkmapEditor: RequiredCallback<'onMarkmapEditRequest'>
  openVegaEditor: RequiredCallback<'onVegaEditRequest'>
  openDraw: RequiredCallback<'onDrawOpen'>
  selectActiveLinkPicker: RequiredCallback<'onLinkPickerEnter'>
  insertInlineMath: RequiredCallback<'onMathInlineInsert'>
  insertBlockMath: RequiredCallback<'onMathBlockInsert'>
  openSelectedMathEditor: RequiredCallback<'onSlashMathItemRan'>
  openDateMentionEditor?: EditorCoreCallbacks['onDateMentionEditRequest']
  openSelectedDateEditor?: EditorCoreCallbacks['onSlashDateItemRan']
  openSlashEmojiPicker: RequiredCallback<'onSlashEmojiPickRequest'>
  openCalloutIconPicker: RequiredCallback<'onCalloutIconPickRequest'>
  openTemplatePicker: () => void
}

export function useWorkspaceEditorCore(options: WorkspaceEditorCoreOptions) {
  const aiAskOpen = ref(false)
  const aiAskValue = ref('')
  let aiAskResolver: ((value: string) => void) | null = null

  function confirmAiAsk() {
    aiAskResolver?.(aiAskValue.value)
    aiAskOpen.value = false
    aiAskResolver = null
  }

  function cancelAiAsk() {
    aiAskOpen.value = false
    aiAskResolver = null
  }

  const editorSetup = useEditorCore(options.core, {
    onOverlaysUpdate: options.updateOverlays,
    onCloseOverlays: () => {
      options.closeOverlays()
      options.closeSlashEmojiPicker()
      options.closeEmbedUrlPopover()
    },
    onContentUpdate: (content) => {
      if (options.core.lastLoadedNoteId === options.getNoteId()) {
        options.emitContentUpdate(content)
      }
    },
    onDocDirty: () => {
      if (options.core.lastLoadedNoteId === options.getNoteId()) {
        options.emitContentDirty()
      }
    },
    onAfterTransaction: (view) => {
      const settings = options.getSettings()
      if (settings.editor.typewriterScrolling) {
        const { selection } = view.state
        if (selection instanceof TextSelection && selection.$cursor) {
          const scrollEl = options.editorScrollEl.value
          if (scrollEl) {
            const coords = view.coordsAtPos(selection.$cursor.pos)
            const rect = scrollEl.getBoundingClientRect()
            const ratio = TYPEWRITER_POSITION_RATIO[settings.editor.typewriterPosition] ?? 0.68
            const delta = coords.top - (rect.top + rect.height * ratio)
            if (Math.abs(delta) > 32) {
              scrollEl.scrollBy({ top: delta, behavior: 'smooth' })
            }
          }
        }
      }
      options.onTransactionDoc(view.state.doc)
    },
    onAssetSrcsRemoved: options.markRemovedEditorAssets,
    onInternalLinkOpen: options.openInternalLink,
    onPdfLinkOpen: options.openPdfLink,
    internalLinkExists: options.internalLinkExists,
    resolveWikiLink: options.resolveWikiLink,
    resolveAssetSrc: options.resolveAssetSrc,
    resolveMediaSrc: options.resolveMediaSrc,
    onImagePickerRequest: (pos) => {
      if (options.backendSupportsPathImport()) {
        void options.pickAndInsertImage(pos)
      } else {
        options.core.pendingImageTargetPos = pos
        options.requestImageInput()
      }
    },
    onImagePaste: options.onImagePaste,
    onImageContextMenuRequest: options.openImageContextMenu,
    onContextMenuRequest: options.onContextMenuRequest,
    onFilePickerRequest: (pos) => {
      if (options.backendSupportsPathImport()) {
        void options.pickAndInsertFile(pos)
      } else {
        options.core.pendingFileTargetPos = pos
        options.requestFileInput()
      }
    },
    onFileOpenRequest: (src, attrs) => {
      void options.openFileAsset(src, attrs)
    },
    onFileOpenExternalRequest: options.openFileExternal
      ? (src) => { void options.openFileExternal?.(src) }
      : undefined,
    onMediaPickerRequest: options.requestMediaPicker,
    voiceRecording: options.voiceRecording,
    dictation: options.dictation,
    onNoteEmbedPickRequest: options.openNoteEmbedPicker,
    onEmbedUrlRequest: options.openEmbedUrlPopover,
    onNoteEmbedContentLoad: async ({ noteId, setHtml, setLoading }) => {
      setLoading(true)
      try {
        setHtml((await loadNoteEmbedHtml(useWorkspaceStore().backend, noteId, options.resolveAssetSrc)) || '')
      } catch {
        setHtml('<p class="nv-embed-error">Failed to load preview</p>')
      } finally {
        setLoading(false)
      }
    },
    onNoteEmbedOpen: options.openNoteEmbed,
    onOpenBlockRefSource: options.openBlockRefSource,
    onSubscribeNoteSaved: options.subscribeNoteSaved,
    onMathEditRequest: options.openMathEditor,
    onFormulaEditRequest: options.openFormulaEditor,
    onMermaidEditRequest: options.openMermaidEditor,
    onQueryEditRequest: options.openQueryEditor,
    onPluginNodeEditRequest: options.openPluginNodeEditor,
    onMarkmapEditRequest: options.openMarkmapEditor,
    onVegaEditRequest: options.openVegaEditor,
    onDrawOpen: options.openDraw,
    onLinkPickerEnter: options.selectActiveLinkPicker,
    onMathInlineInsert: options.insertInlineMath,
    onMathBlockInsert: options.insertBlockMath,
    onSlashMathItemRan: options.openSelectedMathEditor,
    onDateMentionEditRequest: options.openDateMentionEditor,
    onSlashDateItemRan: options.openSelectedDateEditor,
    onSlashEmojiPickRequest: options.openSlashEmojiPicker,
    onCalloutIconPickRequest: options.openCalloutIconPicker,
    onTemplateInsertRequest: options.openTemplatePicker,
    isSpellCheckEnabled: () => options.getSettings().editor.spellCheck,
    onAiAskRequest: (submit) => {
      aiAskResolver = submit
      aiAskValue.value = ''
      aiAskOpen.value = true
    },
  })

  return {
    editorSetup,
    aiAskOpen,
    aiAskValue,
    confirmAiAsk,
    cancelAiAsk,
  }
}
