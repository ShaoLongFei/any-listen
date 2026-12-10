import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'

export const loaderId = 'lx-api-source-loader'
export const forkVersion = '0.1.7-bundled.1'
const mainHash = 'b75843f878b50c5cb530f487ae838f86d550009ede3444f0a51cf345e3a60b14'
const preloadHash = 'ac5de56d168ff4af478c1bc1e6eca297230ab5ecc25e3c3133dbd93007904f9f'
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')
const verified = new WeakSet<AnyListen.Extension.Extension>()
export const isBundledLoader = (extension: AnyListen.Extension.Extension) => verified.has(extension)

export function verifyLoaderCode(extension: AnyListen.Extension.Extension, bytes: Buffer, isolate: boolean) {
  if (isBundledLoader(extension) && hash(bytes) !== (isolate ? preloadHash : mainHash)) throw new Error(`Bundled Loader code integrity failure: ${hash(bytes)} !== ${(isolate ? preloadHash : mainHash)}`)
}

// Called only on the directory unpacked from the pinned, signature-verified official base.
export async function deriveLoader(dir: string, assets: string) {
  const main = await fs.readFile(path.join(assets, loaderId, 'bundled-main.js'))
  if (hash(main) !== mainHash) throw new Error(`Bundled Loader main integrity failure: ${hash(main)} !== ${mainHash} (${path.basename(assets)})`)
  const manifestPath = path.join(dir, 'manifest.json')
  const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'))
  manifest.version = forkVersion
  manifest.main = 'main.js'
  manifest.name += ' (bundled development)'
  manifest.publicKey = '' // The official signature does not cover this fork.
  delete manifest.contributes.settings.find((s: {field:string}) => s.field === 'enabledScripts').max
  await fs.writeFile(path.join(dir, 'main.js'), main)
  await fs.writeFile(manifestPath, JSON.stringify(manifest))
}

// A profile-level receipt selects the bundled origin, not a user-supplied manifest flag.
export async function recognizeBundledLoader(extension: AnyListen.Extension.Extension, extensionDir: string) {
  if (extension.directory !== path.join(extensionDir, `${loaderId}_${forkVersion}`)) return
  const receipt = await fs.readFile(path.join(extensionDir, '.bundled-loader-origin'), 'utf8').catch((err: NodeJS.ErrnoException) => {
    if (err.code !== 'ENOENT') throw err
    return ''
  })
  if (receipt !== forkVersion) return
  for (const [file, digest] of [
    ['manifest.json', '0a403f856ae3ba9c4033e1cce1528f6a5f531d2ccb45ff5f0d2a19d101882924'],
    ['main.js', mainHash],
    ['resources/isolate-preload.js', preloadHash],
  ]) {
    if (hash(await fs.readFile(path.join(extension.directory, file))) !== digest) throw new Error(`Bundled Loader integrity failure: ${file}`)
  }
  extension.official = false
  verified.add(extension)
}
