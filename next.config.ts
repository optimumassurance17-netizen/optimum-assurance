import type { NextConfig } from "next";
import bundleAnalyzer from "@next/bundle-analyzer";

const pdfWorker = ["./node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs"];
const withBundleAnalyzer = bundleAnalyzer({
  enabled: process.env.ANALYZE === "true",
});

const nextConfig: NextConfig = {
  poweredByHeader: false,
  serverExternalPackages: ["@react-pdf/renderer", "pdf-lib", "pdfjs-dist", "@prisma/client", "bcryptjs"],
  outputFileTracingIncludes: {
    "/api/client/attestation-nominative": pdfWorker,
    "/api/contracts/*/pdf/*": pdfWorker,
    "/api/cron/attestations-decennale-2027": pdfWorker,
    "/api/documents/*/pdf": pdfWorker,
    "/api/documents/attestations-annuelles/*": pdfWorker,
    "/api/documents/export-all-pdf": pdfWorker,
    "/api/gestion/clients/*/{attestation-decennale,reprise-passe}": pdfWorker,
    "/api/gestion/clients/*/contrats/*/activation-manuelle": pdfWorker,
    "/api/gestion/renouvellements-attestations": pdfWorker,
    "/api/gestion/documents/create": pdfWorker,
    "/api/health/attestation-layout": pdfWorker,
    "/api/mollie/webhook": pdfWorker,
    "/api/pdf/{decennale/certificate,generate}": pdfWorker,
    "/gestion/attestations-2027": pdfWorker,
  },
  experimental: {
    inlineCss: true,
    optimizePackageImports: ["qrcode.react", "next-auth/react"],
  },
  compiler: {
    removeConsole: process.env.NODE_ENV === "production" ? { exclude: ["error", "warn"] } : false,
  },
  async redirects() {
    return [
      {
        source: "/:path*",
        has: [{ type: "host", value: "optimum-assurance\\.fr" }],
        destination: "https://www.optimum-assurance.fr/:path*",
        permanent: true,
      },
      {
        source: "/sitemap",
        destination: "/sitemap.xml",
        permanent: true,
      },
      {
        source: "/sitemap/",
        destination: "/sitemap.xml",
        permanent: true,
      },
    ];
  },
  async headers() {
    return [
      ...(process.env.VERCEL_ENV === "preview" ? [{
        source: "/:path*",
        headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }],
      }] : []),
      {
        source: "/sitemap.xml",
        headers: [{ key: "Content-Type", value: "application/xml; charset=utf-8" }],
      },
      {
        source: "/robots.txt",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800",
          },
        ],
      },
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
          ...(process.env.NODE_ENV === "production"
            ? [{ key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" }]
            : []),
        ],
      },
      {
        source: "/api/whatsapp/assistance",
        headers: [{ key: "Referrer-Policy", value: "no-referrer" }],
      },
    ]
  },
};

export default withBundleAnalyzer(nextConfig);
