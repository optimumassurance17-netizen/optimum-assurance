#!/usr/bin/env node
/**
 * Monitoring prod sans secrets.
 *
 * Objectif : détecter rapidement les régressions publiques (health, sitemaps,
 * pages critiques) et produire un rapport exploitable par un agent IA.
 */

const baseUrl = (process.env.PROD_WATCHDOG_URL || "https://www.optimum-assurance.fr").replace(/\/$/, "")

const checks = [
  {
    name: "health",
    path: "/api/health",
    timeoutMs: 25_000,
    contentType: /application\/json/i,
    describeHttpFailure: ({ body, res }) => {
      if (res.status !== 503 || !/application\/json/i.test(res.headers.get("content-type") ?? "")) return
      let health
      try {
        health = JSON.parse(body)
      } catch {
        return
      }
      if (health?.databaseFailure === "pool-timeout") return "délai d’obtention d’une connexion Prisma dépassé"
      if (health?.titleQuestionnaireColumns === "missing") return "colonnes du questionnaire assurance titre manquantes"
      if (health?.database === "disconnected") return "vérification PostgreSQL impossible"
    },
    validate: async ({ body }) => {
      const json = JSON.parse(body)
      if (json.status !== "ok") throw new Error(`health.status=${json.status}`)
      if (json.database !== "connected") throw new Error(`database=${json.database}`)
      if (json.email?.resend !== "configured") throw new Error("RESEND_API_KEY manquant")
      if (json.email?.from !== "configured") throw new Error("EMAIL_FROM manquant")
      if (json.crons?.secret !== "configured") throw new Error("CRON_SECRET manquant")
      // `ged` décrit le stockage des documents. L'ancien champ `esign` couvrait les mêmes clés, le temps d'un déploiement précédent.
      const storageReady =
        json.ged?.ready === true || (json.ged == null && json.esign?.ready === true)
      if (!storageReady) {
        throw new Error(
          "ged.ready=false (stockage des documents : NEXT_PUBLIC_SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY)"
        )
      }
      if (json.sirene?.insee !== "configured") throw new Error("sirene.insee manquant")
      if (json.databaseProbeRetried === true) {
        return { warning: "connexion Prisma rétablie au second essai" }
      }
    },
  },
  {
    name: "alignement-attestations-decennales",
    path: "/api/health/attestation-layout",
    timeoutMs: 20_000,
    contentType: /application\/json/i,
    validate: async ({ body }) => {
      const { status, models, incidents } = JSON.parse(body)
      if (status !== "ok" || models !== "ok" || incidents !== "none") {
        throw new Error("Contrôle des modèles PDF ou incident d’alignement dans Gestion.")
      }
    },
  },
  {
    name: "robots",
    path: "/robots.txt",
    contentType: /text\/plain/i,
    mustContain: ["Allow: /api/auth/", "Disallow: /api/", "Sitemap: https://www.optimum-assurance.fr/sitemap.xml"],
  },
  {
    name: "gsc-sitemap",
    path: "/gsc-sitemap.xml",
    contentType: /application\/xml|text\/xml/i,
    mustContain: ["<sitemapindex", "sitemap-static.xml", "sitemap-programmatic.xml"],
  },
  {
    name: "static-sitemap",
    path: "/sitemap-static.xml",
    contentType: /application\/xml|text\/xml/i,
    minLocCount: 100,
    mustContain: [
      "/a-propos",
      "/comparatifs/decennale-vs-rc-pro",
      "/assurance-decennale/plombier",
      "/dommage-ouvrage/auto-construction",
      "/etude",
    ],
    mustNotContain: ["/assurance-decennale/plombier/paris", "/dommage-ouvrage/auto-construction/paris"],
  },
  {
    name: "programmatic-sitemap",
    path: "/sitemap-programmatic.xml",
    contentType: /application\/xml|text\/xml/i,
    mustContain: ["<urlset", "<url>", "<loc>https://www.optimum-assurance.fr</loc>"],
    mustNotContain: ["/assurance-decennale/", "/dommage-ouvrage/"],
  },
  {
    name: "home",
    path: "/",
    contentType: /text\/html/i,
    mustContain: ["Assurance décennale BTP en ligne", "Dommage Ouvrage"],
  },
  {
    name: "devis-decennale",
    path: "/devis",
    contentType: /text\/html/i,
    mustContain: ["Demande de devis décennale", "Ouvrir le questionnaire guidé"],
  },
  {
    name: "devis-dommage-ouvrage",
    path: "/devis-dommage-ouvrage",
    contentType: /text\/html/i,
    // Le formulaire et son brouillon ne sont pas des marqueurs du HTML initial.
    mustContain: ["Dommage ouvrage — Devis en ligne"],
    browserForm: true,
  },
  {
    name: "contact-client",
    path: "/contact",
    contentType: /text\/html/i,
    mustContain: ["Contact et assistance Optimum Assurance"],
    browserForm: true,
  },
  {
    name: "client-space",
    path: "/espace-client",
    contentType: /text\/html/i,
    mustContain: ["Espace client"],
  },
  {
    name: "ai-llms",
    path: "/llms.txt",
    contentType: /text\/plain/i,
    mustContain: ["## Optional", "Informations clés et cadre juridique", "comparatifs/decennale-vs-rc-pro"],
  },
  {
    name: "ai-about",
    path: "/a-propos",
    contentType: /text\/html/i,
    mustContain: ["À propos", "ORIAS", "Accelerant"],
  },
]

