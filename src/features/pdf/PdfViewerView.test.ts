import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { nextTick } from 'vue'
import { usePdfAnnotations } from './usePdfAnnotations'
import type { PdfAnnotation } from '../../types/pdf'
import PdfViewerView from './PdfViewerView.vue'
import en from '../../locales/en.json'

const {
  mockLoadPdfDocument,
  mockLoadPdfJs,
  mockAnnotations,
  mockActiveColor,
  mockAddAnnotation,
  mockUpdateAnnotationComment,
  mockUpdateAnnotationColor,
  mockDeleteAnnotation,
  mockDeleteAnnotations,
  mockInsertCitationIntoNote,
  mockNoteById,
  mockUpdatePdfTabPage,
} = vi.hoisted(() => {
  return {
    mockLoadPdfDocument: vi.fn(),
    mockLoadPdfJs: vi.fn(),
    mockAnnotations: { value: [] as PdfAnnotation[] },
    mockActiveColor: { value: 'yellow' as 'yellow' | 'green' | 'blue' | 'pink' | 'purple' },
    mockAddAnnotation: vi.fn(),
    mockUpdateAnnotationComment: vi.fn(),
    mockUpdateAnnotationColor: vi.fn(),
    mockDeleteAnnotation: vi.fn(),
    mockDeleteAnnotations: vi.fn(),
    mockInsertCitationIntoNote: vi.fn(async () => true),
    mockNoteById: new Map<string, { title: string }>(),
    mockUpdatePdfTabPage: vi.fn(),
  }
})

vi.mock('./pdfjsLoader', () => ({
  loadPdfDocument: mockLoadPdfDocument,
  loadPdfJs: mockLoadPdfJs,
}))

vi.mock('./usePdfAnnotations', async () => {
  const { ref } = await import('vue')
  const annotationsRef = ref<PdfAnnotation[]>([])
  const activeColorRef = ref<'yellow' | 'green' | 'blue' | 'pink' | 'purple'>('yellow')
  return {
    PDF_HIGHLIGHT_COLORS: ['yellow', 'green', 'blue', 'pink', 'purple'],
    usePdfAnnotations: () => {
      mockAnnotations.value = annotationsRef.value
      return {
        annotations: annotationsRef,
        activeColor: activeColorRef,
        addAnnotation: mockAddAnnotation.mockImplementation(async (input) => {
          const entry: PdfAnnotation = {
            id: `ann-${annotationsRef.value.length + 1}`,
            page: input.page,
            color: input.color ?? activeColorRef.value,
            quote: input.quote,
            comment: input.comment ?? '',
            rects: input.rects,
            createdAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-01T00:00:00.000Z',
          }
          annotationsRef.value = [...annotationsRef.value, entry]
          mockAnnotations.value = annotationsRef.value
          return entry
        }),
        updateAnnotationComment: mockUpdateAnnotationComment,
        updateAnnotationColor: mockUpdateAnnotationColor.mockImplementation(async (id: string, color: string) => {
          annotationsRef.value = annotationsRef.value.map(a => (a.id === id ? { ...a, color } : a))
          mockAnnotations.value = annotationsRef.value
        }),
        deleteAnnotation: mockDeleteAnnotation.mockImplementation(async (id: string) => {
          annotationsRef.value = annotationsRef.value.filter(a => a.id !== id)
          mockAnnotations.value = annotationsRef.value
        }),
        deleteAnnotations: mockDeleteAnnotations.mockImplementation(async (ids: string[]) => {
          const set = new Set(ids)
          annotationsRef.value = annotationsRef.value.filter(a => !set.has(a.id))
          mockAnnotations.value = annotationsRef.value
        }),
        __setAnnotations: (next: PdfAnnotation[]) => {
          annotationsRef.value = next
          mockAnnotations.value = next
        },
        __setActiveColor: (color: 'yellow' | 'green' | 'blue' | 'pink' | 'purple') => {
          activeColorRef.value = color
          mockActiveColor.value = color
        },
      }
    },
  }
})

vi.mock('../../utils/workspaceAssetUrl', () => ({
  safeWorkspaceAssetUrl: (src: string) => `asset://${src}`,
}))

vi.mock('../../tauri/commands', () => ({
  noteCommands: {
    openWorkspaceAsset: vi.fn(),
  },
}))

