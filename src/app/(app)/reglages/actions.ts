"use server";
// Action serveur des réglages : choix du thème (clair, sombre ou comme l'appareil), propre à chaque utilisateur.
import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { journaliser } from "@/lib/audit";
import { exigerSession } from "@/lib/auth/cookie";
import { db } from "@/lib/db";
import { utilisateur } from "@/lib/db/schema";

const SchemaTheme = z.enum(["clair", "sombre", "systeme"]);

export async function modifierTheme(theme: "clair" | "sombre" | "systeme"): Promise<void> {
  const { utilisateur: moi } = await exigerSession();
  // La valeur vient du navigateur : on la revalide côté serveur.
  const valide = SchemaTheme.parse(theme);
  await db.update(utilisateur).set({ theme: valide, majAt: new Date() }).where(eq(utilisateur.id, moi.id));
  await journaliser({ utilisateurId: moi.id, action: "theme.modifie", details: { theme: valide } });
  // Le gabarit racine relit le thème : tout est rafraîchi.
  revalidatePath("/", "layout");
}
