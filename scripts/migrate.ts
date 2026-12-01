import 'dotenv/config'
import { migrate } from 'drizzle-orm/postgres-js/migrator'
import { createDb } from '../db/client.ts'

const { db, close } = createDb()
await migrate(db, { migrationsFolder: './db/migrations' })
console.log('Migrations applied')
await close()
