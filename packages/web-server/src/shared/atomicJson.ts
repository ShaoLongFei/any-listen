import fs from 'node:fs'

let atomicSeq = 0
const writeQueues = new Map<string, Promise<void>>()

export const writeJsonAtomic = async (filePath: string, data: unknown): Promise<void> => {
  const payload = JSON.stringify(data)
  const prev = writeQueues.get(filePath) ?? Promise.resolve()
  const task = prev
    .catch(() => {})
    .then(async () => {
      const tmpPath = `${filePath}.${process.pid}.${++atomicSeq}.tmp`
      let handle: fs.promises.FileHandle | null = null
      try {
        handle = await fs.promises.open(tmpPath, 'w', 0o600)
        await handle.writeFile(payload, 'utf8')
        await handle.sync()
        await handle.close()
        handle = null
        await fs.promises.rename(tmpPath, filePath)
      } catch (err) {
        if (handle) {
          await handle.close().catch(() => {})
        }
        await fs.promises.unlink(tmpPath).catch(() => {})
        throw err
      }
    })
  writeQueues.set(filePath, task)
  try {
    await task
  } finally {
    if (writeQueues.get(filePath) === task) {
      writeQueues.delete(filePath)
    }
  }
}

export const writeJsonAtomicSync = (filePath: string, data: unknown): void => {
  const payload = JSON.stringify(data)
  const tmpPath = `${filePath}.${process.pid}.${++atomicSeq}.tmp`
  let fd: number | null = null
  try {
    fd = fs.openSync(tmpPath, 'w', 0o600)
    fs.writeFileSync(fd, payload, 'utf8')
    fs.fsyncSync(fd)
    fs.closeSync(fd)
    fd = null
    fs.renameSync(tmpPath, filePath)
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
