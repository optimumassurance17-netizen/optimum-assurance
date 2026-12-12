/** Paramètres utilisés uniquement par les lanceurs qui écrivent des dossiers fictifs. */
export function testDatabaseUrl(value) {
  const url = new URL(value ?? "invalid:")
  const options = [...url.searchParams]
  if (!["postgresql:", "postgres:"].includes(url.protocol) ||
      !["127.0.0.1", "localhost"].includes(url.hostname) ||
      !/^\/optimum_(?:ci|test_[a-z0-9_]+)$/.test(url.pathname) ||
      url.hash ||
      options.length > 1 || options.some(([key, val]) => key !== "sslmode" || val !== "disable")) {
    throw new Error("La recette exige une base PostgreSQL locale dédiée (optimum_ci ou optimum_test_*).")
  }
  return url
}

export function testApplicationUrl(value) {
  const url = new URL(value)
  if (url.protocol !== "http:" || !["127.0.0.1", "localhost"].includes(url.hostname) ||
      url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new Error("La suite Playwright avec écritures exige un serveur HTTP local. Recetter une Preview isolée séparément.")
  }
  return url
}

export function browserTestEnv(env, applicationUrl) {
  const app = testApplicationUrl(applicationUrl)
  const database = testDatabaseUrl(env.DATABASE_URL)
  return {
    DATABASE_URL: database.href,
    NEXTAUTH_URL: app.origin,
    NEXT_PUBLIC_APP_URL: app.origin,
    PORT: app.port || "80",
    AUTH_TRUST_HOST: "true",
    // Chaînes vides explicites : Next.js ne recharge pas ces secrets depuis .env.local.
    MOLLIE_API_KEY: "",
    RESEND_API_KEY: "",
    SUPABASE_SERVICE_ROLE_KEY: "",
    SUPABASE_SECRET_KEY: "",
    NEXT_PUBLIC_SUPABASE_URL: "",
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "",
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "",
    OPENAI_API_KEY: "",
    FIRECRAWL_API_KEY: "",
    INSEE_CONSUMER_KEY: "",
    INSEE_CONSUMER_SECRET: "",
    INSEE_API_KEY_INTEGRATION: "",
    INSEE_SIRENE_API_KEY: "",
    PAPPERS_API_KEY: "",
    GOOGLE_ADS_CLIENT_ID: "",
    GOOGLE_ADS_CLIENT_SECRET: "",
    GOOGLE_ADS_DEVELOPER_TOKEN: "",
    UPSTASH_REDIS_REST_URL: "",
    UPSTASH_REDIS_REST_TOKEN: "",
  }
}
