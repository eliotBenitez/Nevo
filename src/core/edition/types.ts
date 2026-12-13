export const EDITION_SNAPSHOT_VERSION = 1 as const

export type EditionProfile = 'book' | 'report' | 'article'

export interface EditionCoverConfig {
  [key: string]: unknown
  enabled: boolean
  subtitle?: string
  year?: string
}

export interface EditionChapterRef {
  [key: string]: unknown
  id: string
  noteId: string
  startOnOddPage: boolean
  excluded: boolean
  lastBuiltUpdatedAt?: string
}

export interface EditionSnapshotV1 {
  [key: string]: unknown
  version: typeof EDITION_SNAPSHOT_VERSION
  profile: EditionProfile
  cover: EditionCoverConfig
  chapters: EditionChapterRef[]
}

export interface EditionDiagnostic {
  code: string
  path: string
  message: string
}

export type EditionDecodeResult =
  | { status: 'valid'; snapshot: EditionSnapshotV1; diagnostics: [] }
  | { status: 'invalid' | 'unsupported-version'; rawValue: unknown; diagnostics: EditionDiagnostic[] }
