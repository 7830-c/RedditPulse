import type { Metadata } from "next";
import { Geist_Mono, Outfit, Playfair_Display } from "next/font/google";
import "./globals.css";

const playfair = Playfair_Display({
  variable: "--font-playfair",
  subsets: ["latin"],
  weight: ["700", "800"],
});

const outfit = Outfit({
  variable: "--font-outfit",
  subsets: ["latin"],
  weight: ["300", "400", "500", "600"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Datrix — Agentic Data Intelligence",
  description:
    "Multi-agent pipelines that collect, cross-verify, and score every data point. Zero hallucinations, human-in-the-loop review, and instant CSV/Excel/JSON export.",
  openGraph: {
    title: "Datrix — Agentic Data Intelligence",
    description:
      "From plain-English query to verified, confidence-scored datasets in CSV, Excel, or JSON.",
    type: "website",
  },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${playfair.variable} ${outfit.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col bg-white text-[#1A1A1A]">
        {children}
      </body>
    </html>
  );
}
