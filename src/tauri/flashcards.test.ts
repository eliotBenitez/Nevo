import { beforeEach, describe, expect, it, vi } from 'vitest'

const { invokeMock, errorMock } = vi.hoisted(() => ({
  invokeMock: vi.fn(),
  errorMock: vi.fn(),
}))

vi.mock('@tauri-apps/api/core', () => ({
  invoke: invokeMock,
}))

vi.mock('../utils/logger', () => ({
  appLogger: {
    error: errorMock,
  },
}))

import { flashcardsCommands } from './flashcards'

describe('flashcardsCommands', () => {
  beforeEach(() => {
    invokeMock.mockReset()
    errorMock.mockReset()
  })

  it('invokes Rust flashcards commands with camelCase payloads', async () => {
    invokeMock.mockResolvedValue({ totalCount: 0, dueCount: 0, newCount: 0, reviewedToday: 0, decks: [], tags: [] })

    await flashcardsCommands.getSummary('/ws')
    expect(invokeMock).toHaveBeenCalledWith('flashcards_get_summary', { workspacePath: '/ws' })

    await flashcardsCommands.getDueQueue('/ws', { noteId: 'n1', includeUpcoming: true }, 25)
    expect(invokeMock).toHaveBeenCalledWith('flashcards_get_due_queue', {
      workspacePath: '/ws',
      filter: { noteId: 'n1', includeUpcoming: true },
      limit: 25,
    })

    await flashcardsCommands.reviewCard('/ws', 'c1', 3)
    expect(invokeMock).toHaveBeenCalledWith('flashcards_review_card', {
      workspacePath: '/ws',
      cardId: 'c1',
      rating: 3,
    })

    await flashcardsCommands.syncWorkspace('/ws')
    expect(invokeMock).toHaveBeenCalledWith('flashcards_sync_workspace', { workspacePath: '/ws' })

    await flashcardsCommands.getNoteStats('/ws', 'n1')
    expect(invokeMock).toHaveBeenCalledWith('flashcards_get_note_stats', {
      workspacePath: '/ws',
      noteId: 'n1',
    })

    await flashcardsCommands.setSuspended('/ws', 'c1', true)
    expect(invokeMock).toHaveBeenCalledWith('flashcards_set_suspended', {
      workspacePath: '/ws',
      cardId: 'c1',
      suspended: true,
    })
  })
})
