<script setup lang="ts">
import { computed } from 'vue'
import {
  computeMinimapTransform,
  prepareMinimapScene,
  projectMinimapScene,
  type CanvasBounds,
  type CanvasCamera,
  type CanvasConnector,
  type CanvasElement,
  type CanvasSnapshotV1,
  type MinimapLayout,
  type PreparedMinimapScene,
} from '../../../core/canvas'

const props = defineProps<{
  snapshot: CanvasSnapshotV1
  effectiveFrame: CanvasBounds
  camera: CanvasCamera
  viewportWidth: number
  viewportHeight: number
  drafts?: Readonly<Record<string, Partial<CanvasElement>>>
  connectorDrafts?: Readonly<Record<string, Partial<CanvasConnector>>>
}>()

const scene = computed(() => prepareMinimapScene({
  snapshot: props.snapshot,
  effectiveFrame: props.effectiveFrame,
  drafts: props.drafts,
  connectorDrafts: props.connectorDrafts,
}))

const transform = computed(() => computeMinimapTransform(
  scene.value.contentBounds,
  props.camera,
  props.viewportWidth,
  props.viewportHeight,
))

let lastScene: PreparedMinimapScene | null = null
let lastKey = ''
let lastProjected: Pick<MinimapLayout, 'frame' | 'elements' | 'connectors'> | null = null

const projectedScene = computed(() => {
  const currentScene = scene.value
  const tr = transform.value
  const key = `${tr.worldBounds.x}:${tr.worldBounds.y}:${tr.worldBounds.width}:${tr.worldBounds.height}:${tr.scale}`
  if (lastScene === currentScene && lastKey === key && lastProjected) {
    return lastProjected
  }
  const next = projectMinimapScene(currentScene, tr)
  lastScene = currentScene
  lastKey = key
  lastProjected = next
  return next
})
</script>

<template>
  <div class="canvas-minimap tw:box-border tw:absolute tw:right-4 tw:bottom-4 tw:z-20 tw:h-[116px] tw:w-[176px] tw:overflow-hidden tw:rounded-xl tw:border tw:border-solid tw:border-(--border-subtle) tw:bg-[color-mix(in_srgb,var(--surface-canvas)_88%,transparent)] tw:shadow-(--shadow-raised) tw:max-[720px]:hidden" aria-hidden="true">
    <svg
      class="canvas-minimap__scene tw:pointer-events-none tw:block tw:size-full"
      :viewBox="`0 0 ${transform.width} ${transform.height}`"
    >
      <g v-if="projectedScene.connectors.length" class="canvas-minimap__connectors">
        <line
          v-for="connector in projectedScene.connectors"
          :key="connector.id"
          :x1="connector.x1"
          :y1="connector.y1"
          :x2="connector.x2"
          :y2="connector.y2"
          :stroke="connector.color"
          stroke-opacity="0.75"
          stroke-width="1"
        />
      </g>
      <rect
        class="canvas-minimap__block"
        :x="projectedScene.frame.x"
        :y="projectedScene.frame.y"
        :width="projectedScene.frame.width"
        :height="projectedScene.frame.height"
        rx="2"
        fill="var(--text-muted)"
        fill-opacity="0.35"
        stroke="var(--text-muted)"
        stroke-opacity="0.55"
        stroke-width="0.75"
      />
      <g
        v-for="item in projectedScene.elements"
        :key="item.id"
        class="canvas-minimap__element"
        :opacity="item.opacity"
        :transform="item.rotation ? `rotate(${item.rotation} ${item.x + item.width / 2} ${item.y + item.height / 2})` : undefined"
      >
        <ellipse
          v-if="item.kind === 'shape' && item.shape === 'ellipse'"
          :cx="item.x + item.width / 2"
          :cy="item.y + item.height / 2"
          :rx="item.width / 2"
          :ry="item.height / 2"
          :fill="item.fill"
          :stroke="item.stroke"
          stroke-width="1.25"
        />
        <polygon
          v-else-if="item.kind === 'shape' && item.shape === 'diamond'"
          :points="`${item.x + item.width / 2},${item.y} ${item.x + item.width},${item.y + item.height / 2} ${item.x + item.width / 2},${item.y + item.height} ${item.x},${item.y + item.height / 2}`"
          :fill="item.fill"
          :stroke="item.stroke"
          stroke-width="1.25"
        />
        <polyline
          v-else-if="(item.kind === 'freehand' || item.kind === 'highlighter') && item.points"
          :points="item.points"
          fill="none"
          :stroke="item.stroke"
          :stroke-width="item.kind === 'highlighter' ? 2.5 : 1.25"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
        <rect
          v-else
          :x="item.x"
          :y="item.y"
          :width="item.width"
          :height="item.height"
          rx="1.5"
          :fill="item.fill"
          :stroke="item.stroke"
          :stroke-width="item.stroke === 'none' ? 0 : 1.25"
          :stroke-dasharray="item.dashed ? '3 2' : undefined"
        />
      </g>
    </svg>
    <div
      class="canvas-minimap__viewport tw:box-border tw:absolute tw:border tw:border-solid tw:border-accent tw:bg-[color-mix(in_srgb,var(--accent)_10%,transparent)]"
      :style="{
        left: `${transform.viewport.x}px`,
        top: `${transform.viewport.y}px`,
        width: `${transform.viewport.width}px`,
        height: `${transform.viewport.height}px`,
      }"
    />
  </div>
</template>
