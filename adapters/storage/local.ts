import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { PhotoStorage } from '../../core/ports/storage.ts'

/** Photos on local disk (dev). An S3-compatible adapter follows for hosting. */
export class LocalPhotoStorage implements PhotoStorage {
  constructor(private dir: string) {}
  private file(key: string) {
    if (key.includes('..')) throw new Error('invalid storage key')
    return path.join(this.dir, key)
  }
  async put(key: string, data: Buffer) {
    await mkdir(path.dirname(this.file(key)), { recursive: true })
    await writeFile(this.file(key), data)
  }
  async get(key: string) {
    return readFile(this.file(key))
  }
  async delete(key: string) {
    await rm(this.file(key), { force: true })
  }
}
