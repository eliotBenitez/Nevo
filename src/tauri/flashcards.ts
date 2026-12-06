import { invoke } from '@tauri-apps/api/core'
import { appLogger } from '../utils/logger'
import type {
  CreateFlashcardInput,
  FlashcardDeckSummary,
  FlashcardFilter,
  FlashcardItem,
  FlashcardListFilter,
  FlashcardReviewItem,
  FlashcardReviewResult,
  FlashcardsSummary,
  FsrsRating,
  UpdateFlashcardInput,
} from '../types/flashcards'

async function invokeFlashcards<T>(command: string, args: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(command, args)
  } catch (error) {
    await appLogger.error({
      source: 'frontend.invoke',
      event: command,
      message: 'Tauri flashcards command failed',
      workspacePath: typeof args.workspacePath === 'string' ? args.workspacePath : undefined,
      error,
    })
    throw error
  }
}

export const flashcardsCommands = {
  getSummary: (workspacePath: string) =>
    invokeFlashcards<FlashcardsSummary>('flashcards_get_summary', { workspacePath }),

  listCards: (workspacePath: string, filter: FlashcardListFilter = {}) =>
    invokeFlashcards<FlashcardItem[]>('flashcards_list_cards', { workspacePath, filter }),

  createDeck: (workspacePath: string, name: string, description = '') =>
    invokeFlashcards<FlashcardDeckSummary>('flashcards_create_deck', {
      workspacePath,
      name,
      description,
    }),

  updateDeck: (workspacePath: string, deckId: string, name: string, description = '') =>
    invokeFlashcards<FlashcardDeckSummary>('flashcards_update_deck', {
      workspacePath,
      deckId,
      name,
      description,
    }),

  deleteDeck: (workspacePath: string, deckId: string) =>
    invokeFlashcards<void>('flashcards_delete_deck', { workspacePath, deckId }),

  createCard: (workspacePath: string, input: CreateFlashcardInput) =>
    invokeFlashcards<FlashcardItem[]>('flashcards_create_card', { workspacePath, input }),

  updateCard: (workspacePath: string, input: UpdateFlashcardInput) =>
    invokeFlashcards<FlashcardItem>('flashcards_update_card', { workspacePath, input }),

  deleteCard: (workspacePath: string, cardId: string) =>
    invokeFlashcards<void>('flashcards_delete_card', { workspacePath, cardId }),

  getDueQueue: (workspacePath: string, filter: FlashcardFilter = {}, limit?: number) =>
    invokeFlashcards<FlashcardReviewItem[]>('flashcards_get_due_queue', {
      workspacePath,
      filter,
      limit,
    }),

  reviewCard: (workspacePath: string, cardId: string, rating: FsrsRating) =>
    invokeFlashcards<FlashcardReviewResult>('flashcards_review_card', {
      workspacePath,
      cardId,
      rating,
    }),

  setSuspended: (workspacePath: string, cardId: string, suspended: boolean) =>
    invokeFlashcards<void>('flashcards_set_suspended', {
      workspacePath,
      cardId,
      suspended,
    }),
}
