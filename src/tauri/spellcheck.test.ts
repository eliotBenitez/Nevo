import { beforeEach, describe, expect, it, vi } from 'vitest'

const { invokeMock, loggerErrorMock } = vi.hoisted(() => ({
  invokeMock: vi.fn(),
  loggerErrorMock: vi.fn(),
}))

vi.mock('@tauri-apps/api/core', () => ({
  invoke: invokeMock,
  Channel: class {
    onmessage: ((value: unknown) => void) | null = null
  },
}))

vi.mock('../utils/logger', () => ({
  appLogger: {
    error: loggerErrorMock,
  },
}))

import {
  addPersonalDictionaryWord,
  checkSpellBlocks,
  isOfflineSpellcheckSupported,
  listSpellDictionaries,
  setSpellDictionaryEnabled,
  suggestSpellWord,
} from './spellcheck'

describe('spellcheck tauri wrapper', () => {
  beforeEach(() => {
    invokeMock.mockReset()
    loggerErrorMock.mockReset()
    delete document.documentElement.dataset.platform
  })

  it('detects desktop platforms only', () => {
    expect(isOfflineSpellcheckSupported()).toBe(false)
    document.documentElement.dataset.platform = 'android'
    expect(isOfflineSpellcheckSupported()).toBe(false)
    document.documentElement.dataset.platform = 'linux'
    expect(isOfflineSpellcheckSupported()).toBe(true)
  })

  it('forwards camelCase IPC payloads to Tauri commands', async () => {
    invokeMock.mockResolvedValue([])
    await checkSpellBlocks([{ id: '1', text: 'hello' }], 'ru')
    expect(invokeMock).toHaveBeenCalledWith('spellcheck_check_blocks', {
      blocks: [{ id: '1', text: 'hello' }],
      localeHint: 'ru',
    })

    await suggestSpellWord('wrld', 5, 'en')
    expect(invokeMock).toHaveBeenCalledWith('spellcheck_suggest', {
      word: 'wrld',
      limit: 5,
      localeHint: 'en',
    })

    await listSpellDictionaries('ru')
    expect(invokeMock).toHaveBeenCalledWith('spellcheck_dictionaries_list', {
      localeHint: 'ru',
    })

    await setSpellDictionaryEnabled('de_DE', true, 'de')
    expect(invokeMock).toHaveBeenCalledWith('spellcheck_dictionary_set_enabled', {
      id: 'de_DE',
      enabled: true,
      localeHint: 'de',
    })

    await addPersonalDictionaryWord('Nevo')
    expect(invokeMock).toHaveBeenCalledWith('spellcheck_personal_dict_add', {
      word: 'Nevo',
    })
  })
})
