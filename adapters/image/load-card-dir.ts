import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { sideFromFilename } from '../../core/intake/validate.ts'
import type { CardImage } from '../../core/ports/vision.ts'

const IMAGE_EXT = /\.(jpe?g|png|webp|heic)$/i

export interface RawPhoto {
  name: string
  side: ReturnType<typeof sideFromFilename>
  data: Buffer
}

/**
 * Read the photos of one card from a directory. Names decide the side:
 * front.jpg / voor.jpg, back.jpg / achter.jpg, angle*.jpg, closeup*.jpg.
 * Returned in pipeline order: front, back, then extras.
 */
export function loadCardDir(dir: string): RawPhoto[] {
  const order: Record<string, number> = { front: 0, back: 1, angle: 2, closeup: 3, unknown: 4 }
  return readdirSync(dir)
    .filter((f) => IMAGE_EXT.test(f))
    .sort()
    .map((name) => ({ name, side: sideFromFilename(name), data: readFileSync(path.join(dir, name)) }))
    .sort((a, b) => order[a.side]! - order[b.side]!)
}

export function visionSide(side: RawPhoto['side']): CardImage['side'] {
  return side === 'unknown' ? 'closeup' : side
}
