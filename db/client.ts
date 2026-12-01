import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import * as schema from './schema.ts'

export function createDb(url = process.env.DATABASE_URL) {
  if (!url) throw new Error('DATABASE_URL is not set')
  const client = postgres(url, { max: 10 })
  return { db: drizzle(client, { schema }), close: () => client.end() }
}

export type Db = ReturnType<typeof createDb>['db']
