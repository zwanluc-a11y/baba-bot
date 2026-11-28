import sharp from 'sharp'
import type { CardImage } from '../../core/ports/vision.ts'
import type { ImageMetrics } from '../../core/intake/validate.ts'

/** Long edge sent to the vision model. Larger images are downscaled by the API anyway. */
const VISION_MAX_EDGE = 1568

/** Auto-rotate (EXIF), downscale and re-encode as JPEG for the vision API. */
export async function prepareForVision(input: Buffer, side: CardImage['side']): Promise<CardImage> {
  const data = await sharp(input)
    .rotate()
    .resize({ width: VISION_MAX_EDGE, height: VISION_MAX_EDGE, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 90 })
    .toBuffer()
  return { side, mediaType: 'image/jpeg', data }
}

/**
 * Cheap, local quality metrics (no API cost).
 * sharpness = variance of the Laplacian on a grayscale copy scaled to 1000px wide.
 * Blurry photos have few strong edges → low variance.
 */
export async function measureImage(input: Buffer): Promise<ImageMetrics> {
  const img = sharp(input).rotate()
  const meta = await img.metadata()
  const width = meta.autoOrient?.width ?? meta.width ?? 0
  const height = meta.autoOrient?.height ?? meta.height ?? 0
  const { data, info } = await img
    .clone()
    .greyscale()
    .resize({ width: 1000, withoutEnlargement: false })
    .raw()
    .toBuffer({ resolveWithObject: true })
  return { width, height, sharpness: laplacianVariance(data, info.width, info.height) }
}

export function laplacianVariance(px: Uint8Array, w: number, h: number): number {
  let sum = 0
  let sumSq = 0
  let n = 0
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x
      const v = px[i - w]! + px[i + w]! + px[i - 1]! + px[i + 1]! - 4 * px[i]!
      sum += v
      sumSq += v * v
      n++
    }
  }
  if (n === 0) return 0
  const mean = sum / n
  return sumSq / n - mean * mean
}
