import type { Metadata } from "next";
import { Inter } from "next/font/google";
import "./globals.css";

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
});

const title = "WorkBot | One tracked workflow for your team";
const description =
  "WorkBot turns your team's requests, policies and approvals into one tracked workflow.";

export const metadata: Metadata = {
  title,
  description,
  openGraph: { siteName: "WorkBot", type: "website", title, description },
  // Next.js takes the card's title and description from openGraph.
  twitter: { card: "summary" },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${inter.variable} h-full antialiased`}>
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
