import { describe, expect, it, vi } from 'vitest'

const { getDueQueueMock, reviewCardMock, setSuspendedMock } = vi.hoisted(() => ({
  getDueQueueMock: vi.fn(),
  reviewCardMock: vi.fn(),
  setSuspendedMock: vi.fn(),
}))

vi.mock('../../tauri/flashcards', () => ({
  flashcardsCommands: {
    getDueQueue: getDueQueueMock,
    reviewCard: reviewCardMock,
    setSuspended: setSuspendedMock,
  },
}))

import { formatInterval, useFlashcardsSession } from './useFlashcardsSession'

const sampleCard = (id: string) => ({
  id,
  noteId: 'note-1',
  noteTitle: 'Biology',
  noteIcon: '🧬',
  folderPath: 'Science',
  cardKind: 'qa' as const,
  front: `Q ${id}`,
  back: `A ${id}`,
  hint: '',
  state: 0,
  reps: 0,
  lapses: 0,
  due: '2026-11-24T00:00:00Z',
  previews: {
    againSecs: 60,
    hardSecs: 300,
    goodSecs: 600,
    easySecs: 345600,
  },
})

describe('useFlashcardsSession', () => {
  it('loads queue, reveals, re-queues Again, and completes session', async () => {
    const againPreviews = {
      againSecs: 60,
      hardSecs: 600,
      goodSecs: 86400,
      easySecs: 432000,
    }
    getDueQueueMock.mockResolvedValue([sampleCard('c1'), sampleCard('c2')])
    reviewCardMock
      .mockResolvedValueOnce({
        cardId: 'c1',
        nextDue: '2026-11-25T00:00:00Z',
        scheduledDays: 1,
        state: 2,
        lapses: 0,
        previews: againPreviews,
      })
      .mockResolvedValueOnce({
        cardId: 'c2',
        nextDue: '2026-11-24T00:05:00Z',
        scheduledDays: 0,
        state: 3,
        lapses: 1,
        previews: againPreviews,
      })
      .mockResolvedValueOnce({
        cardId: 'c2',
        nextDue: '2026-11-25T00:00:00Z',
        scheduledDays: 1,
        state: 2,
        lapses: 1,
        previews: againPreviews,
      })
    const onSessionChange = vi.fn()

    const session = useFlashcardsSession({
      getWorkspacePath: () => '/ws',
      onSessionChange,
      enableKeyboard: false,
    })

    const started = await session.start({ folderId: 'f1' })
    expect(started).toBe(true)
    expect(session.active.value).toBe(true)
    expect(session.currentCard.value?.id).toBe('c1')
    expect(session.revealed.value).toBe(false)

    session.reveal()
    expect(session.revealed.value).toBe(true)

    await session.rate(3)
    expect(reviewCardMock).toHaveBeenCalledWith('/ws', 'c1', 3)
    expect(onSessionChange).toHaveBeenCalledTimes(1)
    expect(session.currentCard.value?.id).toBe('c2')
    expect(session.revealed.value).toBe(false)

    // Rating Again (1) re-queues c2 at the end of the session with updated state & previews
    await session.rate(1)
    expect(session.completed.value).toBe(false)
    expect(session.currentCard.value?.id).toBe('c2')
    expect(session.currentCard.value?.state).toBe(3)
    expect(session.currentCard.value?.lapses).toBe(1)
    expect(session.currentCard.value?.previews).toEqual(againPreviews)
    expect(session.againCount.value).toBe(1)

    await session.rate(3)
    expect(session.completed.value).toBe(true)
    expect(session.reviewedCount.value).toBe(3)
  })

  it('keeps active false when starting with an empty queue', async () => {
    getDueQueueMock.mockResolvedValue([])
    const session = useFlashcardsSession({
      getWorkspacePath: () => '/ws',
      enableKeyboard: false,
    })

    const started = await session.start({ noteId: 'empty-note' })
    expect(started).toBe(false)
    expect(session.active.value).toBe(false)
    expect(session.completed.value).toBe(false)
  })

  it('exits cleanly when suspending the only remaining unreviewed card', async () => {
    getDueQueueMock.mockResolvedValue([sampleCard('only')])
    setSuspendedMock.mockResolvedValue(undefined)
    const onExit = vi.fn()

    const session = useFlashcardsSession({
      getWorkspacePath: () => '/ws',
      onExit,
      enableKeyboard: false,
    })

    await session.start()
    await session.suspendCurrent()
    expect(setSuspendedMock).toHaveBeenCalledWith('/ws', 'only', true)
    expect(session.active.value).toBe(false)
    expect(onExit).toHaveBeenCalledTimes(1)
  })

  it('formats intervals across minutes, hours, days, months, and years', () => {
    const t = (key: string, params?: Record<string, unknown>) => `${key}:${params?.n}`
    expect(formatInterval(60, t)).toBe('flashcards.intervals.minutes:1')
    expect(formatInterval(7200, t)).toBe('flashcards.intervals.hours:2')
    expect(formatInterval(86400 * 4, t)).toBe('flashcards.intervals.days:4')
    expect(formatInterval(86400 * 60, t)).toBe('flashcards.intervals.months:2')
    expect(formatInterval(86400 * 730, t)).toBe('flashcards.intervals.years:2')
  })
})
