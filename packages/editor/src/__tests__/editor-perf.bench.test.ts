import { describe, expect, it, vi } from 'vitest'
import type { Node as PMNode } from 'prosemirror-model'
import { createNevoEditorState } from '../state'
import { nevoBaseSchema } from '../schema'
import { createTestView } from '../test-utils/editorView'

const s = nevoBaseSchema

function p(text: string): PMNode {
  return s.nodes.paragraph.create(null, text ? s.text(text) : undefined)
}

function h(level: number, text: string, collapsed = false): PMNode {
  return s.nodes.heading.create({ level, collapsed }, s.text(text))
}

function listItem(text: string): PMNode {
  return s.nodes.list_item.create(null, p(text))
}

function make4x4Table(idx: number): PMNode {
  const rows: PMNode[] = []
  for (let r = 0; r < 4; r += 1) {
    const cells: PMNode[] = []
    for (let c = 0; c < 4; c += 1) {
      const cellType = r === 0 ? s.nodes.table_header : s.nodes.table_cell
      cells.push(cellType.create(null, p(`Table ${idx} cell ${r},${c}`)))
    }
    rows.push(s.nodes.table_row.create(null, cells))
  }
  return s.nodes.table.create(null, rows)
}

function makeToggle(idx: number): PMNode {
  return s.nodes.toggle.create(
    { collapsed: idx % 3 === 0 },
    [
      s.nodes.toggle_title.create(null, s.text(`Toggle title ${idx}`)),
      p(`Toggle body line A for ${idx}`),
      p(`Toggle body line B for ${idx}`),
    ],
  )
}

function makeColumnList(idx: number): PMNode {
  return s.nodes.column_list.create(null, [
    s.nodes.column.create({ width: 1 }, [p(`Col A ${idx}`), p(`Col A2 ${idx}`)]),
    s.nodes.column.create({ width: 1 }, [p(`Col B ${idx}`), p(`Col B2 ${idx}`)]),
  ])
}

/**
 * Builds a ~500-top-level-block document with headings, paragraphs, nested lists,
 * toggles, tables (no formulas), and column_lists.
 */
function buildBenchDoc(): PMNode {
  const blocks: PMNode[] = []

  // ~35 headings + ~250 paragraphs
  for (let i = 0; i < 35; i += 1) {
    blocks.push(h((i % 3) + 1, `Section Heading ${i}`, i % 7 === 0))
    for (let j = 0; j < 7; j += 1) {
      blocks.push(
        p(`Paragraph ${i}.${j}: measuring editor transaction latency across realistic document structures.`),
      )
    }
  }

  // Nested bullet & ordered lists (~80 items total)
  for (let i = 0; i < 10; i += 1) {
    const bulletItems: PMNode[] = []
    for (let j = 0; j < 4; j += 1) {
      bulletItems.push(
        s.nodes.list_item.create(null, [
          p(`Bullet item ${i}.${j}`),
          s.nodes.bullet_list.create(null, [listItem(`Nested bullet ${i}.${j}`)]),
        ]),
      )
    }
    blocks.push(s.nodes.bullet_list.create(null, bulletItems))

    const orderedItems: PMNode[] = []
    for (let j = 0; j < 4; j += 1) {
      orderedItems.push(listItem(`Ordered item ${i}.${j}`))
    }
    blocks.push(s.nodes.ordered_list.create(null, orderedItems))
  }

  // 30 toggles
  for (let i = 0; i < 30; i += 1) {
    blocks.push(makeToggle(i))
  }

  // 20 4x4 tables (no formulas)
  for (let i = 0; i < 20; i += 1) {
    blocks.push(make4x4Table(i))
  }

  // 15 column_lists
  for (let i = 0; i < 15; i += 1) {
    blocks.push(makeColumnList(i))
  }

  return s.nodes.doc.create(null, blocks)
}

function findFirstTargetPos(doc: PMNode, predicate: (node: PMNode) => boolean): number {
  let found = -1
  doc.descendants((node, pos) => {
    if (found !== -1) return false
    if (predicate(node)) {
      found = pos + 1
      return false
    }
    return true
  })
  if (found === -1) throw new Error('Target block not found in bench doc')
  return found
}

function createBenchState(doc: PMNode) {
  return createNevoEditorState({
    schema: s,
    content: { type: 'doc', content: [] },
    preParsedDoc: doc,
    enableDateSuggest: true,
    internalLinkExists: () => true,
    dictation: { onStop: () => {}, t: (k) => k },
    voiceRecordingPlaceholder: {
      t: (k) => k,
      onStop: () => {},
      onCancel: () => {},
      getElapsedMs: () => 0,
    },
  })
}

function measureRuns(iterations: number, fn: (i: number) => void): { totalMs: number; medianMs: number } {
  const samples: number[] = []
  for (let i = 0; i < iterations; i += 1) {
    const t0 = performance.now()
    fn(i)
    samples.push(performance.now() - t0)
  }
  const totalMs = samples.reduce((a, b) => a + b, 0)
  const sorted = [...samples].sort((a, b) => a - b)
  const medianMs = sorted[Math.floor(sorted.length / 2)]
  return { totalMs, medianMs }
}

