import { describe, expect, it } from 'vitest'
import { freeOpenRouterModels } from './openrouter'

describe('freeOpenRouterModels', () => {
  it('keeps only :free variants, sorted', () => {
    expect(freeOpenRouterModels([
      'openai/gpt-4o',
      'meta-llama/llama-3.3-70b-instruct:free',
      'deepseek/deepseek-r1:free',
      'deepseek/deepseek-r1',
    ])).toEqual(['deepseek/deepseek-r1:free', 'meta-llama/llama-3.3-70b-instruct:free'])
  })
})