vi.mock('../../stores/tabs', () => ({
  useTabsStore: () => ({
    tabs: [],
    updatePdfTabPage: mockUpdatePdfTabPage,
  }),
}))

vi.mock('../../stores/tree', () => ({
  useTreeStore: () => ({
    noteById: mockNoteById,
  }),
}))

vi.mock('../../ui/composables/useToast', () => ({
  useToast: () => ({
    showToast: vi.fn(),
  }),
}))

vi.mock('../../app/composables/pdf/usePdfCitationInsert', () => ({
  usePdfCitationInsert: () => ({
    insertCitationIntoNote: mockInsertCitationIntoNote,
  }),
}))

vi.mock('./PdfNoteSidePane.vue', () => ({
  default: { name: 'PdfNoteSidePane', template: '<div class="pdf-note-pane-stub" />' },
}))

vi.mock('./PdfAnnotationsSidebar.vue', () => ({
  default: { name: 'PdfAnnotationsSidebar', template: '<div class="pdf-annotations-stub" />' },
}))

const i18n = createI18n({ legacy: false, locale: 'en', messages: { en } })

function createMockPdfDoc(pagesText: string[][]) {
  return {
    numPages: pagesText.length,
    destroy: vi.fn(async () => {}),
    getPage: vi.fn(async (pageNum: number) => {
      const items = (pagesText[pageNum - 1] ?? []).map(str => ({ str }))
      return {
        getViewport: ({ scale }: { scale: number }) => ({
          width: 600 * scale,
          height: 800 * scale,
        }),
        render: () => ({
          promise: Promise.resolve(),
          cancel: vi.fn(),
        }),
        getTextContent: async () => ({ items }),
      }
    }),
  }
}

class MockIntersectionObserver {
  private cb: IntersectionObserverCallback

  constructor(cb: IntersectionObserverCallback) {
    this.cb = cb
  }

  observe = (target: Element) => {
    this.cb(
      [
        {
          isIntersecting: true,
          intersectionRatio: 0.5,
          target,
        } as IntersectionObserverEntry,
      ],
      this as unknown as IntersectionObserver,
    )
  }

  disconnect = vi.fn()
  unobserve = vi.fn()
  takeRecords = () => []
}

async function flushAsync() {
  for (let i = 0; i < 8; i += 1) {
    await Promise.resolve()
  }
  await nextTick()
}

