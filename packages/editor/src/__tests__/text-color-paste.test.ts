// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { DOMParser } from 'prosemirror-model'
import { nevoBaseSchema } from '../schema'
import { isDefaultForegroundColor } from '../schema/marks'

describe('isDefaultForegroundColor', () => {
  it('strips Gemini and light-mode default near-black text colors', () => {
    const lightModeDefaults = [
      '#1f1f1f',
      'rgb(31, 31, 31)',
      '#1b1c1d',
      'rgb(27, 28, 29)',
      '#202124',
      '#3c4043',
      '#444746',
      '#37352f',
      '#374151',
      'rgba(0, 0, 0, 0.87)',
      '#000',
      '#000000',
      'black',
    ]
    for (const color of lightModeDefaults) {
      expect(isDefaultForegroundColor(color), color).toBe(true)
    }
  })

  it('strips dark-mode default white and near-white text colors', () => {
    const darkModeDefaults = [
      '#ffffff',
      '#e3e3e3',
      'rgb(227, 227, 227)',
      '#c4c7c5',
      'rgba(255, 255, 255, 0.81)',
      'white',
    ]
    for (const color of darkModeDefaults) {
      expect(isDefaultForegroundColor(color), color).toBe(true)
    }
  })

  it('strips modern CSS color syntaxes and keywords for default foregrounds', () => {
    const modernDefaults = [
      'rgb(31 31 31)',
      'rgb(31 31 31 / 0.87)',
      'rgb(12% 12% 12%)',
      'hsl(210 8% 15%)',
      'oklch(0.24 0 0)',
      'oklch(0.91 0.005 250)',
      'color(srgb 0.12 0.12 0.12)',
      'var(--gm-colortext-primary)',
      'transparent',
      'currentColor',
      'initial',
      'inherit',
      'unset',
      'revert',
      'revert-layer',
      'windowtext',
      'canvastext',
      'rgba(200, 50, 50, 0)',
      'oklch(0.6 0.2 25 / 0)',
      '',
    ]
    for (const color of modernDefaults) {
      expect(isDefaultForegroundColor(color), color).toBe(true)
    }
  })

  it('preserves intentional Nevo text colors and chromatic dark colors', () => {
    const preserved = [
      '#ef4444',
      '#f97316',
      '#eab308',
      '#22c55e',
      '#3b82f6',
      '#a855f7',
      '#6b7280',
      'rgb(239, 68, 68)',
      '#112233',
      'oklch(0.6 0.2 25)',
    ]
    for (const color of preserved) {
      expect(isDefaultForegroundColor(color), color).toBe(false)
    }
  })
})

describe('textColorMarkSpec DOM parsing', () => {
  it('drops Gemini default foreground color while keeping formatting and explicit colors', () => {
    const container = document.createElement('div')
    container.innerHTML =
      '<p style="color: rgb(31, 31, 31);"><strong>I. READING</strong> <em>text</em> <span style="color: #ef4444;">accent</span></p>'

    const doc = DOMParser.fromSchema(nevoBaseSchema).parse(container)
    const paragraph = doc.firstChild
    expect(paragraph?.type.name).toBe('paragraph')

    const spans: Array<{ text: string; marks: Array<{ type: string; attrs: Record<string, unknown> }> }> = []
    paragraph?.forEach((node) => {
      spans.push({
        text: node.text ?? '',
        marks: node.marks.map((m) => ({ type: m.type.name, attrs: m.attrs })),
      })
    })

    const reading = spans.find((s) => s.text === 'I. READING')
    expect(reading?.marks.map((m) => m.type)).toEqual(['strong'])

    const emText = spans.find((s) => s.text === 'text')
    expect(emText?.marks.map((m) => m.type)).toEqual(['em'])

    const accent = spans.find((s) => s.text === 'accent')
    expect(accent?.marks).toHaveLength(1)
    expect(accent?.marks[0]?.type).toBe('text_color')
    expect(['#ef4444', 'rgb(239, 68, 68)']).toContain(accent?.marks[0]?.attrs.color)
  })
})