describe.skipIf(!process.env.NEVO_PERF_BENCH)('editor hot-path performance benchmark', () => {
  it('measures createNevoEditorState, 200 edits per block type, and 200 EditorView updates', () => {
    const doc = buildBenchDoc()
    expect(doc.childCount).toBeGreaterThanOrEqual(350)

    // 1. createNevoEditorState
    const createSetupStats = measureRuns(5, () => {
      createBenchState(doc)
    })

    // Helper for 200 sequential single-char inserts inside a target textblock
    const runInserts = (label: string, targetPos: number) => {
      let state = createBenchState(doc).state
      // Warm up 5 txs
      for (let w = 0; w < 5; w += 1) {
        state = state.apply(state.tr.insertText('x', targetPos + w))
      }
      const stats = measureRuns(200, (i) => {
        state = state.apply(state.tr.insertText('a', targetPos + 5 + i))
      })
      return { label, ...stats }
    }

    const paragraphPos = findFirstTargetPos(doc, (n) => n.type.name === 'paragraph' && n.textContent.startsWith('Paragraph'))
    const headingPos = findFirstTargetPos(doc, (n) => n.type.name === 'heading' && !n.attrs.collapsed)
    const toggleBodyPos = (() => {
      let found = -1
      doc.descendants((node, pos) => {
        if (found !== -1) return false
        if (node.type.name === 'toggle') {
          node.descendants((child, childOffset) => {
            if (found !== -1) return false
            if (child.type.name === 'paragraph') {
              found = pos + 1 + childOffset + 1
              return false
            }
            return true
          })
          return false
        }
        return true
      })
      return found
    })()

    const listItemParaPos = (() => {
      let found = -1
      doc.descendants((node, pos) => {
        if (found !== -1) return false
        if (node.type.name === 'list_item' && node.firstChild?.type.name === 'paragraph') {
          found = pos + 2
          return false
        }
        return true
      })
      return found
    })()

    const tableCellParaPos = (() => {
      let found = -1
      doc.descendants((node, pos) => {
        if (found !== -1) return false
        if (node.type.name === 'table_cell' && node.firstChild?.type.name === 'paragraph') {
          found = pos + 2
          return false
        }
        return true
      })
      return found
    })()

    const columnParaPos = (() => {
      let found = -1
      doc.descendants((node, pos) => {
        if (found !== -1) return false
        if (node.type.name === 'column' && node.firstChild?.type.name === 'paragraph') {
          found = pos + 2
          return false
        }
        return true
      })
      return found
    })()

    const results = [
      runInserts('200 inserts in paragraph', paragraphPos),
      runInserts('200 inserts in heading', headingPos),
      runInserts('200 inserts in toggle', toggleBodyPos),
    ]

    // 200 delete/replace inside list_item (insert 'z' then delete 1 char each iteration)
    {
      let state = createBenchState(doc).state
      const seed = 'z'.repeat(210)
      state = state.apply(state.tr.insertText(seed, listItemParaPos))
      const stats = measureRuns(200, () => {
        state = state.apply(state.tr.delete(listItemParaPos, listItemParaPos + 1))
      })
      results.push({ label: '200 deletes in list_item', ...stats })
    }

    results.push(runInserts('200 inserts in table cell', tableCellParaPos))
    results.push(runInserts('200 inserts in column', columnParaPos))

    // 200 EditorView dispatch cycles (with dictation inactive)
    let viewStats: { totalMs: number; medianMs: number }
    const hadResizeObserver = typeof globalThis.ResizeObserver !== 'undefined'
    if (!hadResizeObserver) {
      vi.stubGlobal('ResizeObserver', class {
        observe() {}
        unobserve() {}
        disconnect() {}
      })
    }
    try {
      const setup = createBenchState(doc)
      const mount = document.createElement('div')
      document.body.appendChild(mount)
      const view = createTestView(mount, {
        state: setup.state,
        nodeViews: setup.nodeViews,
        dispatchTransaction(tr) {
          view.updateState(view.state.apply(tr))
        },
      })
      try {
        // Warm up
        for (let w = 0; w < 5; w += 1) {
          view.dispatch(view.state.tr.insertText('x', paragraphPos + w))
        }
        viewStats = measureRuns(200, (i) => {
          view.dispatch(view.state.tr.insertText('a', paragraphPos + 5 + i))
        })
      } finally {
        mount.remove()
      }
    } finally {
      if (!hadResizeObserver) vi.unstubAllGlobals()
    }

    console.log('\n=== EDITOR PERF BENCH ===')
    console.log(`createNevoEditorState (x5): total=${createSetupStats.totalMs.toFixed(2)}ms median=${createSetupStats.medianMs.toFixed(2)}ms`)
    for (const r of results) {
      console.log(`${r.label.padEnd(28)}: total=${r.totalMs.toFixed(2)}ms median=${r.medianMs.toFixed(3)}ms`)
    }
    console.log(`${'200 EditorView dispatches'.padEnd(28)}: total=${viewStats.totalMs.toFixed(2)}ms median=${viewStats.medianMs.toFixed(3)}ms`)
  })
})
