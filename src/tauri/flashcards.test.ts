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

    await flashcardsCommands.listCards('/ws', { deckId: 'd1', search: 'dna', includeSuspended: false })
    expect(invokeMock).toHaveBeenCalledWith('flashcards_list_cards', {
      workspacePath: '/ws',
      filter: { deckId: 'd1', search: 'dna', includeSuspended: false },
    })

    await flashcardsCommands.createDeck('/ws', 'Biology', 'Cell bio')
    expect(invokeMock).toHaveBeenCalledWith('flashcards_create_deck', {
      workspacePath: '/ws',
      name: 'Biology',
      description: 'Cell bio',
    })

    await flashcardsCommands.updateDeck('/ws', 'd1', 'Genetics', 'DNA')
    expect(invokeMock).toHaveBeenCalledWith('flashcards_update_deck', {
      workspacePath: '/ws',
      deckId: 'd1',
      name: 'Genetics',
      description: 'DNA',
    })

    await flashcardsCommands.deleteDeck('/ws', 'd1')
    expect(invokeMock).toHaveBeenCalledWith('flashcards_delete_deck', {
      workspacePath: '/ws',
      deckId: 'd1',
    })

    await flashcardsCommands.createCard('/ws', {
      deckId: 'd1',
      cardKind: 'qa',
      front: 'Q',
      back: 'A',
      reversed: true,
    })
    expect(invokeMock).toHaveBeenCalledWith('flashcards_create_card', {
      workspacePath: '/ws',
      input: { deckId: 'd1', cardKind: 'qa', front: 'Q', back: 'A', reversed: true },
    })

    await flashcardsCommands.updateCard('/ws', {
      cardId: 'c1',
      front: 'Q2',
      back: 'A2',
    })
    expect(invokeMock).toHaveBeenCalledWith('flashcards_update_card', {
      workspacePath: '/ws',
      input: { cardId: 'c1', front: 'Q2', back: 'A2' },
    })

    await flashcardsCommands.deleteCard('/ws', 'c1')
    expect(invokeMock).toHaveBeenCalledWith('flashcards_delete_card', {
      workspacePath: '/ws',
      cardId: 'c1',
    })

    await flashcardsCommands.getDueQueue('/ws', { deckId: 'd1', includeUpcoming: true }, 25)
    expect(invokeMock).toHaveBeenCalledWith('flashcards_get_due_queue', {
      workspacePath: '/ws',
      filter: { deckId: 'd1', includeUpcoming: true },
      limit: 25,
    })

    await flashcardsCommands.reviewCard('/ws', 'c1', 3)
    expect(invokeMock).toHaveBeenCalledWith('flashcards_review_card', {
      workspacePath: '/ws',
      cardId: 'c1',
      rating: 3,
    })

    await flashcardsCommands.setSuspended('/ws', 'c1', true)
    expect(invokeMock).toHaveBeenCalledWith('flashcards_set_suspended', {
      workspacePath: '/ws',
      cardId: 'c1',
      suspended: true,
    })
  })
})