function countLoc(body) {
  return (body.match(/<loc>/g) || []).length
}

let browserPromise
async function runBrowserForm(url) {
  const { checkPublicForm, makeReadOnlyContext } = await import("./prod-watchdog-forms.mjs")
  browserPromise ??= import("@playwright/test").then(({ chromium }) => chromium.launch())
  const context = await makeReadOnlyContext(await browserPromise)
  try {
    await checkPublicForm(await context.newPage(), url)
  } finally {
    await context.close()
  }
}

async function runCheck(check) {
  const url = `${baseUrl}${check.path}`
  const started = Date.now()
  const res = await fetch(url, {
    signal: AbortSignal.timeout(check.timeoutMs ?? 10_000),
    headers: {
      "User-Agent": "Optimum-Assurance-Prod-Watchdog/1.0",
      "Cache-Control": "no-cache",
    },
    redirect: "follow",
  })
  const body = await res.text()
  const contentType = res.headers.get("content-type") || ""

  if (!res.ok) {
    const reason = check.describeHttpFailure?.({ body, res })
    throw new Error(`${url} -> HTTP ${res.status}${reason ? ` (${reason})` : ""}`)
  }
  if (check.contentType && !check.contentType.test(contentType)) {
    throw new Error(`${url} -> content-type inattendu: ${contentType}`)
  }
  if (check.mustContain) {
    for (const needle of check.mustContain) {
      if (!body.includes(needle)) throw new Error(`${url} -> contenu manquant: ${needle}`)
    }
  }
  if (check.mustNotContain) {
    for (const needle of check.mustNotContain) {
      if (body.includes(needle)) throw new Error(`${url} -> contenu interdit: ${needle}`)
    }
  }
  if (check.minLocCount != null) {
    const locCount = countLoc(body)
    if (locCount < check.minLocCount) {
      throw new Error(`${url} -> ${locCount} <loc>, attendu >= ${check.minLocCount}`)
    }
  }
  const validation = await check.validate?.({ body, res })
  if (check.browserForm) {
    const expectedUrl = new URL(url)
    const finalUrl = new URL(res.url)
    if (finalUrl.origin !== expectedUrl.origin || finalUrl.pathname !== expectedUrl.pathname) {
      throw new Error(`${url} -> page inattendue après redirection (${finalUrl.pathname})`)
    }
    await runBrowserForm(url)
  }

  return { name: check.name, url, status: res.status, contentType, ms: Date.now() - started, ok: true, ...validation }
}

const results = []
const failures = []

for (const check of checks) {
  try {
    const result = await runCheck(check)
    results.push(result)
    console.log(`✅ ${result.name} ${result.status} ${result.ms}ms ${result.url}`)
    if (result.warning) console.warn(`⚠️ ${result.name} : ${result.warning}`)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    failures.push({ name: check.name, path: check.path, message })
    console.log(`❌ ${check.name} ${message}`)
  }
}

if (browserPromise) {
  const browser = await browserPromise.catch(() => null) // Un échec de démarrage figure déjà dans les résultats.
  await browser?.close()
}

const report = {
  baseUrl,
  checkedAt: new Date().toISOString(),
  ok: failures.length === 0,
  results,
  failures,
  aiRepairPrompt:
    failures.length === 0
      ? null
      : [
          "Contexte: monitoring production Optimum Assurance en échec.",
          "Objectif: analyser les erreurs ci-dessous, corriger sur une branche dédiée, lancer lint/typecheck/build/e2e, créer une PR. Ne pas modifier paiements, auth, contrats, PDF juridiques ou migrations sans justification explicite.",
          `Échecs: ${JSON.stringify(failures, null, 2)}`,
        ].join("\n\n"),
}

console.log("\n--- PROD_WATCHDOG_REPORT_START ---")
console.log(JSON.stringify(report, null, 2))
console.log("--- PROD_WATCHDOG_REPORT_END ---\n")

if (!report.ok) process.exit(1)
