import { describe, expect, it } from 'vitest'
import type { BlockNode } from '@nevo/editor/types/content'
import {
  diffWords,
  extractBlockTextMap,
  layoutMarginCards,
} from '../diff'

function sampleDoc(): BlockNode {
  return {
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        attrs: { id: 'b1' },
        content: [{ type: 'text', text: 'Fast local cache cache for Typst notes.' }],
      },
      {
        type: 'heading',
        attrs: { id: 'b2', level: 2 },
        content: [{ type: 'text', text: 'Results' }],
      },
    ],
  }
}

describe('proof diff & content helpers', () => {
  it('computes word-level LCS diff', () => {
    expect(diffWords('fast local search', 'fast offline search index')).toEqual([
      { kind: 'same', text: 'fast' },
      { kind: 'del', text: 'local' },
      { kind: 'add', text: 'offline' },
      { kind: 'same', text: 'search' },
      { kind: 'add', text: 'index' },
    ])
  })

  it('uses a bounded delete/add diff for very large blocks', () => {
    const before = Array.from({ length: 600 }, (_, index) => `old${index}`).join(' ')
    const after = Array.from({ length: 600 }, (_, index) => `new${index}`).join(' ')
    const result = diffWords(before, after)
    expect(result).toHaveLength(2)
    expect(result[0]).toEqual({ kind: 'del', text: before })
    expect(result[1]).toEqual({ kind: 'add', text: after })
  })

  it('extracts plain text by block id', () => {
    const map = extractBlockTextMap(sampleDoc())
    expect(map.get('b1')).toBe('Fast local cache cache for Typst notes.')
    expect(map.get('b2')).toBe('Results')
  })

  it('stacks margin cards without overlap', () => {
    const positions = layoutMarginCards([
      { id: 'c2', rawTop: 50, height: 100 },
      { id: 'c1', rawTop: 20, height: 100 },
      { id: 'c3', rawTop: 300, height: 80 },
    ], 8)
    expect(positions.get('c1')).toBe(20)
    expect(positions.get('c2')).toBe(128)
    expect(positions.get('c3')).toBe(300)
  })

  it('extracts top-level blocks without explicit attrs.id via nevo-top-{index}', () => {
    const plainDoc: BlockNode = {
      type: 'doc',
      content: [
        { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Title' }] },
        { type: 'paragraph', content: [{ type: 'text', text: 'Hello world' }] },
      ],
    }

    const map = extractBlockTextMap(plainDoc)
    expect(map.get('nevo-top-0')).toBe('Title')
    expect(map.get('nevo-top-1')).toBe('Hello world')

  })
})
