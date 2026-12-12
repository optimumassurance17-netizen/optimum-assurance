import { randomUUID } from "node:crypto"
import { expect, test } from "@playwright/test"
import bcrypt from "bcryptjs"
import { PrismaClient } from "../lib/prisma-client"

test("une validation simultanée du lien ne réinitialise le mot de passe qu’une fois", async ({ request }) => {
  const prisma = new PrismaClient()
  const email = `reset-${randomUUID()}@example.test`
  const token = randomUUID()
  const passwords = [randomUUID(), randomUUID()]
  try {
    const user = await prisma.user.create({
      data: { email, passwordHash: await bcrypt.hash(randomUUID(), 10) },
    })
    await prisma.passwordResetToken.create({
      data: { userId: user.id, token, expiresAt: new Date(Date.now() + 60_000) },
    })
    const results = await Promise.all(passwords.map((password) => request.post(
      "/api/auth/reset-password", { data: { token, password } },
    )))
    expect(results.map((result) => result.status()).sort()).toEqual([200, 400])
    const winner = results.findIndex((result) => result.ok())
    const saved = await prisma.user.findUniqueOrThrow({ where: { id: user.id } })
    expect(await bcrypt.compare(passwords[winner], saved.passwordHash)).toBe(true)
    expect(await bcrypt.compare(passwords[1 - winner], saved.passwordHash)).toBe(false)
    expect(await prisma.passwordResetToken.findUnique({ where: { token } })).toBeNull()
  } finally {
    await prisma.user.deleteMany({ where: { email } })
    await prisma.$disconnect()
  }
})
