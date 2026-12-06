import { createI18n } from 'vue-i18n'
import type { AppLocale } from './types/workspace'
import en from './locales/en.json'
import ru from './locales/ru.json'

type MessageSchema = typeof en

export const i18n = createI18n({
  legacy: false,
  locale: 'ru',
  fallbackLocale: 'en',
  messages: { en, ru } as Record<AppLocale, MessageSchema>,
})

const lazyLocaleLoaders: Partial<Record<AppLocale, () => Promise<{ default: Record<string, unknown> }>>> = {
  fr: () => import('./locales/fr.json'),
  es: () => import('./locales/es.json'),
  de: () => import('./locales/de.json'),
  zh: () => import('./locales/zh.json'),
}
const loadedLocales = new Set<AppLocale>(['en', 'ru'])
const pendingLocaleLoads = new Map<AppLocale, Promise<void>>()
let localeRequestSeq = 0

export async function ensureLocaleMessages(locale: AppLocale): Promise<void> {
  if (loadedLocales.has(locale)) return
  const inflight = pendingLocaleLoads.get(locale)
  if (inflight) return inflight

  const load = lazyLocaleLoaders[locale]
  if (!load) return

  const promise = load()
    .then((catalog) => {
      i18n.global.mergeLocaleMessage(locale, catalog.default)
      loadedLocales.add(locale)
    })
    .finally(() => {
      pendingLocaleLoads.delete(locale)
    })
  pendingLocaleLoads.set(locale, promise)
  return promise
}

export async function applyAppLocale(locale: AppLocale): Promise<boolean> {
  const requestId = ++localeRequestSeq
  if (!loadedLocales.has(locale)) {
    await ensureLocaleMessages(locale)
    if (requestId !== localeRequestSeq) return false
  }
  i18n.global.locale.value = locale
  document.documentElement.lang = locale
  return true
}
