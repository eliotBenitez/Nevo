import { describe, expect, it } from 'vitest'
import { fitProofCardsWithinPages } from './useProofCardLayout'

describe('fitProofCardsWithinPages', () => {
  it('moves an overflowing stack upward while preserving anchor order and page bounds', () => {
    const positions = fitProofCardsWithinPages([
      { id: 'a', page: 1, pageTop: 0, pageHeight: 300, rawTop: 210, height: 90 },
      { id: 'b', page: 1, pageTop: 0, pageHeight: 300, rawTop: 220, height: 90 },
    ])

    expect(positions.positions.get('a')).toBe(13)
    expect(positions.positions.get('b')).toBe(107)
    expect(positions.positions.get('b')! + 90).toBeLessThanOrEqual(288)
  })

  it('keeps independently laid out pages at their own offsets', () => {
    const positions = fitProofCardsWithinPages([
      { id: 'a', page: 1, pageTop: 0, pageHeight: 300, rawTop: 280, height: 80 },
      { id: 'b', page: 2, pageTop: 320, pageHeight: 300, rawTop: 20, height: 80 },
    ])

    expect(positions.positions.get('a')).toBe(208)
    expect(positions.positions.get('b')).toBe(340)
    expect(positions.positions.get('a')! + 80).toBeLessThan(positions.positions.get('b')!)
  })

  it('caps crowded cards so a page stack cannot spill into the next page', () => {
    const layout = fitProofCardsWithinPages(Array.from({ length: 4 }, (_, index) => ({
      id: `m${index}`,
      page: 1,
      pageTop: 0,
      pageHeight: 300,
      rawTop: 0,
      height: 90,
    })))

    expect(layout.maxHeights.size).toBe(4)
    expect([...layout.positions.entries()].every(([id, top]) => top + layout.maxHeights.get(id)! <= 288)).toBe(true)
  })
})
