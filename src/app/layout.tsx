import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Hiring101 — Job Radar",
  description: "Off-campus fresher Job Radar, ATS check and application pipeline",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-full">{children}</body>
    </html>
  );
}
