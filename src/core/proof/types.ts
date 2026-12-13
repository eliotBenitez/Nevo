export const PROOF_MARKS_VERSION = 1 as const

export type ProofMarkType = 'comment' | 'strike' | 'insert'

export interface ProofMark {
  [key: string]: unknown
  id: string
  type: ProofMarkType
  blockId: string
  quote: string
  prefix?: string
  suffix?: string
  note: string
  resolved: boolean
  createdAt: string
  updatedAt: string
}

export interface ProofMarksDocument {
  [key: string]: unknown
  version: number
  noteId: string
  baseSnapshotId?: string
  marks: ProofMark[]
}

export interface ProofWordDiffPart {
  kind: 'same' | 'del' | 'add'
  text: string
}
