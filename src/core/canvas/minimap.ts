import { unionBounds } from './geometry'
import type {
  CanvasBounds,
  CanvasCamera,
  CanvasConnector,
  CanvasElement,
  CanvasPoint,
  CanvasSnapshotV1,
} from './types'

export const MINIMAP_INNER_WIDTH = 174
export const MINIMAP_INNER_HEIGHT = 114
export const MINIMAP_PADDING = 8
const MAX_MINIMAP_STROKE_POINTS = 48

export interface MinimapRect {
  x: number
  y: number
  width: number
  height: number
}

export interface MinimapElement extends MinimapRect {
  id: string
  kind: CanvasElement['kind']
  shape?: 'rectangle' | 'ellipse' | 'diamond'
  rotation: number
  fill: string
  stroke: string
  opacity: number
  dashed?: boolean
  points?: string
}

export interface MinimapConnector {
  id: string
  x1: number
  y1: number
  x2: number
  y2: number
  color: string
}

export interface MinimapLayout {
  width: number
  height: number
  frame: MinimapRect
  elements: MinimapElement[]
  connectors: MinimapConnector[]
  viewport: MinimapRect
}

export interface ComputeMinimapLayoutInput {
  snapshot: CanvasSnapshotV1
  effectiveFrame: CanvasBounds
  camera: CanvasCamera
  viewportWidth: number
  viewportHeight: number
  drafts?: Readonly<Record<string, Partial<CanvasElement>>>
  connectorDrafts?: Readonly<Record<string, Partial<CanvasConnector>>>
  width?: number
  height?: number
  padding?: number
}

function downsamplePoints(points: readonly CanvasPoint[], maxPoints: number): readonly CanvasPoint[] {
  if (points.length <= maxPoints) return points
  const result: CanvasPoint[] = []
  const step = (points.length - 1) / (maxPoints - 1)
  for (let i = 0; i < maxPoints; i++) {
    result.push(points[Math.round(i * step)])
  }
  return result
}

function resolveElementAppearance(element: CanvasElement): Pick<MinimapElement, 'fill' | 'stroke' | 'opacity' | 'dashed'> {
  const style = element.style
  switch (element.kind) {
    case 'shape':
      return {
        fill: style?.fill || 'var(--surface-canvas)',
        stroke: style?.stroke || 'var(--border-strong)',
        opacity: style?.opacity ?? 1,
      }
    case 'note':
      return {
        fill: style?.fill || '#fff8c5',
        stroke: style?.stroke || '#e6c84f',
        opacity: style?.opacity ?? 1,
      }
    case 'note-link':
      return {
        fill: style?.fill || 'var(--surface-canvas)',
        stroke: style?.stroke || 'var(--border-strong)',
        opacity: style?.opacity ?? 1,
      }
    case 'frame':
      return {
        fill: style?.fill || 'none',
        stroke: style?.stroke || 'var(--accent)',
        opacity: style?.opacity ?? 1,
        dashed: true,
      }
    case 'freehand':
    case 'highlighter':
      return {
        fill: 'none',
        stroke: style?.stroke || (element.kind === 'highlighter' ? '#facc15' : 'var(--text-primary)'),
        opacity: style?.opacity ?? (element.kind === 'highlighter' ? 0.45 : 0.9),
      }
    case 'text':
      return {
        fill: style?.textColor || 'var(--text-primary)',
        stroke: 'none',
        opacity: (style?.opacity ?? 1) * 0.65,
      }
    case 'image':
      return {
        fill: 'color-mix(in srgb, var(--accent) 18%, var(--surface-raised))',
        stroke: 'var(--border-strong)',
        opacity: style?.opacity ?? 1,
      }
  }
}

export interface PreparedMinimapElement {
  id: string
  kind: CanvasElement['kind']
  shape?: 'rectangle' | 'ellipse' | 'diamond'
  rotation: number
  bounds: CanvasBounds
  appearance: Pick<MinimapElement, 'fill' | 'stroke' | 'opacity' | 'dashed'>
  strokePoints?: readonly CanvasPoint[]
  strokeDx: number
  strokeDy: number
}

export interface PreparedMinimapConnector {
  id: string
  from: CanvasPoint
  to: CanvasPoint
  color: string
}

