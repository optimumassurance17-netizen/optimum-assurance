import { isIncidentReference } from "@/lib/client-incident"

export function WhatsAppAssistanceLink({ className, reference }: { className?: string; reference?: string }) {
  const path = "/api/whatsapp/assistance"
  const href = isIncidentReference(reference) ? `${path}?reference=${encodeURIComponent(reference)}` : path
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={className}>
      Écrire à l’assistance sur WhatsApp
    </a>
  )
}
