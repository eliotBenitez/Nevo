import { invoke, Channel } from '@tauri-apps/api/core'
import type { AIApiKind } from '../types/workspace'

export interface AiCompleteRequest {
  baseUrl: string
  model: string
  prompt: string
  system?: string
  maxTokens: number
  privacyMode: boolean
  providerKind: AIApiKind
}

export type AiStreamEvent =
  | { type: 'token'; text: string }
  | { type: 'done' }
  | { type: 'error'; message: string }

export const aiCommands = {
  // Rust adds the endpoint-bound API key and applies the workspace privacy setting.
  listModels: (baseUrl: string, providerKind: AIApiKind, privacyMode: boolean): Promise<string[]> =>
    invoke('ai_list_models', { baseUrl, providerKind, privacyMode }),

  complete: (req: AiCompleteRequest): Promise<string> =>
    invoke('ai_complete', { req }),

  searchNoteContext: (workspacePath: string, query: string, limit?: number, excludeNoteId?: string): Promise<NoteContextHit[]> =>
    invoke('search_note_context', { workspacePath, query, limit, excludeNoteId }),

  completeStream: (req: AiCompleteRequest, onEvent: (e: AiStreamEvent) => void): Promise<void> => {
    const ch = new Channel<AiStreamEvent>()
    ch.onmessage = onEvent
    return invoke('ai_complete_stream', { req, onEvent: ch })
  },
}

export interface NoteContextHit {
  noteId: string
  noteTitle: string
  folderId: string | null
  blockIndex: number
  text: string
  score: number
}
