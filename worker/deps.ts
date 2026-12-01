import path from 'node:path'
import { LocalJsonChecklistProvider } from '../adapters/checklist/local-json.ts'
import { EcbFxProvider } from '../adapters/fx/ecb.ts'
import { MockFxProvider } from '../adapters/fx/mock.ts'
import { prepareForVision } from '../adapters/image/sharp-image.ts'
import { EbaySoldProvider } from '../adapters/prices/ebay.ts'
import { MockPriceProvider } from '../adapters/prices/mock.ts'
import { LocalPhotoStorage } from '../adapters/storage/local.ts'
import { createVisionProvider, visionEnvFromProcess } from '../adapters/vision/index.ts'
import { defaultConfig } from '../core/config/schema.ts'
import type { PipelineDeps } from '../core/pipeline/steps.ts'
import type { JobQueue } from '../core/ports/queue.ts'
import type { PriceProvider } from '../core/ports/prices.ts'
import { DrizzlePipelineRepo, type AnyDb } from '../db/pipeline-repo.ts'

/** Builds pipeline dependencies from env. Every external piece has a mock (default). */
export function depsFromEnv(db: AnyDb, queue: JobQueue): PipelineDeps {
  const prices: PriceProvider[] = (process.env.PRICE_PROVIDERS ?? 'mock')
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => {
      if (p === 'mock') return new MockPriceProvider(path.resolve('fixtures/prices'))
      if (p === 'ebay')
        return new EbaySoldProvider({
          clientId: process.env.EBAY_CLIENT_ID ?? '',
          clientSecret: process.env.EBAY_CLIENT_SECRET ?? '',
          marketplaces: (process.env.EBAY_MARKETPLACES ?? 'EBAY_US').split(',').map((m) => m.trim()),
        })
      throw new Error(`Unknown price provider "${p}" (real providers follow once API keys exist)`)
    })
  return {
    repo: new DrizzlePipelineRepo(db),
    queue,
    storage: new LocalPhotoStorage(path.resolve(process.env.PHOTO_STORAGE_DIR ?? 'storage/photos')),
    vision: createVisionProvider(visionEnvFromProcess(), path.resolve('fixtures/cards')),
    checklist: new LocalJsonChecklistProvider(path.resolve('data/checklists')),
    prices,
    fx: process.env.FX_PROVIDER === 'ecb' ? new EcbFxProvider() : new MockFxProvider(),
    config: defaultConfig, // phase 4: latest row of config_versions
    configVersionId: null,
    prepareImage: prepareForVision,
    today: () => new Date().toISOString().slice(0, 10),
    usdToEur: Number(process.env.COST_USD_TO_EUR ?? 0.92),
  }
}
