import { sql } from 'drizzle-orm'
import {
  boolean,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'

/**
 * Conventions
 * - Money: integer cents (`*_cents`) in EUR, or minor units + currency for source prices.
 * - Status/kind columns are text (not pg enums) so new categories/statuses need no migration;
 *   allowed values are enforced in TypeScript (core/).
 * - Timestamps are timestamptz.
 */
const id = () => uuid('id').primaryKey().default(sql`gen_random_uuid()`)
const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow()

// ---------- Users & audit ----------

export const users = pgTable('users', {
  id: id(),
  email: text('email').notNull().unique(),
  name: text('name').notNull(),
  role: text('role').notNull().$type<'reviewer' | 'admin'>(),
  passwordHash: text('password_hash').notNull(),
  active: boolean('active').notNull().default(true),
  createdAt: createdAt(),
})

export const auditLog = pgTable(
  'audit_log',
  {
    id: id(),
    actorUserId: uuid('actor_user_id').references(() => users.id), // null = system
    entity: text('entity').notNull(), // 'card' | 'submission' | 'config' | ...
    entityId: text('entity_id').notNull(),
    action: text('action').notNull(), // 'approve' | 'adjust_offer' | 'reject' | 'request_photo' | 'auto_reject' | ...
    before: jsonb('before'),
    after: jsonb('after'),
    note: text('note'),
    createdAt: createdAt(),
  },
  (t) => [index('audit_entity_idx').on(t.entity, t.entityId)],
)

export const configVersions = pgTable('config_versions', {
  id: id(),
  data: jsonb('data').notNull(), // validated with core/config/schema.ts
  createdBy: uuid('created_by').references(() => users.id),
  note: text('note'),
  createdAt: createdAt(),
})

// ---------- Contacts & submissions ----------

export const contacts = pgTable(
  'contacts',
  {
    id: id(),
    channel: text('channel').notNull(), // 'cli' | 'upload' | 'telegram'
    channelUserId: text('channel_user_id').notNull(),
    displayName: text('display_name'),
    language: text('language').notNull().default('nl'),
    privacyShownAt: timestamp('privacy_shown_at', { withTimezone: true }),
    deleteAfter: timestamp('delete_after', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('contacts_channel_user_idx').on(t.channel, t.channelUserId)],
)

export const submissions = pgTable(
  'submissions',
  {
    id: id(),
    contactId: uuid('contact_id').references(() => contacts.id, { onDelete: 'set null' }),
    channel: text('channel').notNull(),
    status: text('status').notNull().default('received'),
    statusReason: text('status_reason'),
    cardCount: integer('card_count').notNull().default(0),
    isCollection: boolean('is_collection').notNull().default(false),
    deleteAfter: timestamp('delete_after', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('submissions_status_idx').on(t.status)],
)

export const cards = pgTable(
  'cards',
  {
    id: id(),
    submissionId: uuid('submission_id')
      .notNull()
      .references(() => submissions.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    category: text('category'),
    status: text('status').notNull().default('received'),
    statusReason: text('status_reason'),
    /** Number of attempts for the current step (external retries). */
    attempts: integer('attempts').notNull().default(0),
    canonicalName: text('canonical_name'),
    /** Text the seller sent with this card (untrusted claim). */
    sellerNote: text('seller_note'),
    flags: jsonb('flags').$type<string[]>().notNull().default([]),
    currentValuationId: uuid('current_valuation_id'),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('cards_submission_idx').on(t.submissionId), index('cards_status_idx').on(t.status)],
)

export const photos = pgTable(
  'photos',
  {
    id: id(),
    cardId: uuid('card_id')
      .notNull()
      .references(() => cards.id, { onDelete: 'cascade' }),
    side: text('side').notNull().$type<'front' | 'back' | 'angle' | 'closeup'>(),
    storageKey: text('storage_key').notNull(),
    width: integer('width'),
    height: integer('height'),
    sharpness: real('sharpness'),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index('photos_card_idx').on(t.cardId)],
)

export const extractions = pgTable(
  'extractions',
  {
    id: id(),
    cardId: uuid('card_id')
      .notNull()
      .references(() => cards.id, { onDelete: 'cascade' }),
    provider: text('provider').notNull(),
    model: text('model').notNull(),
    promptVersion: text('prompt_version').notNull(),
    servedByFallback: boolean('served_by_fallback').notNull().default(false),
    fields: jsonb('fields').notNull(), // normalized Extraction
    raw: jsonb('raw').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('extractions_card_idx').on(t.cardId)],
)

// ---------- Checklist (phase 2) ----------

export const checklistSets = pgTable(
  'checklist_sets',
  {
    id: id(),
    category: text('category').notNull(),
    manufacturer: text('manufacturer').notNull(),
    season: text('season').notNull(),
    name: text('name').notNull(),
    releaseDate: date('release_date'),
    source: text('source').notNull(),
    importedAt: createdAt(),
  },
  (t) => [uniqueIndex('checklist_sets_key').on(t.category, t.manufacturer, t.season, t.name)],
)

export const checklistCards = pgTable(
  'checklist_cards',
  {
    id: id(),
    setId: uuid('set_id')
      .notNull()
      .references(() => checklistSets.id, { onDelete: 'cascade' }),
    number: text('number').notNull(),
    player: text('player').notNull(),
    team: text('team'),
    subset: text('subset'), // insert name, null = base
  },
  (t) => [uniqueIndex('checklist_cards_key').on(t.setId, t.number, t.subset)],
)

export const checklistVariants = pgTable(
  'checklist_variants',
  {
    id: id(),
    setId: uuid('set_id')
      .notNull()
      .references(() => checklistSets.id, { onDelete: 'cascade' }),
    /** null = applies to every card of the subset (typical for parallels). */
    cardNumber: text('card_number'),
    subset: text('subset'),
    kind: text('kind').notNull().$type<'base' | 'insert' | 'parallel'>(),
    name: text('name').notNull(),
    printRun: integer('print_run'),
    finishHint: text('finish_hint'), // e.g. "gold border, refractor"
  },
  (t) => [index('checklist_variants_set_idx').on(t.setId)],
)

export const cardMatches = pgTable('card_matches', {
  id: id(),
  cardId: uuid('card_id')
    .notNull()
    .references(() => cards.id, { onDelete: 'cascade' }),
  checklistCardId: uuid('checklist_card_id').references(() => checklistCards.id),
  variantId: uuid('variant_id').references(() => checklistVariants.id),
  candidates: jsonb('candidates').notNull(), // [{variantId, name, score, reasons}]
  method: text('method').notNull(),
  confidence: real('confidence').notNull(),
  createdAt: createdAt(),
})

// ---------- Pricing & valuation (phase 3) ----------

export const comps = pgTable(
  'comps',
  {
    id: id(),
    cardId: uuid('card_id')
      .notNull()
      .references(() => cards.id, { onDelete: 'cascade' }),
    source: text('source').notNull(),
    relation: text('relation').notNull().$type<'exact' | 'adjacent_parallel' | 'same_player'>(),
    title: text('title').notNull(),
    soldAt: date('sold_at'),
    gradeCompany: text('grade_company'),
    grade: text('grade'),
    priceMinor: integer('price_minor').notNull(),
    currency: text('currency').notNull(),
    priceEurCents: integer('price_eur_cents').notNull(),
    fxRate: doublePrecision('fx_rate').notNull(),
    url: text('url'),
    fetchedAt: createdAt(),
  },
  (t) => [index('comps_card_idx').on(t.cardId)],
)

export const valuations = pgTable('valuations', {
  id: id(),
  cardId: uuid('card_id')
    .notNull()
    .references(() => cards.id, { onDelete: 'cascade' }),
  marketValueCents: integer('market_value_cents'), // null = no data
  method: text('method').notNull().$type<'median_exact' | 'thin_exact' | 'indicative' | 'no_data'>(),
  compCount: integer('comp_count').notNull(),
  zone: text('zone').notNull(),
  offerPct: real('offer_pct'),
  offerCents: integer('offer_cents'),
  gradingCandidate: boolean('grading_candidate').notNull().default(false),
  flags: jsonb('flags').$type<string[]>().notNull().default([]),
  /** Full valuation (reasons, indicative range, used comps) for the dashboard. */
  details: jsonb('details'),
  configVersionId: uuid('config_version_id').references(() => configVersions.id),
  createdAt: createdAt(),
})

export const fxRates = pgTable(
  'fx_rates',
  {
    date: date('date').notNull(),
    base: text('base').notNull(),
    quote: text('quote').notNull(),
    rate: doublePrecision('rate').notNull(),
    source: text('source').notNull(),
  },
  (t) => [primaryKey({ columns: [t.date, t.base, t.quote] })],
)

export const externalCache = pgTable(
  'external_cache',
  {
    provider: text('provider').notNull(),
    key: text('key').notNull(),
    value: jsonb('value').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.provider, t.key] })],
)

// ---------- Messaging & costs ----------

export const messages = pgTable(
  'messages',
  {
    id: id(),
    submissionId: uuid('submission_id').references(() => submissions.id, { onDelete: 'cascade' }),
    direction: text('direction').notNull().$type<'in' | 'out'>(),
    templateKey: text('template_key'),
    language: text('language').notNull().default('nl'),
    body: text('body').notNull(),
    status: text('status').notNull(), // 'draft' | 'queued' | 'sent' | 'failed' | 'received'
    channelMessageId: text('channel_message_id'),
    approvedBy: uuid('approved_by').references(() => users.id),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index('messages_submission_idx').on(t.submissionId)],
)

export const apiCosts = pgTable(
  'api_costs',
  {
    id: id(),
    submissionId: uuid('submission_id').references(() => submissions.id, { onDelete: 'set null' }),
    cardId: uuid('card_id').references(() => cards.id, { onDelete: 'set null' }),
    provider: text('provider').notNull(),
    operation: text('operation').notNull(),
    model: text('model'),
    inputTokens: integer('input_tokens'),
    outputTokens: integer('output_tokens'),
    costUsd: doublePrecision('cost_usd'),
    costEurCents: doublePrecision('cost_eur_cents').notNull(),
    durationMs: integer('duration_ms'),
    createdAt: createdAt(),
  },
  (t) => [index('api_costs_submission_idx').on(t.submissionId)],
)
