export const NOTE_HUE_TOKENS = [
  'var(--hue-sage)',
  'var(--hue-mist)',
  'var(--hue-amber)',
  'var(--hue-rose)',
  'var(--hue-plum)',
] as const

export function isDefaultFolderIcon(icon: string | undefined): boolean {
  return !icon || icon === '📁' || icon === '📂'
}

export function isDefaultNoteIcon(icon: string | undefined): boolean {
  return !icon || icon === '📄' || icon === '📝'
}

export function getNoteHueColor(noteId: string): string {
  let hash = 0
  for (let i = 0; i < noteId.length; i += 1) {
    hash = ((hash << 5) - hash + noteId.charCodeAt(i)) | 0
  }
  return NOTE_HUE_TOKENS[Math.abs(hash) % NOTE_HUE_TOKENS.length]
}