describe('PdfViewerView', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockNoteById.clear()
    mockInsertCitationIntoNote.mockResolvedValue(true)
    const annStore = usePdfAnnotations({ value: null } as never, { value: '' } as never) as unknown as {
      __setAnnotations: (next: PdfAnnotation[]) => void
      __setActiveColor: (color: 'yellow' | 'green' | 'blue' | 'pink' | 'purple') => void
    }
    annStore.__setAnnotations([])
    annStore.__setActiveColor('yellow')
    vi.stubGlobal('IntersectionObserver', MockIntersectionObserver)
    Element.prototype.scrollIntoView = vi.fn()
    HTMLCanvasElement.prototype.getContext = vi.fn(() => ({
      setTransform: vi.fn(),
    })) as unknown as typeof HTMLCanvasElement.prototype.getContext

    mockLoadPdfJs.mockResolvedValue({
      TextLayer: class {
        private container: HTMLElement
        private items: Array<{ str?: string }>

        constructor(opts: {
          textContentSource: { items: Array<{ str?: string }> }
          container: HTMLElement
        }) {
          this.container = opts.container
          this.items = opts.textContentSource.items
        }

        async render() {
          for (const item of this.items) {
            const span = document.createElement('span')
            span.textContent = item.str ?? ''
            this.container.appendChild(span)
          }
        }

        cancel() {}
      },
    })

    mockLoadPdfDocument.mockResolvedValue(
      createMockPdfDoc([
        ['Database ', 'theory and ', 'Database systems'],
        ['No match on page two'],
        ['Another database example'],
      ]),
    )
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    document.body.innerHTML = ''
  })

  function mountViewer() {
    return mount(PdfViewerView, {
      props: {
        workspacePath: '/workspace',
        assetSrc: 'docs/test.pdf',
        initialPage: 1,
        title: 'test.pdf',
      },
      global: {
        plugins: [i18n],
      },
      attachTo: document.body,
    })
  }

  it('searches across pages, highlights matches in text layer, and cycles prev/next match buttons', async () => {
    const wrapper = mountViewer()
    await flushAsync()

    const searchInput = wrapper.find('.pdf-viewer__search-input')
    await searchInput.setValue('database')
    await new Promise(resolve => setTimeout(resolve, 170))
    await flushAsync()

    expect(wrapper.find('.pdf-viewer__search-count').text()).toBe('1/3')
    expect(wrapper.findAll('mark.pdf-search-highlight')).toHaveLength(3)
    expect(wrapper.findAll('mark.pdf-search-highlight.is-active')).toHaveLength(1)

    const prevBtn = wrapper.find(`button[aria-label="${en.pdfViewer.prevMatch}"]`)
    const nextBtn = wrapper.find(`button[aria-label="${en.pdfViewer.nextMatch}"]`)

    await nextBtn.trigger('click')
    await flushAsync()
    expect(wrapper.find('.pdf-viewer__search-count').text()).toBe('2/3')

    await nextBtn.trigger('click')
    await flushAsync()
    expect(wrapper.find('.pdf-viewer__search-count').text()).toBe('3/3')

    await nextBtn.trigger('click')
    await flushAsync()
    expect(wrapper.find('.pdf-viewer__search-count').text()).toBe('1/3')

    await prevBtn.trigger('click')
    await flushAsync()
    expect(wrapper.find('.pdf-viewer__search-count').text()).toBe('3/3')

    const clearBtn = wrapper.find(`button[aria-label="${en.pdfViewer.clearSearch}"]`)
    await clearBtn.trigger('click')
    await flushAsync()
    expect(wrapper.findAll('mark.pdf-search-highlight')).toHaveLength(0)

    wrapper.unmount()
  })

  it('toggles the left pages sidebar with page thumbnails', async () => {
    const wrapper = mountViewer()
    await flushAsync()

    expect(wrapper.find('.pdf-pages-sidebar').exists()).toBe(false)

    const toggleBtn = wrapper.find(`button[aria-label="${en.pdfViewer.togglePagesSidebar}"]`)
    await toggleBtn.trigger('click')
    await flushAsync()

    expect(wrapper.find('.pdf-pages-sidebar').exists()).toBe(true)
    expect(wrapper.findAll('.pdf-page-thumb')).toHaveLength(3)

    await toggleBtn.trigger('click')
    await flushAsync()
    expect(wrapper.find('.pdf-pages-sidebar').exists()).toBe(false)

    wrapper.unmount()
  })

  it('handles Ctrl + "+" / "-" / "0" zoom shortcuts and prevents default browser zoom', async () => {
    const wrapper = mountViewer()
    await flushAsync()

    expect(wrapper.find('.pdf-viewer__zoom-label').text()).toBe('115%')

    const dispatchZoomKey = (init: KeyboardEventInit) => {
      const event = new KeyboardEvent('keydown', {
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
        ...init,
      })
      window.dispatchEvent(event)
      return event
    }

    const plusEvent = dispatchZoomKey({ key: '+', code: 'Equal', shiftKey: true })
    await flushAsync()
    expect(plusEvent.defaultPrevented).toBe(true)
    expect(wrapper.find('.pdf-viewer__zoom-label').text()).toBe('130%')

    const equalEvent = dispatchZoomKey({ key: '=', code: 'Equal' })
    await flushAsync()
    expect(equalEvent.defaultPrevented).toBe(true)
    expect(wrapper.find('.pdf-viewer__zoom-label').text()).toBe('145%')

    const numpadAddEvent = dispatchZoomKey({ key: '+', code: 'NumpadAdd' })
    await flushAsync()
    expect(numpadAddEvent.defaultPrevented).toBe(true)
    expect(wrapper.find('.pdf-viewer__zoom-label').text()).toBe('160%')

    const minusEvent = dispatchZoomKey({ key: '-', code: 'Minus' })
    await flushAsync()
    expect(minusEvent.defaultPrevented).toBe(true)
    expect(wrapper.find('.pdf-viewer__zoom-label').text()).toBe('145%')

    const numpadSubEvent = dispatchZoomKey({ key: '-', code: 'NumpadSubtract' })
    await flushAsync()
    expect(numpadSubEvent.defaultPrevented).toBe(true)
    expect(wrapper.find('.pdf-viewer__zoom-label').text()).toBe('130%')

    const resetEvent = dispatchZoomKey({ key: '0', code: 'Digit0' })
    await flushAsync()
    expect(resetEvent.defaultPrevented).toBe(true)
    expect(wrapper.find('.pdf-viewer__zoom-label').text()).toBe('115%')

    wrapper.unmount()
  })

  it('opens toolbar when clicking an existing highlight and deletes it via remove button', async () => {
    const wrapper = mountViewer()
    await flushAsync()

    const annStore = usePdfAnnotations({ value: null } as never, { value: '' } as never) as unknown as {
      annotations: { value: PdfAnnotation[] }
      __setAnnotations: (next: PdfAnnotation[]) => void
    }
    annStore.__setAnnotations([
      {
        id: 'ann-1',
        page: 1,
        color: 'purple',
        quote: 'Database theory',
        comment: '',
        rects: [{ x: 0.1, y: 0.2, width: 0.4, height: 0.05 }],
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    ])
    await flushAsync()

    const pageEl = wrapper.find('[data-pdf-page="1"]').element as HTMLElement
    vi.spyOn(pageEl, 'getBoundingClientRect').mockReturnValue({
      left: 100,
      top: 100,
      right: 700,
      bottom: 900,
      width: 600,
      height: 800,
      x: 100,
      y: 100,
      toJSON: () => ({}),
    })

    const textSpan = pageEl.querySelector('.pdf-page__text-layer span') as HTMLElement
    textSpan.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 220, clientY: 280 }))
    await new Promise(resolve => setTimeout(resolve, 10))
    await flushAsync()

    const removeBtn = wrapper.find(`button[aria-label="${en.pdfViewer.removeHighlight}"]`)
    expect(removeBtn.exists()).toBe(true)
    expect(wrapper.find('.pdf-color-dot--purple.is-active').exists()).toBe(true)

    await removeBtn.trigger('click')
    await flushAsync()

    expect(mockDeleteAnnotations).toHaveBeenCalledWith(['ann-1'])
    expect(annStore.annotations.value).toHaveLength(0)
    expect(wrapper.find('.pdf-selection-toolbar').exists()).toBe(false)

    wrapper.unmount()
  })

  it('toggles off same-color highlight and recolors in-place for different color on click', async () => {
    const wrapper = mountViewer()
    await flushAsync()

    const annStore = usePdfAnnotations({ value: null } as never, { value: '' } as never) as unknown as {
      annotations: { value: PdfAnnotation[] }
      __setAnnotations: (next: PdfAnnotation[]) => void
    }
    annStore.__setAnnotations([
      {
        id: 'ann-1',
        page: 1,
        color: 'yellow',
        quote: 'Database theory',
        comment: '',
        rects: [{ x: 0.1, y: 0.2, width: 0.4, height: 0.05 }],
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    ])
    await flushAsync()

    const pageEl = wrapper.find('[data-pdf-page="1"]').element as HTMLElement
    vi.spyOn(pageEl, 'getBoundingClientRect').mockReturnValue({
      left: 100,
      top: 100,
      right: 700,
      bottom: 900,
      width: 600,
      height: 800,
      x: 100,
      y: 100,
      toJSON: () => ({}),
    })
    const textSpan = pageEl.querySelector('.pdf-page__text-layer span') as HTMLElement

    // Click highlight, then click a different color (green) -> updates color in-place
    textSpan.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 220, clientY: 280 }))
    await new Promise(resolve => setTimeout(resolve, 10))
    await flushAsync()

    await wrapper.find('.pdf-color-dot--green').trigger('click')
    await flushAsync()

    expect(mockUpdateAnnotationColor).toHaveBeenCalledWith('ann-1', 'green')
    expect(mockAddAnnotation).not.toHaveBeenCalled()
    expect(annStore.annotations.value).toHaveLength(1)
    expect(annStore.annotations.value[0].color).toBe('green')

    // Click highlight again, then click the same color (green) -> toggles/removes it
    textSpan.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 220, clientY: 280 }))
    await new Promise(resolve => setTimeout(resolve, 10))
    await flushAsync()

    await wrapper.find('.pdf-color-dot--green').trigger('click')
    await flushAsync()

    expect(mockDeleteAnnotations).toHaveBeenCalledWith(['ann-1'])
    expect(annStore.annotations.value).toHaveLength(0)

    wrapper.unmount()
  })

  it('removes overlapping highlight instead of stacking when drag-selecting over it', async () => {
    const wrapper = mountViewer()
    await flushAsync()

    const annStore = usePdfAnnotations({ value: null } as never, { value: '' } as never) as unknown as {
      annotations: { value: PdfAnnotation[] }
      __setAnnotations: (next: PdfAnnotation[]) => void
    }
    annStore.__setAnnotations([
      {
        id: 'ann-1',
        page: 1,
        color: 'purple',
        quote: 'Database ',
        comment: '',
        rects: [{ x: 0.1, y: 0.2, width: 0.4, height: 0.05 }],
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    ])
    await flushAsync()

    const pageEl = wrapper.find('[data-pdf-page="1"]').element as HTMLElement
    vi.spyOn(pageEl, 'getBoundingClientRect').mockReturnValue({
      left: 100,
      top: 100,
      right: 700,
      bottom: 900,
      width: 600,
      height: 800,
      x: 100,
      y: 100,
      toJSON: () => ({}),
    })

    const textSpan = pageEl.querySelector('.pdf-page__text-layer span') as HTMLElement
    const fakeRange = {
      commonAncestorContainer: textSpan,
      getClientRects: () => [
        { left: 160, top: 260, width: 240, height: 40, right: 400, bottom: 300, x: 160, y: 260, toJSON: () => ({}) },
      ],
      getBoundingClientRect: () => ({
        left: 160,
        top: 260,
        width: 240,
        height: 40,
        right: 400,
        bottom: 300,
        x: 160,
        y: 260,
        toJSON: () => ({}),
      }),
    }
    const removeAllRanges = vi.fn()
    vi.spyOn(window, 'getSelection').mockReturnValue({
      isCollapsed: false,
      rangeCount: 1,
      toString: () => 'Database ',
      getRangeAt: () => fakeRange as unknown as Range,
      removeAllRanges,
    } as unknown as Selection)

    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
    await new Promise(resolve => setTimeout(resolve, 10))
    await flushAsync()

    expect(wrapper.findAll('.pdf-selection-rect')).toHaveLength(1)
    expect(wrapper.find(`button[aria-label="${en.pdfViewer.removeHighlight}"]`).exists()).toBe(true)
    await wrapper.find('.pdf-color-dot--purple').trigger('click')
    await flushAsync()

    expect(mockDeleteAnnotations).toHaveBeenCalledWith(['ann-1'])
    expect(mockAddAnnotation).not.toHaveBeenCalled()
    expect(annStore.annotations.value).toHaveLength(0)
    expect(wrapper.findAll('.pdf-selection-rect')).toHaveLength(0)

    wrapper.unmount()
  })

  it('uses NvSelect to pick a target note when citing with multiple notes available', async () => {
    mockNoteById.set('note-1', { title: 'Note One' })
    mockNoteById.set('note-2', { title: 'Note Two' })

    const wrapper = mountViewer()
    await flushAsync()

    const pageEl = wrapper.find('[data-pdf-page="1"]').element as HTMLElement
    vi.spyOn(pageEl, 'getBoundingClientRect').mockReturnValue({
      left: 100,
      top: 100,
      right: 700,
      bottom: 900,
      width: 600,
      height: 800,
      x: 100,
      y: 100,
      toJSON: () => ({}),
    })

    const textSpan = pageEl.querySelector('.pdf-page__text-layer span') as HTMLElement
    const fakeRange = {
      commonAncestorContainer: textSpan,
      getClientRects: () => [
        { left: 160, top: 260, width: 240, height: 40, right: 400, bottom: 300, x: 160, y: 260, toJSON: () => ({}) },
      ],
      getBoundingClientRect: () => ({
        left: 160,
        top: 260,
        width: 240,
        height: 40,
        right: 400,
        bottom: 300,
        x: 160,
        y: 260,
        toJSON: () => ({}),
      }),
    }
    vi.spyOn(window, 'getSelection').mockReturnValue({
      isCollapsed: false,
      rangeCount: 1,
      toString: () => 'Database theory',
      getRangeAt: () => fakeRange as unknown as Range,
      removeAllRanges: vi.fn(),
    } as unknown as Selection)

    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
    await new Promise(resolve => setTimeout(resolve, 10))
    await flushAsync()

    const trigger = wrapper.find('.pdf-selection-toolbar__cite-select .nv-select__trigger')
    expect(trigger.exists()).toBe(true)
    await trigger.trigger('click')
    await flushAsync()

    const menuOptions = Array.from(document.body.querySelectorAll<HTMLButtonElement>('.nv-select__menu .nv-select__option'))
    expect(menuOptions.map(o => o.textContent?.trim())).toEqual(['Note One', 'Note Two'])

    menuOptions[1].click()
    await flushAsync()

    expect(mockInsertCitationIntoNote).toHaveBeenCalledWith('note-2', expect.objectContaining({
      assetSrc: 'docs/test.pdf',
      page: 1,
      quote: 'Database theory',
    }))

    wrapper.unmount()
  })

  it('supports compact embedded mode with 100% default zoom, hidden title/badge, closed sidebar, and no tab page updates', async () => {
    const wrapper = mount(PdfViewerView, {
      props: {
        workspacePath: '/workspace',
        assetSrc: 'docs/test.pdf',
        initialPage: 1,
        title: 'test.pdf',
        embedded: true,
      },
      global: {
        plugins: [i18n],
      },
      attachTo: document.body,
    })
    await flushAsync()

    expect(wrapper.find('.pdf-viewer').classes()).toContain('pdf-viewer--embedded')
    expect(wrapper.find('.pdf-viewer__zoom-label').text()).toBe('100%')
    expect(wrapper.find('.pdf-viewer__badge').exists()).toBe(false)
    expect(wrapper.find('.pdf-viewer__title').exists()).toBe(false)
    expect(wrapper.find('.pdf-sidebar').exists()).toBe(false)
    expect(mockUpdatePdfTabPage).not.toHaveBeenCalled()

    await wrapper.find(`button[aria-label="${en.pdfViewer.toggleAnnotations}"]`).trigger('click')
    await flushAsync()
    expect(wrapper.find('.pdf-sidebar').exists()).toBe(true)
    expect(wrapper.find('.pdf-sidebar__tabs').exists()).toBe(false)
    expect(wrapper.find('.pdf-annotations-stub').exists()).toBe(true)

    wrapper.unmount()
  })

  it('renders live selection rects on selectionchange before mouseup and clears when selection collapses', async () => {
    const wrapper = mountViewer()
    await flushAsync()

    const pageEl = wrapper.find('[data-pdf-page="1"]').element as HTMLElement
    vi.spyOn(pageEl, 'getBoundingClientRect').mockReturnValue({
      left: 100,
      top: 100,
      right: 700,
      bottom: 900,
      width: 600,
      height: 800,
      x: 100,
      y: 100,
      toJSON: () => ({}),
    })

    const textSpan = pageEl.querySelector('.pdf-page__text-layer span') as HTMLElement
    const fakeRange = {
      commonAncestorContainer: textSpan,
      getClientRects: () => [
        { left: 160, top: 260, width: 240, height: 40, right: 400, bottom: 300, x: 160, y: 260, toJSON: () => ({}) },
      ],
      getBoundingClientRect: () => ({
        left: 160,
        top: 260,
        width: 240,
        height: 40,
        right: 400,
        bottom: 300,
        x: 160,
        y: 260,
        toJSON: () => ({}),
      }),
    }
    let collapsed = false
    vi.spyOn(window, 'getSelection').mockImplementation(() => ({
      isCollapsed: collapsed,
      rangeCount: collapsed ? 0 : 1,
      toString: () => (collapsed ? '' : 'Database '),
      getRangeAt: () => fakeRange as unknown as Range,
      removeAllRanges: vi.fn(),
    }) as unknown as Selection)

    document.dispatchEvent(new Event('selectionchange'))
    await new Promise(resolve => requestAnimationFrame(resolve))
    await flushAsync()

    expect(wrapper.findAll('.pdf-selection-rect')).toHaveLength(1)
    expect(wrapper.find('.pdf-selection-toolbar').exists()).toBe(false)

    collapsed = true
    document.dispatchEvent(new Event('selectionchange'))
    await new Promise(resolve => requestAnimationFrame(resolve))
    await flushAsync()

    expect(wrapper.findAll('.pdf-selection-rect')).toHaveLength(0)

    wrapper.unmount()
  })
})
