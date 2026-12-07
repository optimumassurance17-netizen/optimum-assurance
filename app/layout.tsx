import type { Metadata, Viewport } from "next";
import Script from "next/script";
import localFont from "next/font/local";
import { Analytics } from "@vercel/analytics/next";
import { SpeedInsights } from "@vercel/speed-insights/next";
import { EQ_MENSUEL_MIN } from "@/lib/decennale-affichage-tarif";
import "./globals.css";
import { SessionProvider } from "@/components/SessionProvider";
import { ChatbotLazy } from "@/components/ChatbotLazy";
import { Footer } from "@/components/Footer";
import { CookieBanner, StickyMobileCta, WhatsAppButton } from "@/components/LayoutDeferredUi";
import { ForceLightTheme } from "@/components/ForceLightTheme";
import { SITE_URL } from "@/lib/site-url";
import { truncateForDescription } from "@/lib/seo-metadata-utils";

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
};

// La police est livrée par npm : le build ne dépend pas de Google Fonts.
const plusJakarta = localFont({
  src: "../node_modules/@fontsource-variable/plus-jakarta-sans/files/plus-jakarta-sans-latin-wght-normal.woff2",
  variable: "--font-jakarta",
  weight: "400 700",
  display: "swap",
  /** Réduit le délai d’affichage LCP (texte) vs police web — métriques de secours plus proches. */
  adjustFontFallback: "Arial",
  preload: true,
});

const baseUrl = SITE_URL

export const metadata: Metadata = {
  metadataBase: new URL(baseUrl),
  applicationName: "Optimum Assurance",
  /** Indication thématique pour certains agrégateurs / aperçus (Next 14+). */
  category: "insurance",
  title: {
    default: "Assurance décennale BTP en ligne | Optimum Assurance",
    template: "%s | Optimum Assurance",
  },
  description: truncateForDescription(
    `Assurance décennale BTP obligatoire : devis en quelques minutes, attestation après paiement, contrôle du dossier et acceptation du risque. Plombier, électricien, peintre, maçon. Dès ${EQ_MENSUEL_MIN} €/mois (min. 600 €/an), paiement mensuel.`,
    158
  ),
  keywords: [
    "assurance décennale",
    "assurance décennale BTP",
    "devis assurance décennale",
    "attestation décennale immédiate",
    "décennale plombier",
    "décennale électricien",
    "décennale peintre",
    "assurance professionnelle BTP",
    "souscription décennale en ligne",
    "dommage ouvrage",
    "assurance dommage ouvrage",
    "dommage ouvrage auto-construction",
    "garantie clos et couvert",
    "assurance construction",
  ],
  authors: [{ name: "Optimum Assurance", url: baseUrl }],
  openGraph: {
    type: "website",
    locale: "fr_FR",
    url: baseUrl,
    siteName: "Optimum Assurance",
    title: "Assurance décennale BTP en ligne | Optimum Assurance",
    description: `Devis décennale en quelques minutes, attestation après validation. Plombier, électricien, peintre. Dès ${EQ_MENSUEL_MIN} €/mois, prélèvement mensuel. Sans engagement.`,
    images: [{ url: `${baseUrl}/opengraph-image`, width: 1200, height: 630, alt: "Optimum Assurance - Assurance décennale BTP" }],
  },
  twitter: {
    card: "summary_large_image",
    title: "Assurance décennale BTP en ligne | Optimum Assurance",
    description: `Devis en quelques minutes, attestation après validation. Dès ${EQ_MENSUEL_MIN} €/mois, prélèvement mensuel.`,
    images: [{ url: `${baseUrl}/opengraph-image`, width: 1200, height: 630, alt: "Optimum Assurance" }],
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-image-preview": "large",
      "max-snippet": -1,
      "max-video-preview": -1,
    },
  },
  archives: [`${baseUrl}/llms.txt`],
  verification: {
    ...(process.env.NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION
      ? { google: process.env.NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION }
      : {}),
    other: {
      "msvalidate.01": "598C36744C75A2CCE965C0F02D9BD0D4",
    },
  },
  other: {
    "geo.region": "FR",
    "geo.placename": "France",
    "ICBM": "46.603354, 1.888334",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="fr">
      <body className={`${plusJakarta.variable} font-sans antialiased`}>
        <Script id="force-light-theme" strategy="beforeInteractive">
          {`(function(){document.documentElement.classList.remove("dark");try{localStorage.removeItem("theme");}catch(e){}})();`}
        </Script>
        <ForceLightTheme />
        <a href="#main-content" className="skip-link print:hidden">Aller au contenu principal</a>
        <SessionProvider>
          <div id="main-content" tabIndex={-1}>
            {children}
          </div>
          <Footer />
          <ChatbotLazy />
          <WhatsAppButton />
          <CookieBanner />
          <StickyMobileCta />
        </SessionProvider>
        <Analytics />
        <SpeedInsights />
      </body>
    </html>
  );
}
