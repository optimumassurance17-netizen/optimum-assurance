import { NextRequest, NextResponse } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { loadDocumentExcerptById } from "@/lib/client-dossier-excerpt"
import { isQuoteExpired, QUOTE_EXPIRED_ERROR } from "@/lib/quote-validity"

/**
 * Compatibilité des anciens clients : un document seul ne prouve ni la signature,
 * ni le solde de son chantier. Le contrat DO signé est le seul point d'entrée
 * pour créer un nouveau virement. Les webhooks des virements déjà émis restent traités.
 */
export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Non authentifié" }, { status: 401 })
    }

    const { id: documentId } = await params
    const document = await loadDocumentExcerptById(documentId, session.user.id)
    if (!document || document.type !== "devis_do") {
      return NextResponse.json({ error: "Document introuvable" }, { status: 404 })
    }
    if (isQuoteExpired(document.createdAt)) {
      return NextResponse.json({ error: QUOTE_EXPIRED_ERROR }, { status: 410 })
    }

    return NextResponse.json({
      error: "Ouvrez votre dossier Dommages-ouvrage pour suivre le règlement. Si ce devis n’est rattaché à aucun dossier, contactez votre courtier avant d’effectuer un virement.",
      code: "DO_PAYMENT_REQUIRES_SIGNED_DOSSIER",
    }, { status: 409 })
  } catch (error) {
    console.error("Erreur vérification du devis DO historique:", error)
    return NextResponse.json(
      { error: "Erreur lors de la vérification du devis" },
      { status: 500 }
    )
  }
}
