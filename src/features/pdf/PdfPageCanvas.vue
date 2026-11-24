<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { PDFDocumentProxy, PDFPageProxy, RenderTask } from 'pdfjs-dist'
import { loadPdfJs } from './pdfjsLoader'
import type { PdfAnnotation } from '../../types/pdf'

const props = defineProps<{
  pdfDoc: PDFDocumentProxy
  pageNumber: number
  scale: number
  annotations: PdfAnnotation[]
  activeAnnotationId?: string | null
  scrollRoot: HTMLElement | null
}>()

const emit = defineEmits<{
  'select-annotation': [id: string]
  'page-visible': [pageNumber: number]
}>()

const pageContainerRef = ref<HTMLElement | null>(null)
const canvasRef = ref<HTMLCanvasElement | null>(null)
const textLayerRef = ref<HTMLElement | null>(null)

const pageWidth = ref(612)
const pageHeight = ref(792)
const isVisible = ref(false)

let observer: IntersectionObserver | null = null
let activeRenderTask: RenderTask | null = null
let activeTextLayer: { cancel: () => void } | null = null
let renderSeq = 0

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

  const seq = ++renderSeq
  cancelActiveRender()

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
          void renderPage()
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
  if (isVisible.value) {
    void renderPage()
  }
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
        <button
          v-for="(rect, idx) in ann.rects"
          :key="`${ann.id}-${idx}`"
          type="button"
          class="pdf-highlight-rect"
          :class="[`pdf-highlight-rect--${ann.color}`, { 'is-active': activeAnnotationId === ann.id }]"
          :style="{
            left: `${rect.x * 100}%`,
            top: `${rect.y * 100}%`,
            width: `${rect.width * 100}%`,
            height: `${rect.height * 100}%`,
          }"
          @click.stop="emit('select-annotation', ann.id)"
        />
      </template>
    </div>
    <div ref="textLayerRef" class="pdf-page__text-layer textLayer" />
  </div>
</template>
