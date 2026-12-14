import { defineStore } from 'pinia'
import { ref } from 'vue'

const NOTE_PROPERTIES_COLLAPSED_KEY = 'nevo.notePropertiesCollapsed'

function readStoredCollapsed(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(NOTE_PROPERTIES_COLLAPSED_KEY) === '1'
  } catch {
    return false
  }
}

function writeStoredCollapsed(collapsed: boolean) {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(NOTE_PROPERTIES_COLLAPSED_KEY, collapsed ? '1' : '0')
    }
  } catch {
    // Ignore storage errors in restricted or headless test environments
  }
}

export const useUiStore = defineStore('ui', () => {
  const sidebarOpen = ref(true)
  const rightPanelOpen = ref(false)
  const notePropertiesCollapsed = ref(readStoredCollapsed())

  function toggleSidebar() {
    sidebarOpen.value = !sidebarOpen.value
  }

  function toggleRightPanel() {
    rightPanelOpen.value = !rightPanelOpen.value
  }

  function setNotePropertiesCollapsed(collapsed: boolean) {
    notePropertiesCollapsed.value = collapsed
    writeStoredCollapsed(collapsed)
  }

  function toggleNotePropertiesCollapsed() {
    setNotePropertiesCollapsed(!notePropertiesCollapsed.value)
  }

  return {
    sidebarOpen,
    rightPanelOpen,
    notePropertiesCollapsed,
    toggleSidebar,
    toggleRightPanel,
    setNotePropertiesCollapsed,
    toggleNotePropertiesCollapsed,
  }
})
