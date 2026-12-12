import { COMPANY_BRAND, INSURER_NAME, ORIAS_NUMBER } from "@/lib/legal-branding"

const inkChannels = [29, 67, 131] as const

export const DECENNALE_STAMP = {
  title: "CACHET DU COURTIER",
  broker: COMPANY_BRAND.toUpperCase(),
  orias: `ORIAS ${ORIAS_NUMBER}`,
  delegation: "Par délégation",
  insurer: INSURER_NAME.toUpperCase(),
  ink: `#${inkChannels.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`,
  inkRgb: [inkChannels[0] / 255, inkChannels[1] / 255, inkChannels[2] / 255] as const,
  width: 161,
  outerStroke: 1.4,
  innerStroke: 0.7,
  borderGap: 2.3,
} as const
