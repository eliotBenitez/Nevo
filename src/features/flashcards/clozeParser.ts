export interface ParsedClozeInput {
  front: string
  back: string
  hint: string
}

const CLOZE_SPAN_RE = /\{\{(?:c\d+::)?([^{}]+?)(?:::\s*([^{}]*?))?\}\}/g

/**
 * Parses inline cloze syntax (`{{answer}}`, `{{answer::hint}}`, or `{{c1::answer::hint}}`)
 * into a Flashcard's front/back/hint triple. Returns `null` when no valid cloze span is present.
 */
export function parseClozeInput(raw: string): ParsedClozeInput | null {
  const trimmed = raw.trim()
  if (!trimmed) return null

  const answers: string[] = []
  let firstHint = ''
  CLOZE_SPAN_RE.lastIndex = 0
  const front = trimmed.replace(CLOZE_SPAN_RE, (_full, rawAnswer: string, rawHint?: string) => {
    const answer = rawAnswer.trim()
    const hint = rawHint?.trim() ?? ''
    if (!answer) return _full
    answers.push(answer)
    if (!firstHint && hint) {
      firstHint = hint
    }
    return hint ? `[${hint}]` : '[...]'
  })

  if (answers.length === 0) return null
  return {
    front: front.trim(),
    back: answers.join(' / '),
    hint: firstHint,
  }
}
