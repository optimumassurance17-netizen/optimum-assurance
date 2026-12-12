import assert from "node:assert/strict"
import { test } from "node:test"
import { browserTestEnv, testDatabaseUrl } from "./test-environment.mjs"

test("la recette de migration n’accepte que la base locale de recette", () => {
  for (const url of [
    "postgresql://test:test@127.0.0.1:5432/optimum_ci?sslmode=disable",
    "postgresql://test@localhost:55458/optimum_test_reconstruction",
  ]) {
    assert.ok(testDatabaseUrl(url))
  }
  for (const url of [
    undefined, "https://127.0.0.1/optimum_ci", "postgresql://db.example.test/optimum_ci",
    "postgresql://127.0.0.1/optimum", "postgresql://127.0.0.1/optimum_test_",
    "postgresql://127.0.0.1/optimum_ci?host=db.example.test",
    "postgresql://127.0.0.1/optimum_ci?schema=autre",
  ]) {
    assert.throws(() => testDatabaseUrl(url), /locale dédiée/)
  }
})

test("les tests navigateur ne peuvent réutiliser ni le domaine ni les secrets de production", () => {
  const env = {
    DATABASE_URL: "postgresql://test@localhost:55458/optimum_test_navigation",
    NEXTAUTH_URL: "https://exemple.invalid",
    MOLLIE_API_KEY: "cle-mollie-factice",
    RESEND_API_KEY: "cle-email-factice",
    SUPABASE_SERVICE_ROLE_KEY: "cle-ged-factice",
  }
  assert.throws(() => browserTestEnv(env, "https://exemple.invalid"), /serveur HTTP local/)
  const result = browserTestEnv(env, "http://127.0.0.1:3970")
  assert.equal(result.NEXTAUTH_URL, "http://127.0.0.1:3970")
  assert.equal(result.PORT, "3970")
  assert.equal(result.MOLLIE_API_KEY, "")
  assert.equal(result.RESEND_API_KEY, "")
  assert.equal(result.SUPABASE_SERVICE_ROLE_KEY, "")
})
