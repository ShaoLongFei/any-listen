import fs from 'node:fs'

import { writeFileAtomicSync, writeJsonAtomicSync } from './atomicJson'

export default class SafeFS {
  private readonly filePath: string
  private readonly batch: boolean
  private pendingFlush = false
  private data: string | Record<string, unknown> | Buffer | Uint8Array | null = null

  private handleWriteFile() {
    const payload = this.data
    this.data = null
    if (payload === null) return

    if (typeof payload === 'object' && !Buffer.isBuffer(payload) && !(payload instanceof Uint8Array)) {
      writeJsonAtomicSync(this.filePath, payload, { space: '\t' })
      return
    }

    writeFileAtomicSync(this.filePath, payload)
  }

  constructor(filePath: string, batch = false) {
    this.filePath = filePath
    this.batch = batch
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
      if (this.pendingFlush) return
      this.pendingFlush = true
      setImmediate(() => {
        this.pendingFlush = false
        try {
          this.handleWriteFile()
        } catch (err) {
          console.error('write file error:', err)
        }
      })
    } else this.handleWriteFile()
  }
}
