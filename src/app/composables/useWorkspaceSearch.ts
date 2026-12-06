import { computed, getCurrentInstance, onScopeDispose, ref, watch, type Ref } from 'vue'
import { useWorkspaceStore } from '../../stores/workspace'
import type { WorkspaceManifest } from '../../types/workspace'
import { appLogger } from '../../utils/logger'
import type { SearchResultGroup } from '../search'
import { collectWorkspaceEntitySearchItems, groupVisibleTitleBarResults } from '../search'
import type {
  TitleBarSearchResult,
  WorkspaceBlockSearchItem,
  WorkspacePdfSearchItem,
  WorkspaceSettingSearchItem,
} from '../../types/search'

export interface UseWorkspaceSearchOptions {
  manifest: Ref<WorkspaceManifest | null>
  workspacePath: Ref<string | null>
  settingsItems: Ref<WorkspaceSettingSearchItem[]>
  onSelect: (result: TitleBarSearchResult) => void
}

// Stateful search logic shared by the titlebar trigger and the command-palette
// overlay: query text, async block search against the workspace backend,
// ranked/grouped results (via the pure helpers in `../search`), and keyboard
// navigation state. Open/close UI state and DOM focus stay in the consuming
// components — this composable owns only the search state itself.
export function useWorkspaceSearch(opts: UseWorkspaceSearchOptions) {
  const workspaceStore = useWorkspaceStore()
  const instanceId = getCurrentInstance()?.uid ?? 0

  const query = ref('')
  const blockResults = ref<WorkspaceBlockSearchItem[]>([])
  const pdfResults = ref<WorkspacePdfSearchItem[]>([])
  const isLoadingBlocks = ref(false)
  const activeIndex = ref(-1)

  let latestSearchToken = 0

  const normalizedQuery = computed(() => query.value.trim().toLowerCase())
  const entityItems = computed(() => collectWorkspaceEntitySearchItems(opts.manifest.value))
  const allResults = computed<TitleBarSearchResult[]>(() => [
    ...entityItems.value,
    ...blockResults.value,
    ...pdfResults.value,
    ...opts.settingsItems.value,
  ])
  const visibleGroups = computed<SearchResultGroup[]>(() => {
    if (!normalizedQuery.value) return []
    return groupVisibleTitleBarResults(normalizedQuery.value, allResults.value)
  })
  const flatVisibleResults = computed(() => visibleGroups.value.flatMap(group => group.items))
  const activeResultKey = computed(() => {
    const result = flatVisibleResults.value[activeIndex.value]
    return result ? `${result.type}:${result.id}` : null
  })

  function clearBlockSearchState() {
    cancelBlockSearchTimer()
    latestSearchToken += 1
    isLoadingBlocks.value = false
    blockResults.value = []
    pdfResults.value = []
  }

  async function runBlockSearch(queryText: string) {
    // Gated on the backend rather than the workspace path: a cloud workspace
    // has no path but searches its own client-side index.
    const currentBackend = workspaceStore.backend
    if (!currentBackend || !queryText) {
      blockResults.value = []
      pdfResults.value = []
      isLoadingBlocks.value = false
      return
    }

    const currentToken = ++latestSearchToken
    isLoadingBlocks.value = true

    try {
      const blocksPromise = currentBackend.searchWorkspaceBlocks(queryText)
      const pdfsPromise = typeof currentBackend.searchWorkspacePdfs === 'function'
        ? Promise.resolve().then(() => currentBackend.searchWorkspacePdfs(queryText)).catch(() => [])
        : Promise.resolve([])

      const [blocks, pdfs] = await Promise.all([blocksPromise, pdfsPromise])
      if (currentToken !== latestSearchToken) return

      blockResults.value = blocks.map(result => ({
        ...result,
        type: 'block',
        id: result.id || `${result.noteId}:${result.blockIndex}`,
      }))
      if (Array.isArray(pdfs)) {
        pdfResults.value = pdfs.map(result => ({
          ...result,
          type: 'pdf',
        }))
      }
    } catch (error) {
      if (currentToken !== latestSearchToken) return
      await appLogger.warn({
        source: 'frontend.search',
        event: 'search_workspace_blocks',
        message: 'Failed to search workspace blocks',
        workspacePath: opts.workspacePath.value,
        error,
        payload: { queryLength: queryText.length },
      })
      blockResults.value = []
      pdfResults.value = []
    } finally {
      if (currentToken === latestSearchToken) {
        isLoadingBlocks.value = false
      }
    }
  }

  function moveActiveIndex(delta: number) {
    const total = flatVisibleResults.value.length
    if (!total) return
    if (activeIndex.value < 0) {
      activeIndex.value = delta > 0 ? 0 : total - 1
      return
    }
    activeIndex.value = (activeIndex.value + delta + total) % total
  }

  function reset() {
    query.value = ''
    activeIndex.value = -1
    clearBlockSearchState()
  }

  function selectResult(result: TitleBarSearchResult) {
    opts.onSelect(result)
    reset()
  }

  let blockSearchTimer: ReturnType<typeof setTimeout> | null = null
  function cancelBlockSearchTimer() {
    if (blockSearchTimer !== null) {
      clearTimeout(blockSearchTimer)
      blockSearchTimer = null
    }
  }

  watch(normalizedQuery, (nextQuery) => {
    activeIndex.value = -1
    cancelBlockSearchTimer()
    if (!nextQuery) {
      clearBlockSearchState()
      return
    }
    blockSearchTimer = setTimeout(() => {
      blockSearchTimer = null
      void runBlockSearch(nextQuery)
    }, 120)
  })

  watch(visibleGroups, () => {
    const lastIndex = flatVisibleResults.value.length - 1
    if (lastIndex < 0) {
      activeIndex.value = -1
      return
    }
    if (activeIndex.value > lastIndex) activeIndex.value = lastIndex
  })

  watch(opts.workspacePath, () => {
    clearBlockSearchState()
  })

  onScopeDispose(cancelBlockSearchTimer)

  return {
    instanceId,
    query,
    isLoadingBlocks,
    normalizedQuery,
    visibleGroups,
    flatVisibleResults,
    activeIndex,
    activeResultKey,
    moveActiveIndex,
    selectResult,
    reset,
  }
}
