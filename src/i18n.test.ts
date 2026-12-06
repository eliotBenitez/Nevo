import { afterEach, describe, expect, it, vi } from 'vitest'
import { applyAppLocale, i18n } from './i18n'

afterEach(async () => {
  await applyAppLocale('ru')
})

describe('applyAppLocale', () => {
  it('updates i18n and document language', async () => {
    await applyAppLocale('en')

    expect(i18n.global.locale.value).toBe('en')
    expect(document.documentElement.lang).toBe('en')

    await applyAppLocale('ru')

    expect(i18n.global.locale.value).toBe('ru')
    expect(document.documentElement.lang).toBe('ru')
  })

  it.each(['fr', 'es', 'de', 'zh'] as const)('applies the %s locale', async (locale) => {
    const applied = await applyAppLocale(locale)

    expect(applied).toBe(true)
    expect(i18n.global.locale.value).toBe(locale)
    expect(document.documentElement.lang).toBe(locale)
    expect(i18n.global.te('workspace.home.search', locale)).toBe(true)
  })

  it('returns false when an in-flight applyAppLocale is superseded by a newer call', async () => {
    vi.resetModules()
    const { applyAppLocale: freshApply, i18n: freshI18n } = await import('./i18n')
    const first = freshApply('fr')
    const second = freshApply('en')

    expect(await second).toBe(true)
    expect(await first).toBe(false)
    expect(freshI18n.global.locale.value).toBe('en')
  })
})
