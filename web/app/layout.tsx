import type { Metadata, Viewport } from "next";
import { ViewTransition } from "react";
import { Hanken_Grotesk, Azeret_Mono } from "next/font/google";
import { Header } from "@/components/Header";
import { Footer } from "@/components/Footer";
import { Live } from "@/components/Live";
import { Motion } from "@/components/Motion";
import { WalletProvider } from "@/components/Wallet";
import { getBoard, getContracts } from "@/lib/data";
import { SITE } from "@/lib/site";
import "./globals.css";

const sans = Hanken_Grotesk({ subsets: ["latin"], style: ["normal", "italic"], variable: "--font-sans", display: "swap" });
const mono = Azeret_Mono({ subsets: ["latin"], weight: ["300", "400", "500"], variable: "--font-mono", display: "swap" });

const TITLE = `${SITE.name}. ${SITE.line}`;
const OG = `${SITE.url}/og.png`;

export const metadata: Metadata = {
  title: { default: TITLE, template: `%s | ${SITE.name}` },
  description: SITE.description,
  applicationName: SITE.name,
  openGraph: { type: "website", siteName: SITE.name, title: TITLE, description: SITE.description, url: SITE.url, images: [{ url: OG, width: 1200, height: 630, alt: `${SITE.name}. ${SITE.line}` }] },
  twitter: { card: "summary_large_image", title: TITLE, description: SITE.description, images: [OG] },
  icons: { icon: [{ url: "/favicon.ico", sizes: "any" }, { url: "/icon-32.png", type: "image/png", sizes: "32x32" }, { url: "/icon-512.png", type: "image/png", sizes: "512x512" }], apple: [{ url: "/apple-touch-icon.png", sizes: "180x180" }] },
};

export const viewport: Viewport = {
  themeColor: [{ media: "(prefers-color-scheme: dark)", color: "#1c1d1f" }, { media: "(prefers-color-scheme: light)", color: "#eaeceb" }],
  width: "device-width",
  initialScale: 1,
};

// Stamps the saved edition before the first paint, so the page never flashes the other one. Night is the default.
const THEME = `(function(){var d=document.documentElement,t='dark';try{var s=localStorage.getItem('annum-theme');if(s==='light'||s==='dark')t=s}catch(e){}d.setAttribute('data-theme',t);d.classList.add('js')})();`;

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const [board, contracts] = await Promise.all([getBoard(), getContracts()]);
  return (
    <html lang="en" data-theme="dark" className={`${sans.variable} ${mono.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME }} />
      </head>
      <body>
        <a className="skip" href="#main">Skip to content</a>
        <Live initial={board} deployed={contracts.deployed}>
          <WalletProvider>
            <Header />
            <ViewTransition default="page-fade">{children}</ViewTransition>
            <Footer />
          </WalletProvider>
        </Live>
        <Motion />
      </body>
    </html>
  );
}
