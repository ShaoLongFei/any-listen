import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

import { writeJsonAtomicSync } from './atomicJson'

export default class Store {
  private readonly filePath: string
  private readonly dirPath: string
  private readonly batch: boolean
  private immediate: NodeJS.Immediate | null = null
  private data: string | Record<string, unknown> | Buffer | Uint8Array | null = null

  private handleWriteFile() {
    const payload = this.data
    this.data = null
    if (payload === null) return

    if (typeof payload === 'object' && !Buffer.isBuffer(payload) && !(payload instanceof Uint8Array)) {
      writeJsonAtomicSync(this.filePath, payload, { space: '\t' })
      return
    }

    fs.mkdirSync(this.dirPath, { recursive: true })
    const tempPath = `${this.filePath}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`
    let fd: number | null = null
    try {
      fd = fs.openSync(tempPath, 'w', 0o600)
      fs.writeFileSync(fd, payload)
      fs.fsyncSync(fd)
      fs.closeSync(fd)
      fd = null
      fs.renameSync(tempPath, this.filePath)
    } catch (err) {
      if (fd !== null) {
        try {
          fs.closeSync(fd)
        } catch {}
      }
      try {
        fs.unlinkSync(tempPath)
      } catch {}
      throw err
    }
  }

  constructor(filePath: string, batch = false) {
    this.filePath = filePath
    this.batch = batch
    this.dirPath = path.dirname(this.filePath)
  }

  readFile() {
    if (fs.existsSync(this.filePath)) {
      return fs.readFileSync(this.filePath)
    }
    return null
  }
  writeFile(data: string | Record<string, unknown> | Buffer | Uint8Array) {
    this.data = data
    if (this.batch) {
      this.immediate ??= setImmediate(() => {
        this.immediate = null
        try {
          this.handleWriteFile()
        } catch (err) {
          console.error('write file error:', err)
        }
      })
    } else this.handleWriteFile()
  }
}
