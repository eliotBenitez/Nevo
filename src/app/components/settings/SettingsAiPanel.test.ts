import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { createPinia, setActivePinia } from 'pinia'
import SettingsAiPanel from './SettingsAiPanel.vue'
import SettingsAiApiKeyRow from './SettingsAiApiKeyRow.vue'
import NvSelect from '../../../ui/primitives/NvSelect.vue'
import en from '../../../locales/en.json'
import { useWorkspaceStore } from '../../../stores/workspace'
import type { WorkspaceSettings } from '../../../types/workspace'
import { useAiModels } from '../../../composables/useAiModels'

const listModels = vi.fn()

vi.mock('../../../tauri/ai', () => ({
  aiCommands: { listModels: (...a: unknown[]) => listModels(...a) },
}))
vi.mock('../../../tauri/aiApiKey', () => ({
  hasAiApiKey: vi.fn().mockResolvedValue(false),
  saveAiApiKey: vi.fn(),
  deleteAiApiKey: vi.fn(),
}))

const i18n = createI18n({ legacy: false, locale: 'en', messages: { en } })

function setup(ai: Partial<WorkspaceSettings['ai']> = {}) {
  const store = useWorkspaceStore()
  store.settings = { ...store.settings, ai: { ...store.settings.ai, enabled: true, ...ai } }
  store.updateSettings = vi.fn(async (mutator: (d: WorkspaceSettings) => void) => {
    const draft = structuredClone(store.settings)
    mutator(draft)
    store.settings = draft
  })
  const wrapper = mount(SettingsAiPanel, { global: { plugins: [i18n] } })
  return { store, wrapper }
}

const selects = (w: ReturnType<typeof setup>['wrapper']) => w.findAllComponents(NvSelect)

describe('SettingsAiPanel presets', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    useAiModels().reset()
    listModels.mockReset().mockResolvedValue([
      'openai/gpt-4o',
      'meta-llama/llama-3.3-70b-instruct:free',
      'deepseek/deepseek-r1:free',
    ])
  })

  it('points the OpenAI-compatible kind at OpenRouter and offers only free models', async () => {
    const { store, wrapper } = setup({ apiKind: 'ollama', baseUrl: 'http://localhost:11434', defaultModel: 'llama3' })
    await flushPromises()
    expect(listModels).not.toHaveBeenCalled()

    selects(wrapper)[0].vm.$emit('update:modelValue', 'openrouter')
    await flushPromises()

    expect(store.settings.ai.apiKind).toBe('openai')
    expect(store.settings.ai.baseUrl).toBe('https://openrouter.ai/api/v1')
    expect(listModels).toHaveBeenCalledWith('https://openrouter.ai/api/v1', 'openai', expect.any(Boolean))
    const modelOptions = selects(wrapper)[1].props('options') as readonly { value: string }[]
    expect(modelOptions.map(o => o.value)).toEqual(['deepseek/deepseek-r1:free', 'meta-llama/llama-3.3-70b-instruct:free'])
    expect(store.settings.ai.defaultModel).toBe('deepseek/deepseek-r1:free')
    expect(selects(wrapper)[0].props('modelValue')).toBe('openrouter')
  })

  it('loads free models on open and warns while privacy mode blocks cloud models', async () => {
    const { store, wrapper } = setup({
      apiKind: 'openai',
      baseUrl: 'https://openrouter.ai/api/v1',
      defaultModel: 'meta-llama/llama-3.3-70b-instruct:free',
      privacyMode: true,
    })
    await flushPromises()
    expect(listModels).toHaveBeenCalledTimes(1)
    expect(store.settings.ai.defaultModel).toBe('meta-llama/llama-3.3-70b-instruct:free')
    expect(wrapper.find('.openrouter-privacy').exists()).toBe(true)
  })

  it('restores the local default when leaving the preset', async () => {
    const { store, wrapper } = setup({ apiKind: 'openai', baseUrl: 'https://openrouter.ai/api/v1' })
    await flushPromises()
    selects(wrapper)[0].vm.$emit('update:modelValue', 'ollama')
    await flushPromises()
    expect(store.settings.ai.apiKind).toBe('ollama')
    expect(store.settings.ai.baseUrl).toBe('http://localhost:11434')
  })

  it.each([
    ['openai', 'openai', 'https://api.openai.com/v1', 'gpt-4o-mini'],
    ['anthropic', 'anthropic', 'https://api.anthropic.com/v1', 'claude-sonnet-4-5'],
    ['gemini', 'gemini', 'https://generativelanguage.googleapis.com/v1beta', 'gemini-2.5-flash'],
    ['deepseek', 'openai', 'https://api.deepseek.com/v1', 'deepseek-chat'],
    ['qwen', 'openai', 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1', 'qwen-plus'],
  ] as const)('switches to %s preset with expected endpoint, model, and enabled API key row', async (preset, expectedKind, expectedUrl, expectedModel) => {
    const { store, wrapper } = setup({ apiKind: 'ollama', baseUrl: 'http://localhost:11434', defaultModel: 'llama3', privacyMode: true })
    await flushPromises()

    selects(wrapper)[0].vm.$emit('update:modelValue', preset)
    await flushPromises()

    expect(store.settings.ai.apiKind).toBe(expectedKind)
    expect(store.settings.ai.baseUrl).toBe(expectedUrl)
    expect(store.settings.ai.defaultModel).toBe(expectedModel)
    expect(selects(wrapper)[0].props('modelValue')).toBe(preset)
    expect(wrapper.findComponent(SettingsAiApiKeyRow).props('disabled')).toBe(false)
    expect(wrapper.find('.cloud-notice').exists()).toBe(true)
    expect(wrapper.find('.cloud-privacy').exists()).toBe(true)
  })

  it('resets cached models and connection status when endpoint URL is edited', async () => {
    const { store, wrapper } = setup({ apiKind: 'ollama', baseUrl: 'http://localhost:11434' })
    await flushPromises()

    const testBtn = wrapper.findAll('button').find(b => b.text() === en.settings.ai.testConnection.button)!
    await testBtn.trigger('click')
    await flushPromises()
    expect(wrapper.find('.connection-ok').exists()).toBe(true)

    const input = wrapper.find('.ai-endpoint-input')
    await input.setValue('http://localhost:11435')
    await input.trigger('change')
    await flushPromises()

    expect(store.settings.ai.baseUrl).toBe('http://localhost:11435')
    expect(wrapper.find('.connection-ok').exists()).toBe(false)
  })
})
