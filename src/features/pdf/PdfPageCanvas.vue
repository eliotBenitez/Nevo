<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { PDFDocumentProxy, PDFPageProxy, RenderTask } from 'pdfjs-dist'
import { loadPdfJs } from './pdfjsLoader'
import { applyTextLayerHighlights } from './pdfSearch'
import type { PdfAnnotation, PdfHighlightRect } from '../../types/pdf'

const props = defineProps<{
  pdfDoc: PDFDocumentProxy
  pageNumber: number
  scale: number
  annotations: PdfAnnotation[]
  activeAnnotationId?: string | null
  selectionRects?: PdfHighlightRect[]
  searchQuery?: string
  activeSearchMatchIndex?: number | null
  scrollRoot: HTMLElement | null
}>()

const emit = defineEmits<{
  'page-visible': [pageNumber: number]
}>()

const pageContainerRef = ref<HTMLElement | null>(null)
const canvasRef = ref<HTMLCanvasElement | null>(null)
const textLayerRef = ref<HTMLElement | null>(null)

const pageWidth = ref(612)
const pageHeight = ref(792)
const isVisible = ref(false)
const textLayerRendered = ref(false)

let observer: IntersectionObserver | null = null
let activeRenderTask: RenderTask | null = null
let activeTextLayer: { cancel: () => void } | null = null
let renderSeq = 0
let renderedKey = ''

function syncSearchHighlights(scrollToActive: boolean) {
  if (!textLayerRendered.value || !textLayerRef.value) return
  const activeMark = applyTextLayerHighlights(
    textLayerRef.value,
    props.searchQuery ?? '',
    props.activeSearchMatchIndex ?? null,
  )
  if (scrollToActive && activeMark) {
    activeMark.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' })
  }
}

function cancelActiveRender() {
  if (activeRenderTask) {
    activeRenderTask.cancel()
    activeRenderTask = null
  }
  if (activeTextLayer) {
    activeTextLayer.cancel()
    activeTextLayer = null
  }
}

async function renderPage() {
  if (!isVisible.value) return
  const canvas = canvasRef.value
  const textLayerEl = textLayerRef.value
  if (!canvas || !textLayerEl) return

  const key = `${props.pageNumber}:${props.scale}`
  const seq = ++renderSeq
  cancelActiveRender()
  renderedKey = ''
  textLayerRendered.value = false

  try {
    const page: PDFPageProxy = await props.pdfDoc.getPage(props.pageNumber)
    if (seq !== renderSeq) return

    const viewport = page.getViewport({ scale: props.scale })
    pageWidth.value = viewport.width
    pageHeight.value = viewport.height

    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    canvas.width = Math.floor(viewport.width * dpr)
    canvas.height = Math.floor(viewport.height * dpr)
    canvas.style.width = `${viewport.width}px`
    canvas.style.height = `${viewport.height}px`

    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)

    const renderTask = page.render({
      canvas,
      canvasContext: ctx,
      viewport,
    })
    activeRenderTask = renderTask
    await renderTask.promise
    if (seq !== renderSeq) return
    activeRenderTask = null

    textLayerEl.innerHTML = ''
    textLayerEl.style.setProperty('--scale-factor', String(props.scale))
    textLayerEl.style.setProperty('--total-scale-factor', String(props.scale))
    textLayerEl.style.setProperty('--scale-round-x', '1px')
    textLayerEl.style.setProperty('--scale-round-y', '1px')
    const pdfjs = await loadPdfJs()
    if (seq !== renderSeq) return
    const textContent = await page.getTextContent()
    if (seq !== renderSeq) return

    const textLayer = new pdfjs.TextLayer({
      textContentSource: textContent,
      container: textLayerEl,
      viewport,
    })
    activeTextLayer = textLayer
    await textLayer.render()
    if (seq !== renderSeq) return
    activeTextLayer = null
    renderedKey = key
    textLayerRendered.value = true
    syncSearchHighlights(props.activeSearchMatchIndex != null)
  } catch {
    // Rendering can be cancelled on rapid zoom/scroll; ignore cancelled renders.
  }
}

function setupObserver() {
  observer?.disconnect()
  const el = pageContainerRef.value
  if (!el) return

  observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          isVisible.value = true
          if (entry.intersectionRatio >= 0.35) {
            emit('page-visible', props.pageNumber)
          }
          if (renderedKey !== `${props.pageNumber}:${props.scale}`) {
            void renderPage()
          }
        }
      }
    },
    {
      root: props.scrollRoot,
      rootMargin: '320px 0px',
      threshold: [0.05, 0.35],
    },
  )
  observer.observe(el)
}

onMounted(() => {
  setupObserver()
})

watch(() => props.scrollRoot, () => {
  setupObserver()
})

watch([() => props.pdfDoc, () => props.pageNumber, () => props.scale], () => {
  renderedKey = ''
  if (isVisible.value) {
    void renderPage()
  }
})

watch([() => props.searchQuery, () => props.activeSearchMatchIndex], () => {
  syncSearchHighlights(props.activeSearchMatchIndex != null)
})

onBeforeUnmount(() => {
  renderSeq += 1
  cancelActiveRender()
  observer?.disconnect()
  observer = null
})
</script>

<template>
  <div
    ref="pageContainerRef"
    class="pdf-page"
    :data-pdf-page="pageNumber"
    :style="{ width: `${pageWidth}px`, height: `${pageHeight}px` }"
  >
    <canvas ref="canvasRef" class="pdf-page__canvas" />
    <div class="pdf-page__highlights" aria-hidden="true">
      <template v-for="ann in annotations" :key="ann.id">
        <div
          v-for="(rect, idx) in ann.rects"
          :key="`${ann.id}-${idx}`"
          class="pdf-highlight-rect"
          :class="[`pdf-highlight-rect--${ann.color}`, { 'is-active': activeAnnotationId === ann.id }]"
          :style="{
            left: `${rect.x * 100}%`,
            top: `${rect.y * 100}%`,
            width: `${rect.width * 100}%`,
            height: `${rect.height * 100}%`,
          }"
        />
      </template>
      <div
        v-for="(rect, idx) in selectionRects ?? []"
        :key="`sel-${idx}`"
        class="pdf-selection-rect"
        :style="{
          left: `${rect.x * 100}%`,
          top: `${rect.y * 100}%`,
          width: `${rect.width * 100}%`,
          height: `${rect.height * 100}%`,
        }"
      />
    </div>
    <div ref="textLayerRef" class="pdf-page__text-layer textLayer" />
  </div>
</template>