export interface PreparedMinimapScene {
  effectiveFrame: CanvasBounds
  elements: PreparedMinimapElement[]
  connectors: PreparedMinimapConnector[]
  contentBounds: CanvasBounds
}

export interface MinimapTransform {
  width: number
  height: number
  worldBounds: CanvasBounds
  scale: number
  offsetX: number
  offsetY: number
  viewportBounds: CanvasBounds
  viewport: MinimapRect
}

export interface PrepareMinimapSceneInput {
  snapshot: CanvasSnapshotV1
  effectiveFrame: CanvasBounds
  drafts?: Readonly<Record<string, Partial<CanvasElement>>>
  connectorDrafts?: Readonly<Record<string, Partial<CanvasConnector>>>
}

/**
 * Prepares scene geometry, stroke downsampling, and content bounds
 * independently of the camera and viewport so pan/zoom only re-projects when
 * the world bounds actually change.
 */
export function prepareMinimapScene(input: PrepareMinimapSceneInput): PreparedMinimapScene {
  const resolvedPairs = Object.values(input.snapshot.elements)
    .map(original => ({
      original,
      draft: input.drafts?.[original.id],
      resolved: { ...original, ...input.drafts?.[original.id] } as CanvasElement,
    }))
    .sort((a, b) => a.resolved.zIndex - b.resolved.zIndex)

  const resolvedConnectors = Object.values(input.snapshot.connectors)
    .map(connector => ({ ...connector, ...input.connectorDrafts?.[connector.id] }))
    .sort((a, b) => a.zIndex - b.zIndex)

  const connectorBounds: CanvasBounds[] = resolvedConnectors.map((connector) => {
    const minX = Math.min(connector.from.x, connector.to.x)
    const minY = Math.min(connector.from.y, connector.to.y)
    return {
      x: minX,
      y: minY,
      width: Math.max(1, Math.abs(connector.to.x - connector.from.x)),
      height: Math.max(1, Math.abs(connector.to.y - connector.from.y)),
    }
  })

  const elements: PreparedMinimapElement[] = resolvedPairs.map(({ original, draft, resolved }) => {
    const isStroke = (resolved.kind === 'freehand' || resolved.kind === 'highlighter') && resolved.points.length > 0
    const hasDraftPoints = draft !== undefined && 'points' in draft && draft.points !== undefined
    return {
      id: resolved.id,
      kind: resolved.kind,
      ...(resolved.kind === 'shape' ? { shape: resolved.shape } : {}),
      rotation: resolved.rotation ?? 0,
      bounds: { x: resolved.x, y: resolved.y, width: resolved.width, height: resolved.height },
      appearance: resolveElementAppearance(resolved),
      ...(isStroke ? { strokePoints: downsamplePoints(resolved.points, MAX_MINIMAP_STROKE_POINTS) } : {}),
      strokeDx: isStroke && !hasDraftPoints ? resolved.x - original.x : 0,
      strokeDy: isStroke && !hasDraftPoints ? resolved.y - original.y : 0,
    }
  })

  const connectors: PreparedMinimapConnector[] = resolvedConnectors.map(connector => ({
    id: connector.id,
    from: connector.from,
    to: connector.to,
    color: connector.color || 'var(--text-muted)',
  }))

  const contentBounds = unionBounds([
    input.effectiveFrame,
    ...elements.map(el => el.bounds),
    ...connectorBounds,
  ])!

  return {
    effectiveFrame: input.effectiveFrame,
    elements,
    connectors,
    contentBounds,
  }
}

function projectRectWithTransform(
  bounds: CanvasBounds,
  minSize: number,
  worldBounds: CanvasBounds,
  scale: number,
  offsetX: number,
  offsetY: number,
): MinimapRect {
  const rawWidth = bounds.width * scale
  const rawHeight = bounds.height * scale
  const projectedWidth = Math.max(minSize, rawWidth)
  const projectedHeight = Math.max(minSize, rawHeight)
  return {
    x: offsetX + (bounds.x - worldBounds.x) * scale - (projectedWidth - rawWidth) / 2,
    y: offsetY + (bounds.y - worldBounds.y) * scale - (projectedHeight - rawHeight) / 2,
    width: projectedWidth,
    height: projectedHeight,
  }
}

