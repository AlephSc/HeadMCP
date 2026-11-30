import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: "HeadMCP — MCP Gateway & Control Plane",
    template: "%s | HeadMCP",
  },
  description:
    "HeadMCP menggabungkan banyak MCP server menjadi satu endpoint dengan UI konfigurasi, tool discovery, kontrol dua arah, dan audit log.",
  applicationName: "HeadMCP",
  metadataBase: new URL(process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000"),
  keywords: ["MCP", "Model Context Protocol", "gateway", "aggregator", "IoT", "AI tools"],
  alternates: { canonical: "/" },
  openGraph: {
    title: "HeadMCP — MCP Gateway & Control Plane",
    description:
      "Satu endpoint MCP untuk semua upstream: registrasi server, discovery tool, kontrol dua arah, dan audit log real-time.",
    type: "website",
    url: "/",
    siteName: "HeadMCP",
  },
  twitter: {
    card: "summary_large_image",
    title: "HeadMCP — MCP Gateway & Control Plane",
    description:
      "Satu endpoint MCP untuk semua upstream: discovery tool, kontrol dua arah, audit log real-time.",
  },
  robots: { index: true, follow: true },
};

export const viewport: Viewport = {
  themeColor: "#0f766e",
  width: "device-width",
  initialScale: 1,
};

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  const appUrl = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";

  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: "HeadMCP",
    applicationCategory: "DeveloperApplication",
    operatingSystem: "Web",
    description:
      "Centralized MCP gateway that aggregates multiple MCP servers behind one endpoint with a configuration UI.",
    url: appUrl,
    offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
    softwareVersion: "0.2.0",
  };

  return (
    <html lang="id">
      <body>
        {children}
        <script
          type="application/ld+json"
          nonce={nonce}
          dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
        />
      </body>
    </html>
  );
}
