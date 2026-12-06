import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, rename, rm, stat } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'

// Pinned Hunspell UTF-8 dictionaries from wooorm/dictionaries (used by bundled
// offline spellchecking on desktop). Keep hashes and byte sizes in sync with
// `src-tauri/src/commands/spellcheck/catalog.rs`.
const COMMIT = '8cfea406b505e4d7df52d5a19bce525df98c54ab'

const BUNDLED_FILES = [
  {
    name: 'en_US.aff',
    url: `https://raw.githubusercontent.com/wooorm/dictionaries/${COMMIT}/dictionaries/en/index.aff`,
    bytes: 3086,
    sha256: '8ae1f19d4840d957728ad90555d5a8dff6cc5c046279c95ff0c00fc0a0136c7b',
  },
  {
    name: 'en_US.dic',
    url: `https://raw.githubusercontent.com/wooorm/dictionaries/${COMMIT}/dictionaries/en/index.dic`,
    bytes: 551762,
    sha256: 'f0b1a234bd178bdd01875b2a392a9647f888b8fe879f79c52aae62c2759b3647',
  },
  {
    name: 'ru_RU.aff',
    url: `https://raw.githubusercontent.com/wooorm/dictionaries/${COMMIT}/dictionaries/ru/index.aff`,
    bytes: 71236,
    sha256: '38ce7d4af78e211e9bafe4bf7e3d6a2c420591136cb738ec6648f8fdf6524cd7',
  },
  {
    name: 'ru_RU.dic',
    url: `https://raw.githubusercontent.com/wooorm/dictionaries/${COMMIT}/dictionaries/ru/index.dic`,
    bytes: 3473191,
    sha256: 'f6047416a0204adbecf3a451b874ec8a97ee37e2cbc714466ef04d8dbcc0d6fc',
  },
]

const targetDir = resolve(dirname(fileURLToPath(import.meta.url)), '../src-tauri/resources/dictionaries')

export async function verifyFile(path, size, expectedHash) {
  try {
    if ((await stat(path)).size !== size) return false
    const hash = createHash('sha256')
    for await (const chunk of createReadStream(path)) hash.update(chunk)
    return hash.digest('hex') === expectedHash
  } catch (error) {
    if (error?.code === 'ENOENT') return false
    throw error
  }
}

async function ensureFile(entry) {
  const destination = resolve(targetDir, entry.name)
  if (await verifyFile(destination, entry.bytes, entry.sha256)) return
  await mkdir(targetDir, { recursive: true })
  const temporary = `${destination}.${process.pid}.tmp`
  try {
    const response = await fetch(entry.url)
    if (!response.ok || !response.body) {
      throw new Error(`Dictionary ${entry.name} download failed (HTTP ${response.status})`)
    }
    await pipeline(Readable.fromWeb(response.body), createWriteStream(temporary, { flags: 'wx' }))
    if (!await verifyFile(temporary, entry.bytes, entry.sha256)) {
      throw new Error(`Dictionary ${entry.name} size or SHA-256 does not match the pinned release`)
    }
    await rm(destination, { force: true })
    await rename(temporary, destination)
  } finally {
    await rm(temporary, { force: true })
  }
}

export async function prepareDictionaries() {
  for (const entry of BUNDLED_FILES) {
    await ensureFile(entry)
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await prepareDictionaries().catch(error => {
    console.error(`Could not prepare bundled offline spellcheck dictionaries: ${error.message}`)
    process.exitCode = 1
  })
}
