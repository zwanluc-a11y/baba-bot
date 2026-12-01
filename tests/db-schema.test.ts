import { PGlite } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/pglite'
import { migrate } from 'drizzle-orm/pglite/migrator'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import * as schema from '../db/schema.ts'

describe('database schema', () => {
  it('applies migrations and stores a submission with a card', async () => {
    const client = new PGlite()
    const db = drizzle(client, { schema })
    await migrate(db, { migrationsFolder: './db/migrations' })

    const [sub] = await db.insert(schema.submissions).values({ channel: 'cli', cardCount: 1 }).returning()
    const [card] = await db.insert(schema.cards).values({ submissionId: sub!.id, position: 0, flags: ['too_new'] }).returning()
    await db.insert(schema.apiCosts).values({ submissionId: sub!.id, cardId: card!.id, provider: 'anthropic', operation: 'extract', costEurCents: 4.6 })

    const rows = await db.select().from(schema.cards).where(eq(schema.cards.submissionId, sub!.id))
    expect(rows).toHaveLength(1)
    expect(rows[0]!.status).toBe('received')
    expect(rows[0]!.flags).toEqual(['too_new'])
    await client.close()
  })
})
