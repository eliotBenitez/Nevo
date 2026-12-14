import type { AIApiKind } from '../../types/workspace'
import { freeOpenRouterModels, OPENROUTER_BASE_URL } from './openrouter'

export type AiProviderPresetId =
  | 'ollama'
  | 'openai'
  | 'anthropic'
  | 'gemini'
  | 'deepseek'
  | 'qwen'
  | 'openrouter'
  | 'openai-compatible'

export interface AiProviderPreset {
  id: AiProviderPresetId
  apiKind: AIApiKind
  defaultBaseUrl: string
  defaultModel: string
  fallbackModels: readonly string[]
  isCloud: boolean
  labelKey: string
  keyUrl?: string
  hosts?: readonly string[]
}

export const AI_PROVIDER_PRESETS: readonly AiProviderPreset[] = [
  {
    id: 'ollama',
    apiKind: 'ollama',
    defaultBaseUrl: 'http://localhost:11434',
    defaultModel: 'llama3',
    fallbackModels: ['llama3', 'mistral', 'qwen3:8b'],
    isCloud: false,
    labelKey: 'settings.ai.apiKind.ollama',
  },
  {
    id: 'openai',
    apiKind: 'openai',
    defaultBaseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    fallbackModels: ['gpt-4o-mini', 'gpt-4o', 'gpt-4.1', 'o4-mini'],
    isCloud: true,
    labelKey: 'settings.ai.apiKind.openaiOfficial',
    keyUrl: 'platform.openai.com/api-keys',
    hosts: ['api.openai.com'],
  },
  {
    id: 'anthropic',
    apiKind: 'anthropic',
    defaultBaseUrl: 'https://api.anthropic.com/v1',
    defaultModel: 'claude-sonnet-4-5',
    fallbackModels: ['claude-sonnet-4-5', 'claude-haiku-4-5', 'claude-opus-4-1'],
    isCloud: true,
    labelKey: 'settings.ai.apiKind.anthropic',
    keyUrl: 'console.anthropic.com/settings/keys',
    hosts: ['api.anthropic.com'],
  },
  {
    id: 'gemini',
    apiKind: 'gemini',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    defaultModel: 'gemini-2.5-flash',
    fallbackModels: ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-2.0-flash'],
    isCloud: true,
    labelKey: 'settings.ai.apiKind.gemini',
    keyUrl: 'aistudio.google.com/apikey',
    hosts: ['generativelanguage.googleapis.com'],
  },
  {
    id: 'deepseek',
    apiKind: 'openai',
    defaultBaseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
    fallbackModels: ['deepseek-chat', 'deepseek-reasoner'],
    isCloud: true,
    labelKey: 'settings.ai.apiKind.deepseek',
    keyUrl: 'platform.deepseek.com/api_keys',
    hosts: ['api.deepseek.com'],
  },
  {
    id: 'qwen',
    apiKind: 'openai',
    defaultBaseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
    defaultModel: 'qwen-plus',
    fallbackModels: ['qwen-plus', 'qwen-max', 'qwen-turbo', 'qwen3-235b-a22b'],
    isCloud: true,
    labelKey: 'settings.ai.apiKind.qwen',
    keyUrl: 'bailian.console.aliyun.com',
    hosts: ['dashscope-intl.aliyuncs.com', 'dashscope.aliyuncs.com'],
  },
  {
    id: 'openrouter',
    apiKind: 'openai',
    defaultBaseUrl: OPENROUTER_BASE_URL,
    defaultModel: '',
    fallbackModels: [],
    isCloud: true,
    labelKey: 'settings.ai.apiKind.openrouter',
    keyUrl: 'openrouter.ai/keys',
    hosts: ['openrouter.ai'],
  },
  {
    id: 'openai-compatible',
    apiKind: 'openai',
    defaultBaseUrl: 'http://localhost:1234/v1',
    defaultModel: 'llama3',
    fallbackModels: ['llama3', 'mistral'],
    isCloud: false,
    labelKey: 'settings.ai.apiKind.openaiCompatible',
  },
]

const PRESET_MAP = new Map<AiProviderPresetId, AiProviderPreset>(
  AI_PROVIDER_PRESETS.map(preset => [preset.id, preset]),
)

const OPENAI_NON_CHAT_PREFIXES = [
  'tts-',
  'whisper-',
  'dall-e',
  'text-embedding-',
  'omni-moderation',
  'babbage-',
  'davinci-',
  'gpt-image-',
  'sora-',
]

function extractHostname(baseUrl: string): string {
  try {
    return new URL(baseUrl).hostname.toLowerCase()
  } catch {
    return ''
  }
}

export function getProviderPreset(id: AiProviderPresetId): AiProviderPreset {
  return PRESET_MAP.get(id) ?? AI_PROVIDER_PRESETS[0]
}

export function detectProviderPreset(apiKind: AIApiKind, baseUrl: string): AiProviderPresetId {
  if (apiKind === 'ollama') return 'ollama'
  if (apiKind === 'anthropic') return 'anthropic'
  if (apiKind === 'gemini') return 'gemini'
  const host = extractHostname(baseUrl)
  if (host) {
    for (const preset of AI_PROVIDER_PRESETS) {
      if (preset.apiKind === 'openai' && preset.hosts?.includes(host)) {
        return preset.id
      }
    }
  }
  return 'openai-compatible'
}

export function isPresetDefaultUrl(url: string): boolean {
  const normalized = url.trim().replace(/\/+$/, '')
  return AI_PROVIDER_PRESETS.some(preset => preset.defaultBaseUrl === normalized)
}

export function isKnownPresetModel(model: string): boolean {
  const trimmed = model.trim()
  if (!trimmed) return true
  if (trimmed === 'cloud-gpt') return true
  return AI_PROVIDER_PRESETS.some(
    preset => preset.defaultModel === trimmed || preset.fallbackModels.includes(trimmed),
  )
}

export function filterProviderModels(presetId: AiProviderPresetId, ids: string[]): string[] {
  if (presetId === 'openrouter') {
    return freeOpenRouterModels(ids)
  }
  if (presetId === 'openai') {
    return ids
      .filter(id => {
        const lower = id.toLowerCase()
        return !OPENAI_NON_CHAT_PREFIXES.some(prefix => lower.startsWith(prefix))
      })
      .sort((a, b) => a.localeCompare(b))
  }
  return [...ids]
}
