import type { Metadata, Viewport } from "next";
import { JetBrains_Mono } from "next/font/google";
import localFont from "next/font/local";
import "./globals.css";
import { ThemeScript } from "@/components/shell/ThemeScript";
import { Providers } from "@/components/shell/Providers";
import { TopBar } from "@/components/shell/TopBar";
import { RelayerNotice } from "@/components/shell/RelayerNotice";
import { Footer } from "@/components/shell/Footer";
import { ScrollTop } from "@/components/shell/ScrollTop";
import { SeamRail } from "@/components/shell/SeamRail";
import { dataMode } from "@/lib/data/source";
import { SITE_DESCRIPTION, SITE_NAME, SITE_TAGLINE, SITE_URL } from "@/lib/site";

/** Mona Sans variable (wdth 75–125, wght 200–900), self-hosted with a clean tabular zero (scripts/build-font.py). */
const mona = localFont({
  src: "./fonts/MonaSans-IfOnly.woff2",
  variable: "--font-mona",
  weight: "200 900",
  style: "normal",
  display: "swap",
  preload: true,
  declarations: [{ prop: "font-stretch", value: "75% 125%" }],
});

const mono = JetBrains_Mono({
  variable: "--font-jetbrains",
  subsets: ["latin"],
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: { default: `${SITE_NAME}: ${SITE_TAGLINE}`, template: `%s | ${SITE_NAME}` },
  description: SITE_DESCRIPTION,
  applicationName: SITE_NAME,
  openGraph: {
    type: "website",
    siteName: SITE_NAME,
    title: `${SITE_NAME}: perps that only exist if it happens`,
    description: SITE_DESCRIPTION,
    url: SITE_URL,
  },
  twitter: { card: "summary_large_image", title: `${SITE_NAME}: perps that only exist if it happens`, description: SITE_DESCRIPTION },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: dark)", color: "#0c1124" },
    { media: "(prefers-color-scheme: light)", color: "#f4f6fb" },
  ],
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  const mode = dataMode();
  return (
    <html lang="en" data-theme="dark" data-scroll-behavior="smooth" suppressHydrationWarning className={`${mona.variable} ${mono.variable}`}>
      <head>
        <ThemeScript />
      </head>
      <body className="flex min-h-dvh flex-col">
        <a href="#main" className="sr-only z-[100] rounded-[10px] bg-ink px-3 py-2 text-bg focus:not-sr-only focus:fixed focus:top-2 focus:left-2">
          Skip to content
        </a>
        <Providers mode={mode}>
          <TopBar />
          <RelayerNotice />
          <main id="main" tabIndex={-1} className="flex flex-1 flex-col outline-none">
            {children}
          </main>
          <Footer />
          <SeamRail />
          <ScrollTop />
        </Providers>
      </body>
    </html>
  );
}
