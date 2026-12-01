import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { measureImage } from '../adapters/image/sharp-image.ts'
import { defaultConfig } from '../core/config/schema.ts'
import { sideFromFilename, validateCardPhotos, validateVisionPhotoCheck } from '../core/intake/validate.ts'

async function checkerboard(size = 800, cell = 20): Promise<Buffer> {
  const px = Buffer.alloc(size * size)
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) px[y * size + x] = ((x / cell) ^ (y / cell)) & 1 ? 255 : 0
  return sharp(px, { raw: { width: size, height: size, channels: 1 } }).png().toBuffer()
}

const ok = { width: 1200, height: 1600, sharpness: 500 }
const cfg = defaultConfig.intake

describe('intake validation', () => {
  it('passes a good front/back pair', () => {
    expect(validateCardPhotos([{ name: 'front.jpg', side: 'front', metrics: ok }, { name: 'back.jpg', side: 'back', metrics: ok }], cfg)).toEqual([])
  })

  it('requires front and back', () => {
    const issues = validateCardPhotos([{ name: 'front.jpg', side: 'front', metrics: ok }], cfg)
    expect(issues.map((i) => i.code)).toEqual(['missing_back'])
  })

  it('rejects small and blurry photos', () => {
    const issues = validateCardPhotos(
      [
        { name: 'front.jpg', side: 'front', metrics: { width: 400, height: 500, sharpness: 500 } },
        { name: 'back.jpg', side: 'back', metrics: { ...ok, sharpness: 5 } },
      ],
      cfg,
    )
    expect(issues.map((i) => i.code)).toEqual(['too_small', 'too_blurry'])
  })

  it('flags multiple cards and mismatched sides from the vision check', () => {
    const codes = validateVisionPhotoCheck({ cards_visible_front: 2, cards_visible_back: 1, same_card_front_and_back: false }).map((i) => i.code)
    expect(codes).toEqual(['too_many_cards_in_photo', 'front_back_mismatch'])
  })

  it('turns an unreadable vision verdict into an intake issue', () => {
    const issues = validateVisionPhotoCheck({ cards_visible_front: 1, cards_visible_back: 1, same_card_front_and_back: true, readable: false, issues: ['back is blurry'] })
    expect(issues).toEqual([{ code: 'unreadable', detail: 'back is blurry' }])
  })

  it('maps file names to sides (nl + en)', () => {
    expect(sideFromFilename('IMG_voorkant.jpg')).toBe('front')
    expect(sideFromFilename('achter.png')).toBe('back')
    expect(sideFromFilename('back.jpg')).toBe('back')
    expect(sideFromFilename('hoek1.jpg')).toBe('angle')
  })
})

describe('sharpness metric', () => {
  it('scores a blurred image much lower than a sharp one', async () => {
    const sharpImg = await checkerboard()
    const blurred = await sharp(sharpImg).blur(8).png().toBuffer()
    const a = await measureImage(sharpImg)
    const b = await measureImage(blurred)
    expect(a.width).toBe(800)
    expect(a.sharpness).toBeGreaterThan(b.sharpness * 10)
  })
})
