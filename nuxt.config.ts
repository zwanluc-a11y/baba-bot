// https://nuxt.com/docs/api/configuration/nuxt-config
export default defineNuxtConfig({
  compatibilityDate: '2026-11-01',
  devtools: { enabled: true },
  // Keep framework-free code out of Nuxt's auto-import scanning.
  imports: { scan: false },
  runtimeConfig: {
    databaseUrl: '', // NUXT_DATABASE_URL
  },
})
