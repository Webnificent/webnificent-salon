import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Webnificent – salon management software", template: "%s · Webnificent" },
  description: "Appointments, online booking, customers, staff and payments for salons. One platform, one simple subscription, no booking commission.",
  manifest: "/manifest.webmanifest",
  applicationName: "Webnificent",
  appleWebApp: { capable: true, title: "Webnificent", statusBarStyle: "default" },
};

export const viewport: Viewport = { themeColor: "#0e6b6b", width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-GB">
      <body className="min-h-screen">{children}</body>
    </html>
  );
}
