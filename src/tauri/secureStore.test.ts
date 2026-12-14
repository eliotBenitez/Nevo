import { describe, expect, it, vi } from 'vitest'
import {
  getPluginSecretWithLegacyFallback,
  legacyPluginSecretKey,
  pluginSecretKey,
  SECRET_PRIVATE_KEY,
  SECRET_REFRESH_TOKEN,
  secureStore,
} from './secureStore'

describe('pluginSecretKey', () => {
  it('namespaces plugin secrets under a dedicated plugin: prefix', () => {
    expect(pluginSecretKey('com.example.plugin', 'token')).toBe('plugin:com.example.plugin:token')
  })

  it('cannot resolve to host-owned or cross-plugin secrets', () => {
    expect(() => pluginSecretKey('nevo:ai', 'apiKey')).toThrow()
    expect(() => pluginSecretKey('com.example.plugin', 'bad:key')).toThrow()
    expect(pluginSecretKey('e2e', 'privateKey')).not.toBe(SECRET_PRIVATE_KEY)
    expect(pluginSecretKey('auth', 'refreshToken')).not.toBe(SECRET_REFRESH_TOKEN)
    expect(pluginSecretKey('foo', 'bar.token')).not.toBe(pluginSecretKey('foo.bar', 'token'))
  })

  it('falls back to legacy dot-separated key and migrates it on hit', async () => {
    const getSpy = vi.spyOn(secureStore, 'get')
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce('legacy-secret')
    const setSpy = vi.spyOn(secureStore, 'set').mockResolvedValue(undefined)
    const delSpy = vi.spyOn(secureStore, 'delete').mockResolvedValue(undefined)

    const value = await getPluginSecretWithLegacyFallback('com.example.plugin', 'token')

    expect(value).toBe('legacy-secret')
    expect(setSpy).toHaveBeenCalledWith('plugin:com.example.plugin:token', 'legacy-secret')
    expect(delSpy).toHaveBeenCalledWith(legacyPluginSecretKey('com.example.plugin', 'token'))
    getSpy.mockRestore()
    setSpy.mockRestore()
    delSpy.mockRestore()
  })
})
