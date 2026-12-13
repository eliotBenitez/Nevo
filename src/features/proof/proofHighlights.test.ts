import { describe, expect, it } from 'vitest'
import { findProofHighlightMatches } from './proofHighlights'

describe('findProofHighlightMatches', () => {
  it('does not highlight repeated quotes without enough context', () => {
    expect(findProofHighlightMatches('same quote, same quote', 'same quote')).toEqual([])
  })

  it('uses prefix and suffix to select one matching quote', () => {
    expect(findProofHighlightMatches('first quote end; second quote end', 'quote', 'second ', ' end'))
      .toEqual([24])
  })

  it('allows a quote when it has a single occurrence', () => {
    expect(findProofHighlightMatches('a unique quote here', 'unique quote')).toEqual([2])
  })
})
