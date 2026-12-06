import { describe, expect, it } from 'vitest'
import {
  applyTextLayerHighlights,
  clearTextLayerHighlights,
  extractPageSearchText,
  findSearchMatchesInText,
} from './pdfSearch'

describe('pdfSearch', () => {
  it('extracts page search text by concatenating item strings', () => {
    expect(extractPageSearchText([{ str: 'Теория ' }, { str: 'БД' }, {}, { str: ' и СУБД' }])).toBe(
      'Теория БД и СУБД',
    )
  })

  it('finds case-insensitive non-overlapping matches including Cyrillic', () => {
    expect(findSearchMatchesInText('База данных и база знаний', '  БАЗА ')).toEqual([
      { start: 0, end: 4 },
      { start: 14, end: 18 },
    ])
    expect(findSearchMatchesInText('aaaa', 'aa')).toEqual([
      { start: 0, end: 2 },
      { start: 2, end: 4 },
    ])
    expect(findSearchMatchesInText('hello', '   ')).toEqual([])
  })

  it('highlights single-span and cross-span matches, marks active match, and clears cleanly', () => {
    const container = document.createElement('div')
    const span1 = document.createElement('span')
    span1.textContent = 'Postgre'
    const span2 = document.createElement('span')
    span2.textContent = 'SQL and PostgreSQL'
    container.append(span1, span2)

    const active = applyTextLayerHighlights(container, 'postgresql', 1)
    const marks = Array.from(container.querySelectorAll<HTMLElement>('mark.pdf-search-highlight'))

    // First match spans across span1 ("Postgre") and span2 ("SQL"), second match is inside span2 ("PostgreSQL")
    expect(marks).toHaveLength(3)
    expect(marks[0]!.textContent).toBe('Postgre')
    expect(marks[1]!.textContent).toBe('SQL')
    expect(marks[2]!.textContent).toBe('PostgreSQL')
    expect(marks[0]!.dataset.searchMatchIndex).toBe('0')
    expect(marks[1]!.dataset.searchMatchIndex).toBe('0')
    expect(marks[2]!.dataset.searchMatchIndex).toBe('1')
    expect(marks[2]!.classList.contains('is-active')).toBe(true)
    expect(active).toBe(marks[2])

    // Re-applying with a different active index should be idempotent
    const nextActive = applyTextLayerHighlights(container, 'postgresql', 0)
    const nextMarks = Array.from(container.querySelectorAll('mark.pdf-search-highlight'))
    expect(nextMarks).toHaveLength(3)
    expect(nextMarks[0]!.classList.contains('is-active')).toBe(true)
    expect(nextMarks[2]!.classList.contains('is-active')).toBe(false)
    expect(nextActive).toBe(nextMarks[0])

    clearTextLayerHighlights(container)
    expect(container.querySelectorAll('mark.pdf-search-highlight')).toHaveLength(0)
    expect(span1.textContent).toBe('Postgre')
    expect(span2.textContent).toBe('SQL and PostgreSQL')
    expect(span1.childNodes).toHaveLength(1)
    expect(span2.childNodes).toHaveLength(1)
  })
})