/** Computes minimap scale, offset, and projected viewport rect from content bounds and camera. */
export function computeMinimapTransform(
  contentBounds: CanvasBounds,
  camera: CanvasCamera,
  viewportWidth: number,
  viewportHeight: number,
  width = MINIMAP_INNER_WIDTH,
  height = MINIMAP_INNER_HEIGHT,
  padding = MINIMAP_PADDING,
): MinimapTransform {
  const safeZoom = Math.max(0.01, Number.isFinite(camera.zoom) ? camera.zoom : 1)
  const safeX = Number.isFinite(camera.x) ? camera.x : 0
  const safeY = Number.isFinite(camera.y) ? camera.y : 0
  const safeViewportW = Number.isFinite(viewportWidth) ? Math.max(1, viewportWidth) : 1
  const safeViewportH = Number.isFinite(viewportHeight) ? Math.max(1, viewportHeight) : 1

  const viewportBounds: CanvasBounds = {
    x: safeX,
    y: safeY,
    width: safeViewportW / safeZoom,
    height: safeViewportH / safeZoom,
  }

  const worldBounds = unionBounds([contentBounds, viewportBounds])!
  const availWidth = Math.max(1, width - padding * 2)
  const availHeight = Math.max(1, height - padding * 2)
  const scale = Math.min(
    availWidth / Math.max(1, worldBounds.width),
    availHeight / Math.max(1, worldBounds.height),
  )
  const offsetX = padding + (availWidth - worldBounds.width * scale) / 2
  const offsetY = padding + (availHeight - worldBounds.height * scale) / 2

  return {
    width,
    height,
    worldBounds,
    scale,
    offsetX,
    offsetY,
    viewportBounds,
    viewport: projectRectWithTransform(viewportBounds, 4, worldBounds, scale, offsetX, offsetY),
  }
}

/** Projects a prepared scene into minimap SVG coordinates using the given transform. */
export function projectMinimapScene(
  scene: PreparedMinimapScene,
  transform: Pick<MinimapTransform, 'worldBounds' | 'scale' | 'offsetX' | 'offsetY'>,
): Pick<MinimapLayout, 'frame' | 'elements' | 'connectors'> {
  const { worldBounds, scale, offsetX, offsetY } = transform
  const projectX = (x: number) => offsetX + (x - worldBounds.x) * scale
  const projectY = (y: number) => offsetY + (y - worldBounds.y) * scale

  return {
    frame: projectRectWithTransform(scene.effectiveFrame, 2, worldBounds, scale, offsetX, offsetY),
    elements: scene.elements.map((item) => {
      const rect = projectRectWithTransform(item.bounds, 2, worldBounds, scale, offsetX, offsetY)
      const points = item.strokePoints
        ? item.strokePoints
            .map(point => `${projectX(point.x + item.strokeDx).toFixed(2)},${projectY(point.y + item.strokeDy).toFixed(2)}`)
            .join(' ')
        : undefined
      return {
        ...rect,
        id: item.id,
        kind: item.kind,
        ...(item.shape ? { shape: item.shape } : {}),
        rotation: item.rotation,
        ...item.appearance,
        ...(points ? { points } : {}),
      }
    }),
    connectors: scene.connectors.map(connector => ({
      id: connector.id,
      x1: projectX(connector.from.x),
      y1: projectY(connector.from.y),
      x2: projectX(connector.to.x),
      y2: projectY(connector.to.y),
      color: connector.color,
    })),
  }
}

/**
 * Projects the document frame, canvas elements, connectors, and current
 * viewport rectangle into the minimap coordinate space, fitting and centering
 * their combined union bounds inside the padded inner area.
 */
export function computeMinimapLayout(input: ComputeMinimapLayoutInput): MinimapLayout {
  const scene = prepareMinimapScene(input)
  const transform = computeMinimapTransform(
    scene.contentBounds,
    input.camera,
    input.viewportWidth,
    input.viewportHeight,
    input.width ?? MINIMAP_INNER_WIDTH,
    input.height ?? MINIMAP_INNER_HEIGHT,
    input.padding ?? MINIMAP_PADDING,
  )
  const projected = projectMinimapScene(scene, transform)
  return {
    width: transform.width,
    height: transform.height,
    ...projected,
    viewport: transform.viewport,
  }
}
