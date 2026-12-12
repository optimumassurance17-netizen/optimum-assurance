import type { Metadata, Viewport } from "next";
import Script from "next/script";
import localFont from "next/font/local";
import { Analytics } from "@vercel/analytics/next";
import { SpeedInsights } from "@vercel/speed-insights/next";
import "./globals.css";
import { SessionProvider } from "@/components/SessionProvider";
import { ChatbotLazy } from "@/components/ChatbotLazy";
import { Footer } from "@/components/Footer";
import { CookieBanner, StickyMobileCta, WhatsAppButton } from "@/components/LayoutDeferredUi";
import { ForceLightTheme } from "@/components/ForceLightTheme";
import { SITE_URL } from "@/lib/site-url";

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
const siteDescription = "Courtier en assurances construction : décennale et RC professionnelle du BTP, dommages-ouvrage, RC fabricant et assurance titre. Devis et étude en ligne."

export const metadata: Metadata = {
  metadataBase: new URL(baseUrl),
  applicationName: "Optimum Assurance",
  /** Indication thématique pour certains agrégateurs / aperçus (Next 14+). */
  category: "insurance",
  title: {
    default: "Assurance décennale BTP en ligne | Optimum Assurance",
    template: "%s | Optimum Assurance",
  },
  description: siteDescription,
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "16x16 32x32 48x48 96x96", type: "image/x-icon" },
      ...[32, 48, 96].map((size) => ({ url: `/icon-${size}.png`, sizes: `${size}x${size}`, type: "image/png" })),
    ],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
  authors: [{ name: "Optimum Assurance", url: baseUrl }],
  openGraph: {
    type: "website",
    locale: "fr_FR",
    url: baseUrl,
    siteName: "Optimum Assurance",
    title: "Assurance décennale BTP en ligne | Optimum Assurance",
    description: siteDescription,
    images: [{ url: `${baseUrl}/opengraph-image`, width: 1200, height: 630, alt: "Optimum Assurance - Assurance décennale BTP" }],
  },
  twitter: {
    card: "summary_large_image",
    title: "Assurance décennale BTP en ligne | Optimum Assurance",
    description: siteDescription,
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
