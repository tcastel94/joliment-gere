// Gabarit racine : document HTML en français ; le thème de l'utilisateur est posé ici, côté serveur, avant tout affichage.
import type { Metadata } from "next";
import { EnregistrerSw } from "@/components/enregistrer-sw";
import { Toaster } from "@/components/ui/sonner";
import { sessionCourante } from "@/lib/auth/cookie";
import "./globals.css";

export const metadata: Metadata = {
  title: "Joliment Géré",
  description: "Tout est joliment géré chez nous",
  icons: { icon: "/icones/icone-192.png", apple: "/icones/icone-192.png" },
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // Sans session (page de connexion), le thème suit l'appareil.
  const theme = (await sessionCourante())?.utilisateur.theme ?? "systeme";
  return (
    <html lang="fr" className={theme === "sombre" ? "dark" : undefined} data-theme={theme}>
      <body>
        {children}
        <EnregistrerSw />
        <Toaster theme={theme === "sombre" ? "dark" : theme === "clair" ? "light" : "system"} />
      </body>
    </html>
  );
}
