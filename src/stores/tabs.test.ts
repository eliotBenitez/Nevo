import { beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { pdfTabId, useTabsStore } from './tabs'

function openTabs() {
  const tabsStore = useTabsStore()
  tabsStore.openTab('a', 'Alpha', '📄')
  tabsStore.openTab('b', 'Beta', '📄')
  tabsStore.openTab('c', 'Gamma', '📄')
  tabsStore.activeTabId = 'b'
  return tabsStore
}

describe('useTabsStore', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('moves a tab while preserving the active tab by id', () => {
    const tabsStore = openTabs()

    tabsStore.moveTab(0, 2)

    expect(tabsStore.tabs.map(tab => tab.id)).toEqual(['b', 'c', 'a'])
    expect(tabsStore.activeTabId).toBe('b')
    expect(tabsStore.activeTab?.id).toBe('b')
  })

  it('ignores same, negative, and out-of-range indexes', () => {
    const tabsStore = openTabs()

    tabsStore.moveTab(1, 1)
    tabsStore.moveTab(-1, 1)
    tabsStore.moveTab(1, -1)
    tabsStore.moveTab(3, 1)
    tabsStore.moveTab(1, 3)

    expect(tabsStore.tabs.map(tab => tab.id)).toEqual(['a', 'b', 'c'])
  })

  it('opens and updates PDF tabs alongside note tabs', () => {
    const store = useTabsStore()
    store.openTab('note-1', 'Research Note', '📄')
    store.openPdfTab('.nevo/assets/paper.pdf', 'Paper.pdf', { page: 4, sourceNoteId: 'note-1' })

    expect(store.tabs).toHaveLength(2)
    expect(store.activeTabId).toBe(pdfTabId('.nevo/assets/paper.pdf'))
    expect(store.tabByAssetSrc('.nevo/assets/paper.pdf')?.page).toBe(4)

    store.updatePdfTabPage('.nevo/assets/paper.pdf', 12)
    expect(store.tabByAssetSrc('.nevo/assets/paper.pdf')?.page).toBe(12)

    const next = store.closeTabEntry(pdfTabId('.nevo/assets/paper.pdf'))
    expect(next?.id).toBe('note-1')
    expect(store.activeTabId).toBe('note-1')
  })
})
