import { describe, expect, it } from 'vitest'
import { parsePropertySearchQuery } from './propertyFilter'

describe('parsePropertySearchQuery', () => {
  it('parses Cyrillic and Latin key:value filters', () => {
    expect(parsePropertySearchQuery('приоритет:высокий status:active')).toEqual({
      filters: [
        { key: 'приоритет', value: 'высокий' },
        { key: 'status', value: 'active' },
      ],
      freeText: '',
    })
  })

  it('parses quoted values with spaces and keeps remaining free text', () => {
    expect(parsePropertySearchQuery('статус:"в работе" поиск по индексу')).toEqual({
      filters: [{ key: 'статус', value: 'в работе' }],
      freeText: 'поиск по индексу',
    })
  })

  it('ignores URLs with colons', () => {
    expect(parsePropertySearchQuery('https://example.com/docs')).toEqual({
      filters: [],
      freeText: 'https://example.com/docs',
    })
  })

  it('ignores time strings, Windows paths, and unclosed quotes', () => {
    expect(parsePropertySearchQuery('meeting at 12:30')).toEqual({
      filters: [],
      freeText: 'meeting at 12:30',
    })
    expect(parsePropertySearchQuery('C:\\docs\\notes')).toEqual({
      filters: [],
      freeText: 'C:\\docs\\notes',
    })
    expect(parsePropertySearchQuery('status:"in progress')).toEqual({
      filters: [],
      freeText: 'status:"in progress',
    })
  })
})
