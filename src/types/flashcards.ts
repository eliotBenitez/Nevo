export type FlashcardKind = 'qa' | 'qa_reversed' | 'cloze'

export interface FlashcardDeckSummary {
  folderId: string | null
  folderPath: string
  totalCount: number
  dueCount: number
  newCount: number
}

export interface FlashcardTagSummary {
  tag: string
  totalCount: number
  dueCount: number
}

export interface FlashcardsSummary {
  totalCount: number
  dueCount: number
  newCount: number
  reviewedToday: number
  decks: FlashcardDeckSummary[]
  tags: FlashcardTagSummary[]
}

export interface FlashcardFilter {
  folderId?: string | null
  tag?: string | null
  noteId?: string | null
  includeUpcoming?: boolean
}

export interface FlashcardIntervalPreviews {
  againSecs: number
  hardSecs: number
  goodSecs: number
  easySecs: number
}

export interface FlashcardReviewItem {
  id: string
  noteId: string
  noteTitle: string
  noteIcon: string
  folderPath: string
  cardKind: FlashcardKind
  front: string
  back: string
  hint: string
  state: number
  reps: number
  lapses: number
  due: string
  previews: FlashcardIntervalPreviews
}

export interface FlashcardReviewResult {
  cardId: string
  nextDue: string
  scheduledDays: number
  state: number
  lapses: number
  previews: FlashcardIntervalPreviews
}

export interface NoteFlashcardsStats {
  noteId: string
  totalCount: number
  dueCount: number
  newCount: number
}

export type FsrsRating = 1 | 2 | 3 | 4
