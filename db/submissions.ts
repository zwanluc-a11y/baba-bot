import { eq } from 'drizzle-orm'
import type { AppConfig } from '../core/config/schema.ts'
import type { PhotoStorage } from '../core/ports/storage.ts'
import type { AnyDb } from './pipeline-repo.ts'
import * as s from './schema.ts'

export interface NewSubmission {
  channel: 'cli' | 'upload' | 'telegram'
  channelUserId: string
  displayName?: string
  cards: { photos: { side: 'front' | 'back' | 'angle' | 'closeup'; data: Buffer; width?: number; height?: number; sharpness?: number }[]; sellerNote?: string }[]
}

/** Stores contact, submission, cards and photos. Retention dates come from the config (AVG). */
export async function createSubmission(db: AnyDb, storage: PhotoStorage, input: NewSubmission, cfg: AppConfig, now = new Date()) {
  const deleteAfter = new Date(now.getTime() + cfg.retention.noDealDays * 86_400_000)
  const [existing] = await db.select().from(s.contacts).where(eq(s.contacts.channelUserId, input.channelUserId))
  const contact =
    existing ??
    (await db.insert(s.contacts).values({ channel: input.channel, channelUserId: input.channelUserId, displayName: input.displayName ?? null, deleteAfter }).returning())[0]!
  const isCollection = input.cards.length > cfg.submission.maxCardsForAutoOffer
  const [sub] = await db
    .insert(s.submissions)
    .values({ contactId: contact.id, channel: input.channel, cardCount: input.cards.length, isCollection, deleteAfter })
    .returning()
  const cardIds: string[] = []
  for (const [i, c] of input.cards.entries()) {
    const [card] = await db.insert(s.cards).values({ submissionId: sub!.id, position: i, sellerNote: c.sellerNote ?? null }).returning()
    for (const p of c.photos) {
      const key = `${sub!.id}/${card!.id}/${p.side}-${Math.random().toString(36).slice(2, 8)}.jpg`
      await storage.put(key, p.data)
      await db.insert(s.photos).values({ cardId: card!.id, side: p.side, storageKey: key, width: p.width ?? null, height: p.height ?? null, sharpness: p.sharpness ?? null })
    }
    cardIds.push(card!.id)
  }
  return { submissionId: sub!.id, cardIds, isCollection }
}
