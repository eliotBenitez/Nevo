import { invoke } from '@tauri-apps/api/core'

// Thin wrapper over the Rust secure store: the OS credential store (macOS
// Keychain, Windows Credential Manager, Secret Service on *nix), falling back
// to an app-config-dir file where no credential store is available.
// Keys are namespaced strings; values are opaque strings (base64 / tokens).

export const SECRET_PRIVATE_KEY = 'e2e.privateKey'
export const SECRET_REFRESH_TOKEN = 'auth.refreshToken'

export const secureStore = {
  set: (key: string, value: string) =>
    invoke<void>('secure_store_set', { key, value }),

  get: (key: string) =>
    invoke<string | null>('secure_store_get', { key }),

  delete: (key: string) =>
    invoke<void>('secure_store_delete', { key }),
}

/** Namespaced secure-store key for a plugin settings field marked `secret: true`. */
export function pluginSecretKey(pluginId: string, fieldKey: string): string {
  if (!pluginId || pluginId.includes(':')) {
    throw new Error(`Invalid plugin id for secrets: ${pluginId}`)
  }
  if (!fieldKey || fieldKey.includes(':')) {
    throw new Error(`Invalid secret field key for plugin ${pluginId}: ${fieldKey}`)
  }
  return `plugin:${pluginId}:${fieldKey}`
}

/** Legacy key format used before `plugin:` namespacing. */
export function legacyPluginSecretKey(pluginId: string, fieldKey: string): string {
  return `${pluginId}.${fieldKey}`
}

/** Reads a plugin secret, migrating any legacy `${pluginId}.${fieldKey}` entry on hit. */
export async function getPluginSecretWithLegacyFallback(pluginId: string, fieldKey: string): Promise<string | null> {
  const key = pluginSecretKey(pluginId, fieldKey)
  const current = await secureStore.get(key)
  if (current !== null) return current
  const legacyKey = legacyPluginSecretKey(pluginId, fieldKey)
  const legacy = await secureStore.get(legacyKey)
  if (legacy === null) return null
  await secureStore.set(key, legacy).catch(() => {})
  await secureStore.delete(legacyKey).catch(() => {})
  return legacy
}
