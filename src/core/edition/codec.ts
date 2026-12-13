import {
  EDITION_SNAPSHOT_VERSION,
  type EditionChapterRef,
  type EditionDecodeResult,
  type EditionDiagnostic,
  type EditionProfile,
  type EditionSnapshotV1,
} from './types'

export function createEditionChapterId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `chapter-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

export function createEdition(profile: EditionProfile = 'book'): EditionSnapshotV1 {
  return {
    version: EDITION_SNAPSHOT_VERSION,
    profile,
    cover: {
      enabled: true,
      subtitle: '',
      year: String(new Date().getFullYear()),
    },
    chapters: [],
  }
}

export function decodeEdition(value: unknown): EditionDecodeResult {
  let source = value
  if (typeof source === 'string') {
    try {
      source = JSON.parse(source) as unknown
    } catch {
      return failure('invalid', value, 'invalid-json', '$', 'Edition JSON could not be parsed.')
    }
  }

  if (!isRecord(source)) {
    return failure('invalid', value, 'expected-object', '$', 'Edition must be an object.')
  }
  if (source.version !== EDITION_SNAPSHOT_VERSION) {
    return failure('unsupported-version', value, 'unsupported-version', '$.version', 'Edition version is not supported.')
  }

  const issues: EditionDiagnostic[] = []
  if (!isEditionProfile(source.profile)) {
    issues.push(diagnostic('invalid-profile', '$.profile', 'Edition profile must be book, report, or article.'))
  }
  if (!isRecord(source.cover) || typeof source.cover.enabled !== 'boolean') {
    issues.push(diagnostic('invalid-cover', '$.cover', 'Edition cover must be an object with boolean enabled.'))
  } else {
    if (source.cover.subtitle !== undefined && typeof source.cover.subtitle !== 'string') {
      issues.push(diagnostic('invalid-cover-subtitle', '$.cover.subtitle', 'Edition cover subtitle must be a string.'))
    }
    if (source.cover.year !== undefined && typeof source.cover.year !== 'string') {
      issues.push(diagnostic('invalid-cover-year', '$.cover.year', 'Edition cover year must be a string.'))
    }
  }
  if (!Array.isArray(source.chapters)) {
    issues.push(diagnostic('expected-array', '$.chapters', 'Edition chapters must be an array.'))
  } else {
    const ids = new Set<string>()
    source.chapters.forEach((chapter, idx) => {
      const path = `$.chapters[${idx}]`
      if (!isRecord(chapter)) {
        issues.push(diagnostic('expected-object', path, 'Edition chapter must be an object.'))
        return
      }
      if (typeof chapter.id !== 'string' || chapter.id.length === 0) {
        issues.push(diagnostic('invalid-id', `${path}.id`, 'Chapter id must be a non-empty string.'))
      } else if (ids.has(chapter.id)) {
        issues.push(diagnostic('duplicate-id', `${path}.id`, 'Chapter IDs must be unique.'))
      } else {
        ids.add(chapter.id)
      }
      if (typeof chapter.noteId !== 'string' || chapter.noteId.length === 0) {
        issues.push(diagnostic('invalid-note-id', `${path}.noteId`, 'Chapter noteId must be a non-empty string.'))
      }
      if (typeof chapter.startOnOddPage !== 'boolean') {
        issues.push(diagnostic('invalid-flag', `${path}.startOnOddPage`, 'Chapter startOnOddPage must be a boolean.'))
      }
      if (typeof chapter.excluded !== 'boolean') {
        issues.push(diagnostic('invalid-flag', `${path}.excluded`, 'Chapter excluded must be a boolean.'))
      }
    })
  }

  if (issues.length > 0) {
    return { status: 'invalid', rawValue: value, diagnostics: issues }
  }

  return { status: 'valid', snapshot: source as EditionSnapshotV1, diagnostics: [] }
}

export function cloneEditionWithChapters(
  snapshot: EditionSnapshotV1,
  chapters: EditionChapterRef[],
): EditionSnapshotV1 {
  return { ...snapshot, chapters }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isEditionProfile(value: unknown): value is EditionProfile {
  return value === 'book' || value === 'report' || value === 'article'
}

function diagnostic(code: string, path: string, message: string): EditionDiagnostic {
  return { code, path, message }
}

function failure(
  status: 'invalid' | 'unsupported-version',
  rawValue: unknown,
  code: string,
  path: string,
  message: string,
): EditionDecodeResult {
  return { status, rawValue, diagnostics: [diagnostic(code, path, message)] }
}
