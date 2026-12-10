import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

// Official release archives, not unpacked or locally modified JavaScript.
const pins = [
  { id: 'online-metadata', version: '0.4.12', file: 'online-metadata_v0.4.12.alix', sha256: 'e6e9f6424d709b70b1a5749e4aa207bf758981015c5b1f76b97f3ba632a61619', upstream: 'https://github.com/any-listen/any-listen-extension-online-metadata/releases/tag/v0.4.12' },
  { id: 'lx-api-source-loader', version: '0.1.7', file: 'lx-api-source-loader/loader.alix', sha256: 'c4bd2f58a63e8774ed329e1bec75cae45bbc3ac37dede40d73cece66dd862377', upstream: 'https://github.com/any-listen/any-listen-extension-lx-api-source-loader/releases/tag/v0.1.7' },
] as const

export async function verifiedSources(root: string, sources: ReadonlyArray<{id: string; sha256: string}>) {
  return Promise.all(sources.map(async ({id, sha256}) => {
    if (!/^[a-z0-9-]+$/.test(id)) throw new Error('Invalid bundled source ID')
    const bytes = await readFile(join(root, `${id}.js`))
    if (createHash('sha256').update(bytes).digest('hex') !== sha256) throw new Error(`Source integrity failure: ${id}`)
    return { id, text: bytes.toString('utf8') }
  }))
}

export async function seedBundled(root: string, existing: Set<string>, install: (pin: typeof pins[number], bytes: Buffer) => Promise<void>) {
  for (const pin of pins) {
    if (existing.has(pin.id)) continue
    const bytes = await readFile(join(root, pin.file))
    if (createHash('sha256').update(bytes).digest('hex') !== pin.sha256) throw new Error(`Bundled archive integrity failure: ${pin.id}`)
    await install(pin, bytes)
  }
}
