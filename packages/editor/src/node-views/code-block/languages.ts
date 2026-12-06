import type { Extension } from '@codemirror/state'

export const DEFAULT_CODE_LANGUAGES = [
  'javascript',
  'typescript',
  'json',
  'css',
  'html',
  'markdown',
  'rust',
  'python',
  'go',
  'sql',
] as const

const LANGUAGE_ALIASES: Record<string, string> = {
  js: 'javascript',
  jsx: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  ts: 'typescript',
  tsx: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  py: 'python',
  rs: 'rust',
  md: 'markdown',
  golang: 'go',
  htm: 'html',
}

const LANGUAGE_LABELS: Record<string, string> = {
  javascript: 'JavaScript',
  typescript: 'TypeScript',
  json: 'JSON',
  css: 'CSS',
  html: 'HTML',
  markdown: 'Markdown',
  rust: 'Rust',
  python: 'Python',
  go: 'Go',
  sql: 'SQL',
}

const languageCache = new Map<string, Promise<Extension | null>>()

/** Normalizes common language aliases and casing to canonical CodeMirror language ids. */
export function normalizeCodeLanguage(language: string | null | undefined): string {
  const raw = language?.trim().toLowerCase() ?? ''
  if (!raw) return ''
  return LANGUAGE_ALIASES[raw] ?? raw
}

/** Formats a language id into a human-readable label for the selector UI. */
export function formatLanguageLabel(language: string | null | undefined, plainTextLabel = 'Plain text'): string {
  const normalized = normalizeCodeLanguage(language)
  if (!normalized) return plainTextLabel
  return LANGUAGE_LABELS[normalized] ?? normalized.charAt(0).toUpperCase() + normalized.slice(1)
}

/** Lazily loads and caches the CodeMirror language extension for a normalized language id. */
export function loadCodeMirrorLanguage(language: string | null | undefined): Promise<Extension | null> {
  const normalized = normalizeCodeLanguage(language)
  if (!normalized) return Promise.resolve(null)

  const cached = languageCache.get(normalized)
  if (cached) return cached

  if (!(normalized in LANGUAGE_LABELS)) {
    return Promise.resolve(null)
  }

  const loader = (async (): Promise<Extension | null> => {
    switch (normalized) {
      case 'javascript': {
        const { javascript } = await import('@codemirror/lang-javascript')
        return javascript({ jsx: true })
      }
      case 'typescript': {
        const { javascript } = await import('@codemirror/lang-javascript')
        return javascript({ typescript: true, jsx: true })
      }
      case 'json': {
        const { json } = await import('@codemirror/lang-json')
        return json()
      }
      case 'css': {
        const { css } = await import('@codemirror/lang-css')
        return css()
      }
      case 'html': {
        const { html } = await import('@codemirror/lang-html')
        return html()
      }
      case 'markdown': {
        const { markdown } = await import('@codemirror/lang-markdown')
        return markdown()
      }
      case 'rust': {
        const { rust } = await import('@codemirror/lang-rust')
        return rust()
      }
      case 'python': {
        const { python } = await import('@codemirror/lang-python')
        return python()
      }
      case 'go': {
        const { go } = await import('@codemirror/lang-go')
        return go()
      }
      case 'sql': {
        const { sql } = await import('@codemirror/lang-sql')
        return sql()
      }
      default:
        return null
    }
  })().catch(() => {
    languageCache.delete(normalized)
    return null
  })

  languageCache.set(normalized, loader)
  return loader
}
