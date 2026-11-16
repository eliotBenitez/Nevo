import { describe, expect, it } from 'vitest'
import { dateMentionSuggestions, formatDateMentionLabel, isPastDateMention } from './dateMention'

const today = new Date(2026, 10, 15)

describe('formatDateMentionLabel', () => {
  it('uses relative words for yesterday, today and tomorrow', () => {
    expect(formatDateMentionLabel('2026-11-15', 'en', today)).toBe('today')
    expect(formatDateMentionLabel('2026-11-16', 'en', today)).toBe('tomorrow')
    expect(formatDateMentionLabel('2026-11-14', 'en', today)).toBe('yesterday')
    expect(formatDateMentionLabel('2026-11-16', 'ru', today)).toBe('завтра')
  })

  it('omits the year in the current year and keeps it otherwise', () => {
    expect(formatDateMentionLabel('2026-12-24', 'en', today)).toBe('Dec 24')
    expect(formatDateMentionLabel('2027-01-05', 'en', today)).toBe('Jan 5, 2027')
  })

  it('returns the raw value for an invalid date', () => {
    expect(formatDateMentionLabel('2026-02-31', 'en', today)).toBe('2026-02-31')
    expect(formatDateMentionLabel('soon', 'en', today)).toBe('soon')
  })
})

describe('isPastDateMention', () => {
  it('is true only for days before today', () => {
    expect(isPastDateMention('2026-11-14', today)).toBe(true)
    expect(isPastDateMention('2026-11-15', today)).toBe(false)
    expect(isPastDateMention('garbage', today)).toBe(false)
  })
})

describe('dateMentionSuggestions', () => {
  it('lists the quick picks for an empty query', () => {
    expect(dateMentionSuggestions('', 'en', today).map(s => s.iso)).toEqual([
      '2026-11-15', '2026-11-16', '2026-11-14', '2026-11-22',
    ])
  })

  it('filters by English and localized words', () => {
    expect(dateMentionSuggestions('tom', 'en', today).map(s => s.iso)).toEqual(['2026-11-16'])
    expect(dateMentionSuggestions('зав', 'ru', today).map(s => s.iso)).toEqual(['2026-11-16'])
    expect(dateMentionSuggestions('nothing', 'en', today)).toEqual([])
  })

  it('parses typed dates and puts them first', () => {
    expect(dateMentionSuggestions('15.11', 'en', today).map(s => s.iso)).toEqual(['2026-11-15'])
    expect(dateMentionSuggestions('24.12', 'en', today)[0].iso).toBe('2026-12-24')
    expect(dateMentionSuggestions('1/2/2027', 'en', today)[0].iso).toBe('2027-02-01')
    expect(dateMentionSuggestions('2026-12-31', 'en', today)[0].iso).toBe('2026-12-31')
    expect(dateMentionSuggestions('5.3.27', 'en', today)[0].iso).toBe('2027-03-05')
  })

  it('rejects impossible typed dates', () => {
    expect(dateMentionSuggestions('31.02', 'en', today)).toEqual([])
    expect(dateMentionSuggestions('2026-13-01', 'en', today)).toEqual([])
  })
})
