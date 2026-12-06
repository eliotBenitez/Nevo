import { invoke, Channel } from '@tauri-apps/api/core'
import { appLogger } from '../utils/logger'

export type SpellDictionaryId = 'en_US' | 'ru_RU' | 'de_DE' | 'es_ES' | 'fr_FR'
export type SpellDictionarySource = 'downloaded' | 'bundled' | 'system' | 'missing'

export interface SpellDictionaryInfo {
  id: SpellDictionaryId
  locale: string
  bytes: number
  source: SpellDictionarySource
  installed: boolean
  enabled: boolean
  bundled: boolean
}

export interface SpellDictionaryProgress {
  received: number
  total: number
}

export interface SpellcheckBlockInput {
  id: string
  text: string
}

export interface SpellErrorSpan {
  from: number
  to: number
  word: string
}

export interface SpellcheckBlockResult {
  id: string
  errors: SpellErrorSpan[]
}

export function isOfflineSpellcheckSupported(): boolean {
  if (typeof document === 'undefined') return false
  const platform = document.documentElement.dataset.platform
  return platform === 'windows' || platform === 'macos' || platform === 'linux'
}

async function invokeSpellcheck<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(command, args)
  } catch (error) {
    await appLogger.error({ source: 'frontend.invoke', event: command, message: 'Tauri command failed', error })
    throw error
  }
}

export function checkSpellBlocks(
  blocks: SpellcheckBlockInput[],
  localeHint?: string,
): Promise<SpellcheckBlockResult[]> {
  return invokeSpellcheck<SpellcheckBlockResult[]>('spellcheck_check_blocks', {
    blocks,
    localeHint: localeHint ?? null,
  })
}

export function suggestSpellWord(
  word: string,
  limit = 6,
  localeHint?: string,
): Promise<string[]> {
  return invokeSpellcheck<string[]>('spellcheck_suggest', {
    word,
    limit,
    localeHint: localeHint ?? null,
  })
}

export function listSpellDictionaries(localeHint?: string): Promise<SpellDictionaryInfo[]> {
  return invokeSpellcheck<SpellDictionaryInfo[]>('spellcheck_dictionaries_list', {
    localeHint: localeHint ?? null,
  })
}

export function setSpellDictionaryEnabled(
  id: SpellDictionaryId,
  enabled: boolean,
  localeHint?: string,
): Promise<SpellDictionaryInfo[]> {
  return invokeSpellcheck<SpellDictionaryInfo[]>('spellcheck_dictionary_set_enabled', {
    id,
    enabled,
    localeHint: localeHint ?? null,
  })
}

export function downloadSpellDictionary(
  id: SpellDictionaryId,
  onProgress: (p: SpellDictionaryProgress) => void,
): Promise<void> {
  const channel = new Channel<SpellDictionaryProgress>()
  channel.onmessage = onProgress
  return invokeSpellcheck<void>('spellcheck_dictionary_download', { id, onProgress: channel })
}

export function cancelSpellDictionaryDownload(): Promise<void> {
  return invokeSpellcheck<void>('spellcheck_dictionary_cancel_download')
}

export function deleteSpellDictionary(id: SpellDictionaryId): Promise<void> {
  return invokeSpellcheck<void>('spellcheck_dictionary_delete', { id })
}

export function listPersonalDictionaryWords(): Promise<string[]> {
  return invokeSpellcheck<string[]>('spellcheck_personal_dict_list')
}

export function addPersonalDictionaryWord(word: string): Promise<string[]> {
  return invokeSpellcheck<string[]>('spellcheck_personal_dict_add', { word })
}

export function removePersonalDictionaryWord(word: string): Promise<string[]> {
  return invokeSpellcheck<string[]>('spellcheck_personal_dict_remove', { word })
}
