export type PageLayoutProfile = 'academic' | 'brief' | 'gost' | 'tufte'
export type PageLayoutMargins = 'narrow' | 'normal' | 'wide'

export interface NotePageLayout {
  enabled: boolean
  profile: PageLayoutProfile
  margins: PageLayoutMargins
}

export const DEFAULT_NOTE_PAGE_LAYOUT: NotePageLayout = {
  enabled: false,
  profile: 'academic',
  margins: 'normal',
}

export interface PageBreakInfo {
  blockId: string
  page: number
  guardText?: string
}
