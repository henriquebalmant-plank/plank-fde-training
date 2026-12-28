import type { Metadata } from "next";
import { Geist_Mono, Inter } from "next/font/google";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";

import "./globals.css";

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: {
    template: "%s | WorkBot",
    default: "WorkBot",
  },
  description:
    "WorkBot is an enterprise workflow platform for the requests, approvals and hand-offs behind daily operations.",
  applicationName: "WorkBot",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${inter.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        {/* Above the window until it has focus, and out of the flow, so it
            adds no height to any page. */}
        <a
          href="#content"
          className="absolute top-2 left-2 z-50 -translate-y-[200%] rounded-md border bg-background px-3 py-2 text-sm font-medium focus:translate-y-0"
        >
          Skip to content
        </a>
        <SiteHeader />
        <div id="content" tabIndex={-1} className="flex flex-1 flex-col">
          {children}
        </div>
        <SiteFooter />
      </body>
    </html>
  );
}
