import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { Toaster } from "@/components/ui/toaster";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Roulette AI Predictor v4.0 — 19 Prediction Systems",
  description: "Advanced Roulette AI Prediction Engine with Bayesian Inference, Markov Chains, Meta-Learning, Ensemble Fusion, Entropy Filtering, and 14 more intelligent systems.",
  keywords: ["Roulette", "AI Prediction", "Bayesian", "Markov Chain", "Meta-Learning", "Ensemble", "Danger Dozen"],
  authors: [{ name: "Roulette AI Predictor" }],
  icons: {
    icon: "https://z-cdn.chatglm.cn/z-ai/static/logo.svg",
  },
  openGraph: {
    title: "Roulette AI Predictor v4.0",
    description: "19 AI Systems: Bayesian + Markov + Meta-Learning + Ensemble Fusion",
    url: "https://chat.z.ai",
    siteName: "Roulette AI Predictor",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "Roulette AI Predictor v4.0",
    description: "19 AI Systems for Roulette Prediction",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased bg-background text-foreground`}
      >
        {children}
        <Toaster />
      </body>
    </html>
  );
}
