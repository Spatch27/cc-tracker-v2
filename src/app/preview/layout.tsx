import type { ReactNode } from "react";
import { Bricolage_Grotesque, Inter } from "next/font/google";

const bricolage = Bricolage_Grotesque({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800"],
  variable: "--font-cc-display",
  display: "swap",
});

const inter = Inter({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-cc-sans",
  display: "swap",
});

export default function PreviewLayout({
  children,
}: Readonly<{
  children: ReactNode;
}>) {
  return (
    <div className={`${bricolage.variable} ${inter.variable} font-cc-sans`}>
      {children}
    </div>
  );
}
