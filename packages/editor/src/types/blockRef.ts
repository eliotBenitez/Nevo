import type { BlockNode } from './content'

export interface BlockRefTarget {
  noteId: string
  blockId: string
}

export type BlockRefResolution =
  | { status: 'ok'; node: BlockNode; sourceTitle: string }
  | { status: 'note-missing' }
  | { status: 'block-missing'; sourceTitle: string }
