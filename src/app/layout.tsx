import type { Metadata, Viewport } from "next";
import "./globals.css";
import { ClientErrorReporter } from "@/components/ClientErrorReporter";

export const metadata: Metadata = { title: "Game Palace", description: "Private guest and house management for the Game Palace." };
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#4a2f1d" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <ClientErrorReporter />
        {children}
      </body>
    </html>
  );
}
