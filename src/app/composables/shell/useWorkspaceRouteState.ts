import { computed } from 'vue'
import type { RouteLocationNormalizedLoaded } from 'vue-router'
import type { MobileWorkspaceTab } from '../../components/mobile/MobileBottomNav.vue'
import type { NoteViewMode } from '../../../features/canvas/canvasPreferences'
import { pdfAssetSrcFromKey } from '../../../core/pdf/pdfLink'

// Read-only view of the current route as the shell understands it: which
// entity is addressed and which top-level view is showing.
export function useWorkspaceRouteState(route: RouteLocationNormalizedLoaded) {
  const activeFolderId = computed(() => route.params.folderId ? String(route.params.folderId) : null)
  const activeNoteId = computed(() => route.params.noteId ? String(route.params.noteId) : null)
  const routeBoardId = computed(() => route.params.boardId ? String(route.params.boardId) : null)
  const routeDrawId = computed(() => route.params.drawId ? String(route.params.drawId) : null)
  const isGraphView = computed(() => route.path === '/workspace/graph')
  const isWorkspaceHome = computed(() => route.path === '/workspace')
  const isMobileLibraryView = computed(() => route.path === '/workspace/notes')
  const isMobileBoardsView = computed(() => route.path === '/workspace/boards')
  const isMobileMoreView = computed(() => route.path === '/workspace/more')
  const isMobilePrimaryView = computed(() =>
    isWorkspaceHome.value
    || isMobileLibraryView.value
    || isMobileBoardsView.value
    || isMobileMoreView.value,
  )
  const mobileActiveTab = computed<Exclude<MobileWorkspaceTab, 'search'>>(() => {
    if (isMobileLibraryView.value) return 'notes'
    if (isMobileBoardsView.value) return 'boards'
    if (isMobileMoreView.value) return 'more'
    return 'home'
  })
  const isKanbanView = computed(() => !!routeBoardId.value)
  const isDrawView = computed(() => !!routeDrawId.value)
  const isCanvasView = computed(() => /^\/workspace\/note\/[^/]+\/canvas$/.test(route.path))
  const isHistoryView = computed(() => /^\/workspace\/note\/[^/]+\/history$/.test(route.path))
  const isHistoryIndex = computed(() => route.path === '/workspace/history')
  const isFlashcardsView = computed(() => route.path === '/workspace/flashcards')
  const noteViewMode = computed<NoteViewMode>(() => (isCanvasView.value ? 'canvas' : 'document'))
  const routePluginId = computed(() => route.params.pluginId ? String(route.params.pluginId) : null)
  const routePluginViewId = computed(() => {
    const viewPath = route.params.viewPath
    if (Array.isArray(viewPath)) return viewPath[0] ? String(viewPath[0]) : null
    if (typeof viewPath === 'string' && viewPath.length > 0) return viewPath.split('/')[0] || null
    return route.params.viewId ? String(route.params.viewId) : null
  })
  const isSandboxPluginRoute = computed(() => routePluginId.value !== null)
  const routePdfAssetKey = computed(() => route.params.assetKey ? String(route.params.assetKey) : null)
  const routePdfAssetSrc = computed(() => routePdfAssetKey.value ? pdfAssetSrcFromKey(routePdfAssetKey.value) : null)
  const routePdfPage = computed(() => {
    const raw = Array.isArray(route.query.page) ? route.query.page[0] : route.query.page
    const parsed = typeof raw === 'string' ? Number.parseInt(raw, 10) : Number.NaN
    return Number.isFinite(parsed) && parsed >= 1 ? parsed : 1
  })
  const routePdfTitle = computed(() => {
    const raw = Array.isArray(route.query.title) ? route.query.title[0] : route.query.title
    return typeof raw === 'string' && raw.trim() ? raw : null
  })
  const routePdfSourceNoteId = computed(() => {
    const raw = Array.isArray(route.query.sourceNoteId) ? route.query.sourceNoteId[0] : route.query.sourceNoteId
    return typeof raw === 'string' && raw.trim() ? raw : null
  })
  const isPdfView = computed(() => route.path.startsWith('/workspace/pdf/') && !!routePdfAssetSrc.value)

  return {
    activeFolderId,
    activeNoteId,
    routeBoardId,
    routeDrawId,
    isGraphView,
    isWorkspaceHome,
    isMobileLibraryView,
    isMobileBoardsView,
    isMobileMoreView,
    isMobilePrimaryView,
    mobileActiveTab,
    isKanbanView,
    isDrawView,
    isCanvasView,
    isHistoryView,
    isHistoryIndex,
    isFlashcardsView,
    noteViewMode,
    routePluginId,
    routePluginViewId,
    isSandboxPluginRoute,
    routePdfAssetKey,
    routePdfAssetSrc,
    routePdfPage,
    routePdfTitle,
    routePdfSourceNoteId,
    isPdfView,
  }
}

export type WorkspaceRouteState = ReturnType<typeof useWorkspaceRouteState>
