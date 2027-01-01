import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

let atomicSeq = 0
const writeQueues = new Map<string, Promise<void>>()

export interface WriteFileAtomicOptions {
  mode?: number
}

export interface WriteJsonAtomicOptions extends WriteFileAtomicOptions {
  space?: string | number
}

/**
 * Crash-safe async JSON writer: ensures parent directory exists, writes to a unique temp file
 * with fsync, and atomically renames into place. Concurrent writes to the same path are serialized.
 */
export const writeJsonAtomic = async (
  filePath: string,
  data: unknown,
  options: WriteJsonAtomicOptions = {}
): Promise<void> => {
  const payload = JSON.stringify(data, null, options.space)
  const mode = options.mode ?? 0o600
  const resolved = path.resolve(filePath)
  const prev = writeQueues.get(resolved) ?? Promise.resolve()
  const task = prev
    .catch(() => {})
    .then(async () => {
      await fs.promises.mkdir(path.dirname(resolved), { recursive: true })
      const tmpPath = `${resolved}.${process.pid}.${++atomicSeq}.${randomUUID().slice(0, 8)}.tmp`
      let handle: fs.promises.FileHandle | null = null
      try {
        handle = await fs.promises.open(tmpPath, 'w', mode)
        await handle.writeFile(payload, 'utf8')
        await handle.sync()
        await handle.close()
        handle = null
        await fs.promises.rename(tmpPath, resolved)
      } catch (err) {
        if (handle) {
          await handle.close().catch(() => {})
        }
        await fs.promises.unlink(tmpPath).catch(() => {})
        throw err
      }
    })
  writeQueues.set(resolved, task)
  try {
    await task
  } finally {
    if (writeQueues.get(resolved) === task) {
      writeQueues.delete(resolved)
    }
  }
}

/**
 * Crash-safe synchronous file writer: ensures parent directory exists, writes to a unique temp file
 * with fsyncSync, and atomically renames into place.
 */
export const writeFileAtomicSync = (
  filePath: string,
  data: string | Buffer | Uint8Array,
  options: WriteFileAtomicOptions = {}
): void => {
  const mode = options.mode ?? 0o600
  const resolved = path.resolve(filePath)
  fs.mkdirSync(path.dirname(resolved), { recursive: true })
  const tmpPath = `${resolved}.${process.pid}.${++atomicSeq}.${randomUUID().slice(0, 8)}.tmp`
  let fd: number | null = null
  try {
    fd = fs.openSync(tmpPath, 'w', mode)
    if (typeof data === 'string') {
      fs.writeFileSync(fd, data, 'utf8')
    } else {
      fs.writeFileSync(fd, data)
    }
    fs.fsyncSync(fd)
    fs.closeSync(fd)
    fd = null
    fs.renameSync(tmpPath, resolved)
  } catch (err) {
    if (fd !== null) {
      try {
        fs.closeSync(fd)
      } catch {}
    }
    try {
      fs.unlinkSync(tmpPath)
    } catch {}
    throw err
  }
}

/**
 * Crash-safe synchronous JSON writer: serializes JSON and delegates atomic write + fsync + rename
 * to writeFileAtomicSync.
 */
export const writeJsonAtomicSync = (
  filePath: string,
  data: unknown,
  options: WriteJsonAtomicOptions = {}
): void => {
  const payload = JSON.stringify(data, null, options.space)
  writeFileAtomicSync(filePath, payload, { mode: options.mode })
}
