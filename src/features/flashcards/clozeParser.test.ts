import { describe, expect, it } from 'vitest'
import { parseClozeInput } from './clozeParser'

describe('parseClozeInput', () => {
  it('parses simple {{answer}} syntax', () => {
    expect(parseClozeInput('Water boils at {{100°C}}.')).toEqual({
      front: 'Water boils at [...].',
      back: '100°C',
      hint: '',
    })
  })

  it('parses {{cN::answer::hint}} and multiple blanks', () => {
    expect(parseClozeInput('{{c1::ATP::molecule}} is the {{c1::energy}} currency.')).toEqual({
      front: '[molecule] is the [...] currency.',
      back: 'ATP / energy',
      hint: 'molecule',
    })
  })

  it('returns null when no valid cloze span is found', () => {
    expect(parseClozeInput('')).toBeNull()
    expect(parseClozeInput('Plain text without braces')).toBeNull()
    expect(parseClozeInput('{{   }}')).toBeNull()
  })
})
