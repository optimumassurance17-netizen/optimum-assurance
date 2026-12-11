"use client"

import { useEffect, useRef, useState } from "react"
import { IncidentNotice } from "@/components/IncidentNotice"
import { pageIncidentKind, reportClientIncident, type ClientIncident } from "@/lib/client-incident"

export function RuntimeIncidentNotice() {
  const [incident, setIncident] = useState<ClientIncident | null>(null)
  const reported = useRef(false)
  useEffect(() => {
    let active = true
    queueMicrotask(() => {
      if (!active || reported.current) return
      reported.current = true
      setIncident(reportClientIncident(pageIncidentKind(window.location.pathname)))
    })
    return () => { active = false }
  }, [])

  return <IncidentNotice incident={incident ?? { kind: "page", reference: "" }} />
}
