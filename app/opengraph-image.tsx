import { ImageResponse } from "next/og"

export const runtime = "nodejs"
/** Moins de régénérations OG sur les partages sociaux / crawlers (image statique visuelle). */
export const revalidate = 86_400
export const alt = "Optimum Assurance - Assurance décennale BTP en ligne"
export const size = { width: 1200, height: 630 }
export const contentType = "image/png"

export default function Image() {
  return new ImageResponse(
    (
      <div
        style={{
          height: "100%",
          width: "100%",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: "#FAFAF9",
          background: "linear-gradient(135deg, #eff6ff 0%, #FAFAF9 50%, #F5F5F4 100%)",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 16,
            marginBottom: 24,
          }}
        >
          <div
            style={{
              width: 60,
              height: 60,
              borderRadius: 12,
              backgroundColor: "#2563eb",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <svg width="60" height="60" viewBox="0 0 96 96">
              <path fill="#fff" fillRule="evenodd" d="M48 23c-14 0-24 10-24 25s10 25 24 25 24-10 24-25-10-25-24-25Zm0 10c8 0 13 6 13 15s-5 15-13 15-13-6-13-15 5-15 13-15Z" />
            </svg>
          </div>
          <span style={{ fontSize: 36, fontWeight: "bold", color: "#0a0a0a" }}>
            Optimum Assurance
          </span>
        </div>
        <p style={{ fontSize: 48, fontWeight: "bold", color: "#0a0a0a", margin: 0, textAlign: "center", maxWidth: 900 }}>
          Assurance décennale BTP en ligne
        </p>
        <p style={{ fontSize: 24, color: "#404040", marginTop: 16 }}>
          Devis en ligne • Attestation après validation
        </p>
      </div>
    ),
    { ...size }
  )
}
