import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { PrismaClient } from "../lib/prisma-client"
import { testDatabaseUrl } from "./test-environment.mjs"

const root = fileURLToPath(new URL("..", import.meta.url))
const prismaDir = join(root, "prisma")
const frozen = join(prismaDir, "baselines")
const firstReplayable = "20261211160000_decennale_annual_edition"

function assertHistoricalPrefix(migrations: string[]) {
  const manifest = readFileSync(join(frozen, "historical-migrations.sha256"), "utf8").trim().split("\n")
  const previous = migrations.filter((name) => name < firstReplayable)
  const actual = previous.map((migration) => {
    const path = `migrations/${migration}/migration.sql`
    const digest = createHash("sha256").update(readFileSync(join(prismaDir, path))).digest("hex")
    return `${digest}  ${path}`
  })
  if (actual.join("\n") !== manifest.join("\n")) {
    throw new Error("Une migration historique a été modifiée, ajoutée ou supprimée. Créer une nouvelle migration après le socle.")
  }
}

async function assertEmpty(url: URL) {
  const client = new PrismaClient({ datasourceUrl: url.href })
  try {
    const [state] = await client.$queryRaw<{ database: string; hasObjects: boolean }[]>`
      SELECT current_database() AS database, EXISTS (
        SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
      ) AS "hasObjects"
    `
    if (state.database !== url.pathname.slice(1) || state.hasObjects) {
      throw new Error("La base cible n’est pas vide. La recette refuse toute écriture.")
    }
  } finally {
    await client.$disconnect()
  }
}

async function main() {
  const url = testDatabaseUrl(process.env.DATABASE_URL)
  const migrations = readdirSync(join(prismaDir, "migrations"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort()
  assertHistoricalPrefix(migrations)
  if (!migrations.includes(firstReplayable)) throw new Error(`Migration de référence absente : ${firstReplayable}`)
  await assertEmpty(url)

  const scratch = mkdtempSync(join(tmpdir(), "optimum-prisma-recette-"))
  function prisma(...args: string[]) {
    const result = spawnSync(process.execPath, [join(root, "node_modules/prisma/build/index.js"), ...args], {
      cwd: root, env: { ...process.env, DATABASE_URL: url.href }, stdio: "inherit",
    })
    if (result.status !== 0) throw new Error(`Échec Prisma : ${args.slice(0, 2).join(" ")} (code ${result.status ?? "inconnu"}).`)
  }
  try {
    const schema = join(scratch, "schema.prisma")
    cpSync(join(prismaDir, "schema.prisma"), schema)
    const target = join(scratch, "migrations")
    mkdirSync(target)
    cpSync(join(prismaDir, "migrations/migration_lock.toml"), join(target, "migration_lock.toml"))
    const bootstrap = join(target, "00000000000000_socle_recette")
    mkdirSync(bootstrap)
    cpSync(join(frozen, "pre-attestations-2027.sql"), join(bootstrap, "migration.sql"))
    for (const migration of migrations.filter((name) => name >= firstReplayable)) {
      cpSync(join(prismaDir, "migrations", migration), join(target, migration), { recursive: true })
    }
    prisma("migrate", "deploy", "--schema", schema)
    prisma("migrate", "status", "--schema", schema)
    prisma("migrate", "diff", "--from-schema-datasource", schema, "--to-schema-datamodel", schema, "--exit-code")
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : "Erreur inattendue pendant la recette migrations.")
    process.exitCode = 1
  })
}
