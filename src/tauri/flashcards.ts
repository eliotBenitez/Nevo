import { invoke } from '@tauri-apps/api/core'
import { appLogger } from '../utils/logger'
import type {
  FlashcardFilter,
  FlashcardReviewItem,
  FlashcardReviewResult,
  FlashcardsSummary,
  FsrsRating,
  NoteFlashcardsStats,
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

  syncWorkspace: (workspacePath: string) =>
    invokeFlashcards<FlashcardsSummary>('flashcards_sync_workspace', { workspacePath }),

  getNoteStats: (workspacePath: string, noteId: string) =>
    invokeFlashcards<NoteFlashcardsStats>('flashcards_get_note_stats', {
      workspacePath,
      noteId,
    }),

  setSuspended: (workspacePath: string, cardId: string, suspended: boolean) =>
    invokeFlashcards<void>('flashcards_set_suspended', {
      workspacePath,
      cardId,
      suspended,
    }),
}
