import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: "HeadMCP",
    template: "%s | HeadMCP",
  },
  description:
    "Centralized MCP gateway to manage, discover, and route tools across multiple MCP servers with a configuration UI.",
  applicationName: "HeadMCP",
  metadataBase: new URL(process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000"),
  openGraph: {
    title: "HeadMCP",
    description:
      "Centralized MCP gateway to manage, discover, and route tools across multiple MCP servers.",
    type: "website",
  },
  robots: {
    index: true,
    follow: true,
  },
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="id">
      <body>{children}</body>
    </html>
  );
}
