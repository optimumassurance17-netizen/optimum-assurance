import { Prisma } from "@/lib/prisma-client"
import { prisma } from "@/lib/prisma"
import { isAdminEmail } from "@/lib/admin"
import { buildDuplicateGroups, selectionBelongsToOneGroup } from "@/lib/duplicate-accounts"
import {
  buildUserCleanupPlan,
  normalizeAccountEmail,
  normalizeAccountSiret,
  type AccountForeignKey,
  type AccountPredicate,
} from "@/lib/client-account-plan"

export {
  buildUserCleanupPlan,
  normalizeAccountEmail,
  normalizeAccountSiret,
  type AccountCleanupStep,
  type AccountForeignKey,
  type AccountPredicate,
} from "@/lib/client-account-plan"

const SQL_IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/

export type ClientAccountMatch = {
  id: string
  email: string
  raisonSociale: string | null
  matchedBy: "email" | "siret"
}

function quoteIdent(name: string): Prisma.Sql {
  if (!SQL_IDENT.test(name)) {
    throw new Error("Identifiant SQL inattendu")
  }
  return Prisma.raw(`"${name}"`)
}

function whereSql(where: AccountPredicate, userId: string): Prisma.Sql {
  if (where.kind === "eq") {
    return Prisma.sql`${quoteIdent(where.column)} = ${userId}`
  }
  return Prisma.sql`${quoteIdent(where.column)} IN (SELECT ${quoteIdent(where.parentColumn)} FROM ${quoteIdent(where.parentTable)} WHERE ${whereSql(where.parent, userId)})`
}

async function loadUserForeignKeys(): Promise<AccountForeignKey[]> {
  const rows = await prisma.$queryRaw<
    Array<{
      child_table: string
      child_column: string
      parent_table: string
      parent_column: string
      child_nullable: boolean
      on_delete_set_null: boolean
    }>
  >`
    SELECT
      child.relname AS child_table,
      child_att.attname AS child_column,
      parent.relname AS parent_table,
      parent_att.attname AS parent_column,
      NOT child_att.attnotnull AS child_nullable,
      c.confdeltype = 'n' AS on_delete_set_null
    FROM pg_constraint c
    JOIN pg_class child ON child.oid = c.conrelid
    JOIN pg_namespace ns ON ns.oid = child.relnamespace
    JOIN pg_class parent ON parent.oid = c.confrelid
    JOIN pg_attribute child_att
      ON child_att.attrelid = c.conrelid AND child_att.attnum = c.conkey[1]
    JOIN pg_attribute parent_att
      ON parent_att.attrelid = c.confrelid AND parent_att.attnum = c.confkey[1]
    WHERE c.contype = 'f'
      AND ns.nspname = 'public'
      AND cardinality(c.conkey) = 1
      AND cardinality(c.confkey) = 1
  `
  return rows.map((row) => ({
    childTable: row.child_table,
    childColumn: row.child_column,
    parentTable: row.parent_table,
    parentColumn: row.parent_column,
    childNullable: row.child_nullable,
    onDeleteSetNull: row.on_delete_set_null,
  }))
}

export class ClientAccountProtectedError extends Error {
  constructor(message = "Cette fiche possède des pièces contractuelles, un dossier d’assurance ou un historique financier à conserver. Gardez cette fiche et vérifiez le dossier avant toute suppression ou fusion.") {
    super(message)
  }
}

async function assertClientAccountCanBeRemoved(tx: Prisma.TransactionClient, userId: string) {
  const [payment, manualRequest, contract, document, fee, sepa, project, signature] = await Promise.all([
    tx.payment.findFirst({ where: { userId }, select: { id: true } }),
    tx.manualPaymentRequest.findFirst({ where: { userId }, select: { id: true } }),
    tx.insuranceContract.findFirst({ where: { userId }, select: { id: true } }),
    tx.document.findFirst({ where: { userId }, select: { id: true } }),
    tx.avenantFee.findFirst({ where: { userId }, select: { id: true } }),
    tx.sepaSubscription.findUnique({ where: { userId }, select: { id: true } }),
    tx.devisDommageOuvrageLead.findFirst({ where: { userId }, select: { id: true } }),
    tx.pendingSignature.findFirst({ where: { userId }, select: { signatureRequestId: true } }),
  ])
  if (payment || manualRequest || contract || document || fee || sepa || project || signature) throw new ClientAccountProtectedError()
}

