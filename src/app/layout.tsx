// Gabarit racine de l'application : document HTML en français et feuille de style globale.
import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Joliment Géré",
  description: "Tout est joliment géré chez nous",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="fr">
      <body>{children}</body>
    </html>
  );
}
