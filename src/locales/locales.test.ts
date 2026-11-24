import { describe, expect, it } from 'vitest'
import { createI18n } from 'vue-i18n'
import en from './en.json'
import ru from './ru.json'
import fr from './fr.json'
import es from './es.json'
import de from './de.json'
import zh from './zh.json'

const localeMessages = [
  ['en', en],
  ['ru', ru],
  ['fr', fr],
  ['es', es],
  ['de', de],
  ['zh', zh],
] as const

// Read via tm() as a raw JSON snippet rather than compiled with t().
const RAW_TM_KEYS = new Set(['editor.vega.placeholder'])

function flattenKeys(value: unknown, prefix = ''): string[] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return [prefix]
  return Object.entries(value).flatMap(([key, child]) => flattenKeys(child, prefix ? `${prefix}.${key}` : key))
}

function compileAllMessages(
  locale: string,
  messages: typeof en | typeof cloudEn,
  skipKeys: Set<string> = new Set(),
) {
  const i18n = createI18n({
    legacy: false,
    locale,
    messages: { [locale]: messages },
    warnHtmlMessage: false,
  })
  const errors: string[] = []
  for (const key of flattenKeys(messages)) {
    if (skipKeys.has(key)) continue
    try {
      i18n.global.t(key)
    } catch (error) {
      errors.push(`${key}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  expect(errors).toEqual([])
  return i18n
}

describe('locale messages', () => {
  const referenceKeys = flattenKeys(en).sort()

  it.each([
    ['ru', ru],
    ['fr', fr],
    ['es', es],
    ['de', de],
    ['zh', zh],
  ] as const)('keeps %s message keys in sync with English', (_locale, messages) => {
    expect(flattenKeys(messages).sort()).toEqual(referenceKeys)
  })

  it.each(localeMessages)('defines query result field labels in %s', (_locale, messages) => {
    expect(messages.editor.queryBlock.fields).toEqual({
      title: expect.any(String),
      tags: expect.any(String),
      status: expect.any(String),
      type: expect.any(String),
      date: expect.any(String),
      folder: expect.any(String),
    })
  })

  it.each(localeMessages)('defines code block labels in %s', (_locale, messages) => {
    expect(messages.editor.codeBlock).toEqual({
      plainText: expect.any(String),
      languageAria: expect.any(String),
      copy: expect.any(String),
      copied: expect.any(String),
    })
  })

  it('defines concise single-word search labels for all locales', () => {
    expect(ru.workspace.titlebarSearch.placeholder).toBe('Поиск')
    expect(ru.workspace.home.search).toBe('Поиск')
    expect(en.workspace.titlebarSearch.placeholder).toBe('Search')
    expect(en.workspace.home.search).toBe('Search')
    expect(de.workspace.titlebarSearch.placeholder).toBe('Suchen')
    expect(de.workspace.home.search).toBe('Suchen')
    expect(es.workspace.titlebarSearch.placeholder).toBe('Buscar')
    expect(es.workspace.home.search).toBe('Buscar')
    expect(fr.workspace.titlebarSearch.placeholder).toBe('Rechercher')
    expect(fr.workspace.home.search).toBe('Rechercher')
    expect(zh.workspace.titlebarSearch.placeholder).toBe('搜索')
    expect(zh.workspace.home.search).toBe('搜索')
  })

  it.each(localeMessages)('compiles all %s messages with vue-i18n', (locale, messages) => {
    const instance = compileAllMessages(locale, messages, RAW_TM_KEYS)
    expect(instance.global.t('flashcards.cardModal.clozeHint')).toContain('{{')
    expect(instance.global.t('flashcards.cardModal.clozeHint')).toContain('}}')
    expect(instance.global.t('flashcards.cardModal.clozePlaceholder')).toContain('{{')
    expect(instance.global.t('flashcards.cardModal.clozePlaceholder')).toContain('}}')
  })

  it.each([
    ['en', en, '{{answer::hint}}', '{{100°C}}'],
    ['ru', ru, '{{ответ::подсказка}}', '{{100°C}}'],
  ] as const)('renders literal cloze braces in %s flashcards strings', (locale, messages, hintToken, placeholderToken) => {
    const instance = createI18n({
      legacy: false,
      locale,
      messages: { [locale]: messages },
      warnHtmlMessage: false,
    })
    expect(instance.global.t('flashcards.cardModal.clozeHint')).toContain(hintToken)
    expect(instance.global.t('flashcards.cardModal.clozePlaceholder')).toContain(placeholderToken)
  })

  it.each([
    ['en', cloudEn],
    ['ru', cloudRu],
    ['fr', cloudFr],
    ['es', cloudEs],
    ['de', cloudDe],
    ['zh', cloudZh],
  ] as const)('compiles all %s cloud messages with vue-i18n', (locale, messages) => {
    compileAllMessages(locale, messages)
  })
})