async function deleteClientAccountRecords(tx: Prisma.TransactionClient, userId: string, steps: ReturnType<typeof buildUserCleanupPlan>) {
    for (const step of steps) {
      const where = whereSql(step.where, userId)
      if (step.action === "null") {
        await tx.$executeRaw`
          UPDATE ${quoteIdent(step.table)}
          SET ${quoteIdent(step.column)} = NULL
          WHERE ${where}
        `
      } else {
        await tx.$executeRaw`
          DELETE FROM ${quoteIdent(step.table)}
          WHERE ${where}
        `
      }
    }
    const deleted = await tx.$executeRaw`
      DELETE FROM "User" WHERE "id" = ${userId}
    `
    if (Number(deleted) !== 1) {
      throw new Error("Client introuvable")
    }
}

export async function deleteClientAccount(userId: string, confirmedEmail: string, adminEmail: string): Promise<string[]> {
  const steps = buildUserCleanupPlan(await loadUserForeignKeys())
  return prisma.$transaction(async (tx) => {
    // Le verrou exclusif empêche une nouvelle relation FK (ex. paiement) de passer entre le contrôle et le DELETE.
    const [user] = await tx.$queryRaw<{ email: string }[]>`SELECT "email" FROM "User" WHERE "id" = ${userId} FOR UPDATE`
    if (!user) throw new Error("Client introuvable")
    if (isAdminEmail(user.email)) throw new ClientAccountProtectedError("Un compte administrateur ne peut pas être supprimé.")
    if (normalizeAccountEmail(user.email) !== confirmedEmail) {
      throw new ClientAccountProtectedError("L’email a changé. Rechargez la fiche avant de confirmer la suppression.")
    }
    await assertClientAccountCanBeRemoved(tx, userId)
    const files = await tx.userDocument.findMany({ where: { userId }, select: { filepath: true } })
    await deleteClientAccountRecords(tx, userId, steps)
    await tx.adminActivityLog.create({
      data: {
        adminEmail,
        action: "user_delete",
        targetType: "user",
        targetId: userId,
        details: JSON.stringify({ deletedEmail: user.email }),
      },
    })
    return files.map(({ filepath }) => filepath)
  })
}

export function clientDeleteErrorMessage(error: unknown): string {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2003") {
    const constraint =
      typeof error.meta?.constraint === "string"
        ? error.meta.constraint
        : typeof error.meta?.field_name === "string"
          ? error.meta.field_name
          : ""
    return constraint
      ? `Suppression impossible : des données liées bloquent encore le compte (${constraint}).`
      : "Suppression impossible : des données liées bloquent encore le compte."
  }
  if (error instanceof Error && error.message === "Client introuvable") {
    return "Client introuvable"
  }
  return "Erreur lors de la suppression"
}

export async function findClientByEmail(email: string): Promise<ClientAccountMatch | null> {
  const normalized = normalizeAccountEmail(email)
  if (!normalized) return null
  const user = await prisma.user.findFirst({
    where: { email: { equals: normalized, mode: "insensitive" } },
    select: { id: true, email: true, raisonSociale: true },
    orderBy: { createdAt: "asc" },
  })
  if (!user) return null
  return { ...user, matchedBy: "email" }
}

export async function findClientBySiret(siret: string | null | undefined): Promise<ClientAccountMatch | null> {
  const normalized = normalizeAccountSiret(siret)
  if (!normalized) return null
  try {
    const rows = await prisma.$queryRaw<Array<{ id: string; email: string; raisonSociale: string | null }>>`
      SELECT "id", "email", "raisonSociale"
      FROM "User"
      WHERE regexp_replace(coalesce("siret", ''), '\\D', '', 'g') = ${normalized}
      ORDER BY "createdAt" ASC
      LIMIT 1
    `
    const row = rows[0]
    if (!row) return null
    return { ...row, matchedBy: "siret" }
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      (error.code === "P2021" || error.code === "P2022")
    ) {
      return null
    }
    throw error
  }
}

export async function findDuplicateClientAccount(params: {
  email?: string | null
  siret?: string | null
}): Promise<ClientAccountMatch | null> {
  if (params.email) {
    const byEmail = await findClientByEmail(params.email)
    if (byEmail) return byEmail
  }
  if (params.siret) return findClientBySiret(params.siret)
  return null
}

export function duplicateSiretAccountMessage(email: string): string {
  return `Un compte existe déjà pour ce SIRET (${email}). Aucun nouveau compte n'a été créé.`
}

const PROFILE_FIELDS = [
  "raisonSociale",
  "siret",
  "adresse",
  "codePostal",
  "ville",
  "telephone",
  "doInitialQuestionnaireJson",
  "doEtudeQuestionnaireJson",
  "titleInitialQuestionnaireJson",
  "titleEtudeQuestionnaireJson",
] as const

type ProfileField = (typeof PROFILE_FIELDS)[number]

