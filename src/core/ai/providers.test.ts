import { describe, expect, it } from 'vitest'
import {
  AI_PROVIDER_PRESETS,
  detectProviderPreset,
  filterProviderModels,
  getProviderPreset,
  isKnownPresetModel,
  isPresetDefaultUrl,
} from './providers'

describe('AI provider presets', () => {
  it('detects presets from apiKind and host', () => {
    expect(detectProviderPreset('ollama', 'http://localhost:11434')).toBe('ollama')
    expect(detectProviderPreset('anthropic', 'https://api.anthropic.com/v1')).toBe('anthropic')
    expect(detectProviderPreset('gemini', 'https://generativelanguage.googleapis.com/v1beta')).toBe('gemini')
    expect(detectProviderPreset('openai', 'https://api.openai.com/v1')).toBe('openai')
    expect(detectProviderPreset('openai', 'https://api.deepseek.com/v1')).toBe('deepseek')
    expect(detectProviderPreset('openai', 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1')).toBe('qwen')
    expect(detectProviderPreset('openai', 'https://dashscope.aliyuncs.com/compatible-mode/v1')).toBe('qwen')
    expect(detectProviderPreset('openai', 'https://openrouter.ai/api/v1')).toBe('openrouter')
    expect(detectProviderPreset('openai', 'http://localhost:1234/v1')).toBe('openai-compatible')
    expect(detectProviderPreset('openai', 'not a url')).toBe('openai-compatible')
  })

  it('identifies preset default URLs and known models', () => {
    for (const preset of AI_PROVIDER_PRESETS) {
      expect(isPresetDefaultUrl(preset.defaultBaseUrl)).toBe(true)
      expect(getProviderPreset(preset.id).id).toBe(preset.id)
    }
    expect(isPresetDefaultUrl('https://custom.example.com/v1')).toBe(false)
    expect(isKnownPresetModel('llama3')).toBe(true)
    expect(isKnownPresetModel('claude-sonnet-4-5')).toBe(true)
    expect(isKnownPresetModel('my-custom-finetuned-model')).toBe(false)
  })

  it('filters OpenAI non-chat models and OpenRouter free models', () => {
    expect(filterProviderModels('openai', [
      'gpt-4o',
      'whisper-1',
      'tts-1',
      'dall-e-3',
      'text-embedding-3-small',
      'omni-moderation-latest',
      'gpt-4o-mini',
    ])).toEqual(['gpt-4o', 'gpt-4o-mini'])

    expect(filterProviderModels('openrouter', [
      'openai/gpt-4o',
      'z/model:free',
      'a/model:free',
    ])).toEqual(['a/model:free', 'z/model:free'])

    expect(filterProviderModels('anthropic', ['claude-sonnet-4-5', 'claude-haiku-4-5']))
      .toEqual(['claude-sonnet-4-5', 'claude-haiku-4-5'])
  })
})
