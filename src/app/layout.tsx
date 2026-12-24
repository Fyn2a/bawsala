import type { Metadata } from "next";
import localFont from "next/font/local";
import type { ReactNode } from "react";

import { Footer } from "@/components/Footer";

import "./globals.css";

const serif = localFont({
  src: [
    { path: "./fonts/stix.woff2", weight: "400 700", style: "normal" },
    { path: "./fonts/stix-italic.woff2", weight: "400 700", style: "italic" },
  ],
  variable: "--font-serif",
  fallback: ["Georgia", "serif"],
  adjustFontFallback: "Times New Roman",
});

const sans = localFont({
  src: "./fonts/franklin.woff2",
  weight: "100 900",
  variable: "--font-sans",
  fallback: ["Arial", "sans-serif"],
});

export const metadata: Metadata = {
  title: { default: "Bawsala SA", template: "%s | Bawsala SA" },
  description: "AI-curated life-science intelligence radar for Saudi Arabia and MENA.",
};

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="en" className={`${serif.variable} ${sans.variable}`} data-scroll-behavior="smooth">
      <body>
        {children}
        <Footer />
      </body>
    </html>
  );
}
