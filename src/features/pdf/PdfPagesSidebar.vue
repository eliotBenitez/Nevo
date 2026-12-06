<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist'

const props = defineProps<{
  pdfDoc: PDFDocumentProxy
  pageCount: number
  currentPage: number
  searchMatchPages?: ReadonlySet<number>
}>()

const emit = defineEmits<{
  'select-page': [page: number]
}>()

const { t } = useI18n()

const listRef = ref<HTMLElement | null>(null)
const canvasMap = new Map<number, HTMLCanvasElement>()
const renderedPages = new Set<number>()
const pendingPages = new Set<number>()
const activeTasks = new Map<number, RenderTask>()

let observer: IntersectionObserver | null = null
let renderGeneration = 0

function setCanvasRef(pageNum: number, el: HTMLCanvasElement | null) {
  if (el) {
    canvasMap.set(pageNum, el)
  } else {
    canvasMap.delete(pageNum)
  }
}

function cancelAllThumbnails() {
  renderGeneration += 1
  for (const task of activeTasks.values()) {
    task.cancel()
  }
  activeTasks.clear()
  pendingPages.clear()
  renderedPages.clear()
}

async function renderThumbnail(pageNum: number) {
  if (renderedPages.has(pageNum) || pendingPages.has(pageNum) || activeTasks.has(pageNum)) return
  const canvas = canvasMap.get(pageNum)
  if (!canvas) return

  const gen = renderGeneration
  pendingPages.add(pageNum)
  try {
    const page = await props.pdfDoc.getPage(pageNum)
    if (gen !== renderGeneration) return

    const unscaledViewport = page.getViewport({ scale: 1 })
    const targetWidth = 130
    const scale = unscaledViewport.width > 0 ? targetWidth / unscaledViewport.width : 0.2
    const viewport = page.getViewport({ scale })
    const dpr = Math.min(window.devicePixelRatio || 1, 2)

    canvas.width = Math.max(1, Math.floor(viewport.width * dpr))
    canvas.height = Math.max(1, Math.floor(viewport.height * dpr))
    canvas.style.width = `${viewport.width}px`
    canvas.style.height = `${viewport.height}px`

    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)

    const task = page.render({
      canvas,
      canvasContext: ctx,
      viewport,
    })
    activeTasks.set(pageNum, task)
    await task.promise
    if (gen !== renderGeneration) return
    renderedPages.add(pageNum)
  } catch {
    // Ignore cancelled or failed thumbnail renders.
  } finally {
    if (gen === renderGeneration) {
      pendingPages.delete(pageNum)
      activeTasks.delete(pageNum)
    }
  }
}

function setupObserver() {
  observer?.disconnect()
  observer = null

  const root = listRef.value
  if (!root || typeof IntersectionObserver === 'undefined') return

  observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue
        const pageAttr = (entry.target as HTMLElement).dataset.thumbPage
        const pageNum = pageAttr ? Number.parseInt(pageAttr, 10) : 0
        if (pageNum >= 1) {
          void renderThumbnail(pageNum)
        }
      }
    },
    {
      root,
      rootMargin: '200px 0px',
      threshold: 0.01,
    },
  )

  const buttons = root.querySelectorAll<HTMLElement>('[data-thumb-page]')
  for (const btn of buttons) {
    observer.observe(btn)
  }
}

function scrollActiveThumbnailIntoView(page: number) {
  const root = listRef.value
  if (!root) return
  const target = root.querySelector<HTMLElement>(`[data-thumb-page="${page}"]`)
  target?.scrollIntoView?.({ block: 'nearest' })
}

onMounted(() => {
  setupObserver()
  scrollActiveThumbnailIntoView(props.currentPage)
})

watch([() => props.pdfDoc, () => props.pageCount], () => {
  cancelAllThumbnails()
  void nextTick(() => {
    setupObserver()
  })
})

watch(() => props.currentPage, (page) => {
  scrollActiveThumbnailIntoView(page)
})

onBeforeUnmount(() => {
  cancelAllThumbnails()
  observer?.disconnect()
  observer = null
})
</script>

<template>
  <aside class="pdf-pages-sidebar" :aria-label="t('pdfViewer.pagesTitle')">
    <div class="pdf-pages-sidebar__header">
      <h2 class="pdf-pages-sidebar__title">{{ t('pdfViewer.pagesTitle') }}</h2>
      <span class="pdf-pages-sidebar__count">{{ pageCount }}</span>
    </div>

    <div ref="listRef" class="pdf-pages-sidebar__list">
      <button
        v-for="pageNum in pageCount"
        :key="pageNum"
        type="button"
        class="pdf-page-thumb"
        :class="{ 'is-active': pageNum === currentPage }"
        :data-thumb-page="pageNum"
        :aria-current="pageNum === currentPage ? 'page' : undefined"
        @click="emit('select-page', pageNum)"
      >
        <span class="pdf-page-thumb__canvas-wrap">
          <canvas
            :ref="(el) => setCanvasRef(pageNum, el as HTMLCanvasElement | null)"
            class="pdf-page-thumb__canvas"
          />
        </span>
        <span class="pdf-page-thumb__footer">
          <span>{{ pageNum }}</span>
          <span v-if="searchMatchPages?.has(pageNum)" class="pdf-page-thumb__match-dot" />
        </span>
      </button>
    </div>
  </aside>
</template>
