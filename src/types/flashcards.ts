export type FlashcardKind = 'qa' | 'qa_reversed' | 'cloze'

export interface FlashcardDeckSummary {
  id: string
  name: string
  description: string
  totalCount: number
  dueCount: number
  newCount: number
  suspendedCount: number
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
  deckId?: string | null
  tag?: string | null
  includeUpcoming?: boolean
}

export interface FlashcardListFilter {
  deckId?: string | null
  tag?: string | null
  search?: string | null
  includeSuspended?: boolean
}

export interface FlashcardItem {
  id: string
  deckId: string
  deckName: string
  cardKind: FlashcardKind
  front: string
  back: string
  hint: string
  tags: string[]
  suspended: boolean
  state: number
  reps: number
  lapses: number
  due: string
  createdAt: string
  updatedAt: string
}

export interface CreateFlashcardInput {
  deckId: string
  cardKind: FlashcardKind
  front: string
  back: string
  hint?: string
  tags?: string[]
  reversed?: boolean
}

export interface UpdateFlashcardInput {
  cardId: string
  deckId?: string
  cardKind?: FlashcardKind
  front: string
  back: string
  hint?: string
  tags?: string[]
}

export interface FlashcardIntervalPreviews {
  againSecs: number
  hardSecs: number
  goodSecs: number
  easySecs: number
}

export interface FlashcardReviewItem {
  id: string
  deckId: string
  deckName: string
  cardKind: FlashcardKind
  front: string
  back: string
  hint: string
  tags: string[]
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

export type FsrsRating = 1 | 2 | 3 | 4