type MergeUser = {
  id: string
  email: string
  raisonSociale: string | null
  siret: string | null
  adresse: string | null
  codePostal: string | null
  ville: string | null
  telephone: string | null
  doInitialQuestionnaireJson: string | null
  doEtudeQuestionnaireJson: string | null
  titleInitialQuestionnaireJson: string | null
  titleEtudeQuestionnaireJson: string | null
}

function hasText(value: string | null | undefined): boolean {
  return Boolean(value?.trim())
}

async function moveDroppedAccount(tx: Prisma.TransactionClient, keeper: MergeUser, dropped: MergeUser) {
  const { id: keepId } = keeper
  const { id: dropId } = dropped
  const profile: Partial<Record<ProfileField, string>> = {}
  for (const field of PROFILE_FIELDS) {
    if (!hasText(keeper[field]) && hasText(dropped[field])) {
      profile[field] = dropped[field]!.trim()
      keeper[field] = profile[field]!
    }
  }

  if (Object.keys(profile).length > 0) await tx.user.update({ where: { id: keepId }, data: profile })
  await tx.clientNote.updateMany({ where: { userId: dropId }, data: { userId: keepId } })
  await tx.resiliationRequest.updateMany({ where: { userId: dropId }, data: { userId: keepId } })
  await tx.userDocument.updateMany({ where: { userId: dropId }, data: { userId: keepId } })
  await tx.sinistre.updateMany({ where: { userId: dropId }, data: { userId: keepId } })
  await tx.devoirConseilLog.updateMany({ where: { userId: dropId }, data: { userId: keepId } })
  await tx.whatsappClickLog.updateMany({ where: { userId: dropId }, data: { userId: keepId } })
  await tx.pdfGenerationLog.updateMany({ where: { userId: dropId }, data: { userId: keepId } })
  const keeperInputs = await tx.missingSubActivity.findMany({ where: { userId: keepId }, select: { userInput: true } })
  await tx.missingSubActivity.updateMany({
    where: { userId: dropId, userInput: { notIn: keeperInputs.map(({ userInput }) => userInput) } },
    data: { userId: keepId },
  })
}

/** Réunit les fiches doublons dans le compte conservé, puis supprime les autres. */
export async function mergeClientAccounts(keepId: string, dropIds: string[], adminEmail: string): Promise<string[]> {
  const unique = [...new Set(dropIds)].filter((id) => id && id !== keepId)
  if (unique.length === 0) throw new Error("Aucune fiche à fusionner")
  const steps = buildUserCleanupPlan(await loadUserForeignKeys())
  const ids = [keepId, ...unique]
  return prisma.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "User" WHERE "id" IN (${Prisma.join(ids)}) ORDER BY "id" FOR UPDATE
    `
    if (locked.length !== ids.length) throw new Error("Client introuvable")
    const users = await tx.user.findMany({
      where: { id: { in: ids } },
      select: {
        id: true, email: true, raisonSociale: true, siret: true, adresse: true, codePostal: true,
        ville: true, telephone: true, createdAt: true, doInitialQuestionnaireJson: true, doEtudeQuestionnaireJson: true,
        titleInitialQuestionnaireJson: true, titleEtudeQuestionnaireJson: true,
      },
    })
    if (!selectionBelongsToOneGroup(buildDuplicateGroups(users), keepId, unique)) {
      throw new ClientAccountProtectedError("Les coordonnées de ces fiches ont changé. Vérifiez à nouveau les doublons.")
    }
    const keeper = users.find(({ id }) => id === keepId)!
    const dropped = unique.map((id) => users.find((user) => user.id === id)!)
    const documents = await tx.userDocument.findMany({
      where: { userId: { in: ids } },
      select: { type: true, doProjectScope: true },
    })
    if (new Set(documents.map(({ type, doProjectScope }) => JSON.stringify([type, doProjectScope]))).size !== documents.length) {
      throw new ClientAccountProtectedError("Les fiches ont des pièces GED de même type pour le même dossier. Aucune pièce n’a été supprimée.")
    }
    for (const { id, email } of dropped) {
      if (isAdminEmail(email)) throw new ClientAccountProtectedError("Un compte administrateur ne peut pas être supprimé par la fusion.")
      await assertClientAccountCanBeRemoved(tx, id)
    }
    for (const row of dropped) {
      await moveDroppedAccount(tx, keeper, row)
      await deleteClientAccountRecords(tx, row.id, steps)
    }
    await tx.adminActivityLog.create({
      data: {
        adminEmail,
        action: "clients_fusionnes",
        targetType: "user",
        targetId: keepId,
        details: JSON.stringify({ keepId, mergedIds: unique, mergedEmails: dropped.map(({ email }) => email) }),
      },
    })
    return unique
  }, { timeout: 20000 })
}
