import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from './App.vue'
import { router } from './router'
import { useThemeStore } from './stores/theme'
import { useWorkspaceStore } from './stores/workspace'
import { useTabsStore } from './stores/tabs'
import { useTreeStore } from './stores/tree'
import { resolveStartupTarget } from './utils/workspace-startup'
import { initGlobalShortcuts } from './composables/useGlobalShortcuts'
import { installGlobalZoomGuard } from './utils/preventGlobalZoom'
import { runLegacyCloudCleanup } from './app/legacyCloudCleanup'
import { i18n } from './i18n'
import '@fontsource-variable/geist'
import '@fontsource-variable/geist-mono'
import '@fontsource/instrument-serif'
import '@fontsource/instrument-serif/400-italic.css'
import './styles/tokens.css'
import './styles/tailwind.css'
import './styles/base.css'
import './styles/surfaces.css'
import './styles/primitives.css'
import './styles/nv-modal.css'
import './styles/app.css'

const pinia = createPinia()

async function bootstrap() {
  const app = createApp(App)
  app.use(pinia)
  app.use(router)
  app.use(i18n)

  const workspaceStore = useWorkspaceStore()
  await workspaceStore.init()
  document.documentElement.dataset.platform = workspaceStore.appMetadata?.platform ?? 'web'
  await useThemeStore().init()
  initGlobalShortcuts()
  installGlobalZoomGuard()

  // Prevent native context menu on Windows/Linux unless Shift is held
  window.addEventListener('contextmenu', (e) => {
    if (!e.shiftKey) e.preventDefault()
  })

  // dragDropEnabled is off so WebView2 delivers HTML5 drag events; an OS file
  // dropped where no handler accepts it would otherwise navigate the webview.
  const blockUnhandledFileDrop = (e: DragEvent) => {
    if (e.defaultPrevented || !e.dataTransfer?.types.includes('Files')) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'none'
  }
  window.addEventListener('dragover', blockUnhandledFileDrop)
  window.addEventListener('drop', blockUnhandledFileDrop)

  const hasLastWorkspace = workspaceStore.recents.length > 0
  const shellPrefetch = hasLastWorkspace
    ? import('./app/WorkspaceShell.vue').catch(() => null)
    : Promise.resolve(null)
  const [restored] = await Promise.all([
    workspaceStore.restoreLastWorkspace(),
    shellPrefetch,
  ])
  let initialRoute = '/onboarding'
  if (restored) {
    const settings = workspaceStore.settings
    const target = resolveStartupTarget({
      defaultStartupView: settings.general.defaultStartupView,
      startupNoteId: settings.general.startupNoteId,
      restoreLastContext: settings.general.restoreLastContext,
      lastNoteId: settings.general.lastContext.noteId,
      lastFolderId: settings.general.lastContext.folderId,
      firstBoardId: null,
    })
    if (target.kind === 'note') {
      const meta = useTreeStore().noteById.get(target.noteId)
      useTabsStore().openTab(target.noteId, meta?.title ?? i18n.global.t('workspace.untitledNote'), meta?.icon ?? '📄')
      initialRoute = `/workspace/note/${target.noteId}`
    } else if (target.kind === 'folder') {
      initialRoute = `/workspace/folder/${target.folderId}`
    } else if (target.kind === 'graph') {
      initialRoute = '/workspace/graph'
    } else {
      initialRoute = '/workspace'
    }
  }
  await router.replace(initialRoute)

  app.mount('#app')

  // Best-effort, one-time cleanup of leftover cloud/shared-storage state from
  // before the feature was removed. Fire-and-forget so it never races mount.
  void runLegacyCloudCleanup()
}

void bootstrap()
