import type { VisionProvider } from '../../core/ports/vision.ts'
import { AnthropicVisionProvider, type AnthropicVisionOptions } from './anthropic.ts'
import { ReplayVisionProvider } from './replay.ts'

export interface VisionEnv {
  provider: 'replay' | 'anthropic'
  model: string
  effort: AnthropicVisionOptions['effort']
  fallbacks: boolean
}

export function visionEnvFromProcess(overrides: Partial<VisionEnv> = {}): VisionEnv {
  const effort = (process.env.VISION_EFFORT ?? 'high') as VisionEnv['effort']
  return {
    provider: (process.env.VISION_PROVIDER as VisionEnv['provider']) ?? 'replay',
    model: process.env.VISION_MODEL ?? 'claude-opus-5-5',
    effort,
    fallbacks: (process.env.VISION_FALLBACKS ?? 'true') !== 'false',
    ...overrides,
  }
}

export function createVisionProvider(env: VisionEnv, cardsDir: string): VisionProvider {
  if (env.provider === 'anthropic') {
    return new AnthropicVisionProvider({ model: env.model, effort: env.effort, fallbacks: env.fallbacks })
  }
  return new ReplayVisionProvider(cardsDir, env.model)
}
