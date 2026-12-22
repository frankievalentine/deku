export default defineNuxtConfig({
  compatibilityDate: "2026-12-22",
  devtools: { enabled: false },
  css: ["~~/assets/main.css"],
  app: {
    head: {
      title: "Nuxt starter",
      htmlAttrs: { lang: "en" }
    }
  }
});
