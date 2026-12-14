import type { Node as PMNode } from 'prosemirror-model'
import type { EditorView, NodeView } from 'prosemirror-view'
import {
  resolveNodePosition,
  getStringAttr,
  selectNodeAt,
  type CoreNodeViewOptions,
  type NodeViewPosition,
} from './utils'
import {
  createViewportRenderController,
  type ViewportRenderController,
} from './viewportRenderController'
import { MAX_EMBED_SOURCE_CHARS } from './embedLimits'

let vegaEmbedModule: typeof import('vega-embed')['default'] | null = null

async function loadVegaEmbed() {
  if (vegaEmbedModule) return vegaEmbedModule
  const mod = await import('vega-embed')
  vegaEmbedModule = mod.default
  return vegaEmbedModule
}

function isDarkTheme(): boolean {
  return document.documentElement.classList.contains('theme-dark')
}

function buildHeader(): HTMLElement {
  const header = document.createElement('div')
  header.className = 'nv-vega-header'

  const left = document.createElement('div')
  left.className = 'nv-vega-header-left'

  const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  icon.setAttribute('viewBox', '0 0 14 14')
  icon.setAttribute('fill', 'none')
  icon.setAttribute('stroke', 'currentColor')
  icon.setAttribute('stroke-width', '1.25')
  icon.setAttribute('stroke-linecap', 'round')
  icon.setAttribute('stroke-linejoin', 'round')
  icon.setAttribute('class', 'nv-vega-header-icon')

  const r1 = document.createElementNS('http://www.w3.org/2000/svg', 'rect')
  r1.setAttribute('x', '1'); r1.setAttribute('y', '8'); r1.setAttribute('width', '3'); r1.setAttribute('height', '5'); r1.setAttribute('rx', '0.5')
  const r2 = document.createElementNS('http://www.w3.org/2000/svg', 'rect')
  r2.setAttribute('x', '5.5'); r2.setAttribute('y', '5'); r2.setAttribute('width', '3'); r2.setAttribute('height', '8'); r2.setAttribute('rx', '0.5')
  const r3 = document.createElementNS('http://www.w3.org/2000/svg', 'rect')
  r3.setAttribute('x', '10'); r3.setAttribute('y', '1'); r3.setAttribute('width', '3'); r3.setAttribute('height', '12'); r3.setAttribute('rx', '0.5')

  icon.append(r1, r2, r3)

  const label = document.createElement('span')
  label.textContent = 'Chart'

  left.append(icon, label)

  const hint = document.createElement('span')
  hint.className = 'nv-vega-edit-hint'
  hint.textContent = 'Click to edit'

  header.append(left, hint)
  return header
}

export function createVegaNodeView(node: PMNode, view: EditorView, getPos: NodeViewPosition, options?: CoreNodeViewOptions): NodeView {
  const dom = document.createElement('div')
  dom.className = 'nv-vega-block'

  const rendered = document.createElement('div')
  rendered.className = 'nv-vega-render'

  dom.append(buildHeader(), rendered)

  let currentNode = node
  let lastRenderedSpec = ''
  let renderVersion = 0
  let currentView: { finalize: () => void } | null = null
  let viewportController: ViewportRenderController | null = null

  const sync = async () => {
    const specStr = getStringAttr(currentNode, 'spec')
    const version = ++renderVersion
    const isEmpty = specStr.trim().length === 0 || specStr.trim() === '{}'
    dom.dataset.empty = isEmpty ? 'true' : 'false'

    if (currentView) {
      currentView.finalize()
      currentView = null
    }

    if (isEmpty) {
      rendered.innerHTML = ''
      rendered.textContent = 'Add a chart — click to edit'
      dom.dataset.error = 'false'
      lastRenderedSpec = specStr
      return
    }

    // vega-embed has no input-size bound of its own; a huge spec (pasted/
    // imported content) can hang the tab. Skip rendering and let the user
    // shrink it — the block stays clickable/editable either way.
    if (specStr.length > MAX_EMBED_SOURCE_CHARS) {
      rendered.innerHTML = ''
      rendered.textContent = options?.t?.('editor.embeds.sourceTooLarge') ?? 'Source is too large to render — shorten it to continue'
      dom.dataset.error = 'true'
      lastRenderedSpec = specStr
      return
    }

    let parsed: unknown
    try {
      parsed = JSON.parse(specStr)
    } catch {
      rendered.innerHTML = ''
      rendered.textContent = 'Invalid JSON'
      dom.dataset.error = 'true'
      lastRenderedSpec = specStr
      return
    }

    try {
      rendered.innerHTML = ''
      rendered.classList.remove('nv-vega-landscape')
      const embed = await loadVegaEmbed()
      const result = await embed(rendered, parsed as Parameters<typeof embed>[1], {
        actions: false,
        renderer: 'svg',
        theme: isDarkTheme() ? 'dark' : undefined,
        // Tauri's CSP omits `unsafe-eval`, so Vega must interpret expressions via AST instead of `new Function`.
        ast: true,
      })
      if (
        !viewportController?.isActive()
        || getStringAttr(currentNode, 'spec') !== specStr
        || renderVersion !== version
      ) {
        result.view.finalize()
        rendered.replaceChildren()
        return
      }
      currentView = result.view
      dom.dataset.error = 'false'
      lastRenderedSpec = specStr

      const svg = rendered.querySelector('svg')
      if (svg) {
        const w = parseFloat(svg.getAttribute('width') || '0')
        const h = parseFloat(svg.getAttribute('height') || '0')
        if (w > 0 && h > 0 && w >= h) {
          rendered.classList.add('nv-vega-landscape')
        }
      }
    } catch {
      if (
        !viewportController?.isActive()
        || getStringAttr(currentNode, 'spec') !== specStr
        || renderVersion !== version
      ) return
      rendered.innerHTML = ''
      rendered.classList.remove('nv-vega-landscape')
      rendered.textContent = 'Invalid chart specification'
      dom.dataset.error = 'true'
      lastRenderedSpec = specStr
    }
  }

  viewportController = createViewportRenderController(dom, {
    render: sync,
    suspend: () => {
      renderVersion++
      if (currentView) {
        currentView.finalize()
        currentView = null
      }
      rendered.replaceChildren()
      rendered.classList.remove('nv-vega-landscape')
      lastRenderedSpec = ''
    },
    initialPlaceholderHeight: 260,
  })

  const requestVegaEdit = (event?: MouseEvent) => {
    const position = resolveNodePosition(getPos)
    if (typeof position !== 'number') return
    const anchorRect = event
      ? new DOMRect(event.clientX - 5, event.clientY - 5, 10, 10)
      : dom.getBoundingClientRect()
    options?.onRequestVegaEdit?.({ view, position, node: currentNode, anchorRect })
  }

  const onClick = (event: MouseEvent) => {
    event.preventDefault()
    event.stopPropagation()
    const position = resolveNodePosition(getPos)
    if (typeof position === 'number') {
      selectNodeAt(view, position)
    }
    requestVegaEdit(event)
  }

  dom.addEventListener('click', onClick)

  return {
    dom,
    update(nextNode) {
      if (nextNode.type !== currentNode.type) return false
      currentNode = nextNode
      const newSpec = getStringAttr(nextNode, 'spec')
      if (viewportController?.isActive() && newSpec !== lastRenderedSpec) {
        viewportController.requestRender()
      }
      return true
    },
    destroy() {
      renderVersion++
      viewportController?.destroy()
      if (currentView) {
        currentView.finalize()
        currentView = null
      }
      dom.removeEventListener('click', onClick)
    },
  }
}
