// https://nuxt.com/docs/api/configuration/nuxt-config
const clerkConfigured = Boolean(
  process.env.NUXT_PUBLIC_CLERK_PUBLISHABLE_KEY && process.env.NUXT_CLERK_SECRET_KEY
)

export default defineNuxtConfig({
  compatibilityDate: '2025-07-15',
  devtools: { enabled: true },
  // Keep the local UI usable before Clerk credentials exist; private API handlers
  // remain closed and return a configuration error until both keys are present.
  modules: clerkConfigured ? ['@clerk/nuxt'] : [],
  runtimeConfig: {
    public: {
      authConfigured: clerkConfigured
    }
  },
  css: ['~/assets/css/main.css'],
  app: {
    head: {
      htmlAttrs: { lang: 'zh-Hant' },
      title: 'Photo AI System'
    }
  }
})
