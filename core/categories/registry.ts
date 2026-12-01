import { football } from './football/index.ts'
import type { CategoryPlugin } from './types.ts'

export const categories: CategoryPlugin[] = [football]

export function getCategory(id: string | null | undefined): CategoryPlugin | undefined {
  return categories.find((c) => c.id === id)
}
