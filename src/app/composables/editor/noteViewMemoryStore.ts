/** Where the reader was in a note: the doc position at the top of the viewport and the caret. */
export interface NoteViewState {
  /** Doc position under the top edge of the viewport; null at the very top, -1 when only scrollTop is known. */
  topPos: number | null
  /** Pixel offset of that position from the viewport top, so it lands on the same line. */
  topOffset: number
  scrollTop: number
  anchor: number
  head: number
}

// shortcut: in-memory only, so positions reset on app restart; persist per workspace if users ask.
const MAX_REMEMBERED_NOTES = 100
const memory = new Map<string, NoteViewState>()

// Bumped by forgetAllNoteViews, so a note displayed before a workspace switch cannot write back afterwards.
let epoch = 0

export function noteViewEpoch(): number {
  return epoch
}

/** `displayedInEpoch` is noteViewEpoch() from when the note was shown; a stale capture is dropped. */
export function rememberNoteView(noteId: string, state: NoteViewState, displayedInEpoch = epoch): void {
  if (displayedInEpoch !== epoch) return
  memory.delete(noteId)
  memory.set(noteId, state)
  if (memory.size > MAX_REMEMBERED_NOTES) memory.delete(memory.keys().next().value!)
}

export function recallNoteView(noteId: string): NoteViewState | undefined {
  return memory.get(noteId)
}

export function forgetAllNoteViews(): void {
  epoch += 1
  memory.clear()
}
