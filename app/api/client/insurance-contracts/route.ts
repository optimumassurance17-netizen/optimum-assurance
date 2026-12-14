import { NextResponse } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { prisma } from "@/lib/prisma"
import type { InsuranceContractListItem } from "@/lib/insurance-contract-types"
import { doQuotePaymentAllowed } from "@/lib/do-quote-signature-rules"
import { sortBySubscriptionOrder } from "@/lib/subscription-order"
import { manualCoveragePresentation, manualCoverageSelect } from "@/lib/manual-contract-activation-presentation"

/**
 * Contrats plateforme (Prisma) liés à l'utilisateur connecté.
 */
export async function GET() {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Non authentifié" }, { status: 401 })
    }

    const userId = session.user.id
    const select = {
        id: true,
        contractNumber: true,
        status: true,
        premium: true,
        productType: true,
        clientName: true,
        projectName: true,
        projectAddress: true,
        doProjectId: true,
        createdAt: true,
        paidAt: true,
        rejectedReason: true,
        signedQuoteStorageKey: true,
        ...manualCoverageSelect,
    } as const
    const [other, doContracts] = await Promise.all([
      prisma.insuranceContract.findMany({
        where: { userId, productType: { not: "do" } },
        orderBy: { createdAt: "desc" },
        take: 30,
        select,
      }),
      prisma.insuranceContract.findMany({
        where: { userId, productType: "do" },
        orderBy: { createdAt: "desc" },
        select,
      }),
    ])

    const now = new Date()
    const contracts: InsuranceContractListItem[] = [...other, ...doContracts].map((c) => ({
      id: c.id,
      contractNumber: c.contractNumber,
      status: c.status,
      premium: c.premium,
      productType: c.productType,
      clientName: c.clientName,
      projectName: c.projectName,
      projectAddress: c.projectAddress,
      doProjectId: c.doProjectId,
      createdAt: c.createdAt.toISOString(),
      paidAt: c.paidAt?.toISOString() ?? null,
      rejectedReason: c.rejectedReason,
      quoteSigned: doQuotePaymentAllowed(c.productType, c.signedQuoteStorageKey),
      signedQuoteAvailable: Boolean(c.signedQuoteStorageKey?.trim()),
      manualCoverage: manualCoveragePresentation(c, now),
    }))

    return NextResponse.json({ contracts: sortBySubscriptionOrder(contracts) })
  } catch (e) {
    console.error("insurance-contracts:", e)
    return NextResponse.json({ error: "Erreur" }, { status: 500 })
  }
}
