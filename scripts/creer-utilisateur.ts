// Création ou mise à jour d'un compte (upsert sur l'e-mail) : pnpm jg:utilisateur --email <e> --nom <n>.
// Le mot de passe est demandé deux fois, sans écho ; 12 caractères minimum.
import "dotenv/config";
import { createInterface } from "node:readline";
import { Writable } from "node:stream";
import { parseArgs } from "node:util";
import { z } from "zod";
import { hacherMotDePasse, LONGUEUR_MIN_MDP } from "@/lib/auth/motdepasse";
import { db, fermerDb } from "@/lib/db";
import { utilisateur } from "@/lib/db/schema";

const USAGE = "Usage : pnpm jg:utilisateur --email <e-mail> --nom <nom affiché>";

/** Lit deux saisies sur l'entrée standard ; en terminal, les caractères tapés ne sont pas affichés. */
async function lireDeuxMotsDePasse(): Promise<[string, string]> {
  // Sortie muette : readline y écrit l'écho des frappes, qui disparaît ainsi.
  const muet = new Writable({ write: (_morceau, _codage, suite) => suite() });
  const rl = createInterface({ input: process.stdin, output: muet, terminal: process.stdin.isTTY === true });
  rl.on("SIGINT", () => {
    rl.close();
    process.stdout.write("\nAbandon.\n");
    process.exit(130);
  });
  const lignes = rl[Symbol.asyncIterator]();
  const lire = async (invite: string): Promise<string> => {
    process.stdout.write(invite);
    const r = await lignes.next();
    process.stdout.write("\n");
    if (r.done) throw new Error("Saisie interrompue.");
    return String(r.value);
  };
  try {
    return [await lire("Mot de passe : "), await lire("Confirmez le mot de passe : ")];
  } finally {
    rl.close();
  }
}

async function principal(): Promise<void> {
  const { values } = parseArgs({ options: { email: { type: "string" }, nom: { type: "string" } } });
  const email = z.email().safeParse(values.email?.trim().toLowerCase());
  const nom = values.nom?.trim();
  if (!email.success || !nom) throw new Error(`E-mail valide et nom obligatoires.\n${USAGE}`);

  const [mdp, confirmation] = await lireDeuxMotsDePasse();
  if (mdp !== confirmation) throw new Error("Les deux mots de passe ne correspondent pas.");
  if (mdp.length < LONGUEUR_MIN_MDP) throw new Error(`Le mot de passe doit contenir au moins ${LONGUEUR_MIN_MDP} caractères.`);

  const hashMdp = await hacherMotDePasse(mdp);
  const [u] = await db
    .insert(utilisateur)
    .values({ email: email.data, nomAffiche: nom, hashMdp })
    .onConflictDoUpdate({
      target: utilisateur.email,
      // Nouveau mot de passe : le verrou éventuel est levé.
      set: { nomAffiche: nom, hashMdp, echecsConsecutifs: 0, verrouilleJusqua: null, majAt: new Date() },
    })
    .returning({ creeAt: utilisateur.creeAt, majAt: utilisateur.majAt });
  const cree = u && u.creeAt.getTime() === u.majAt.getTime();
  console.log(`Compte ${email.data} ${cree ? "créé" : "mis à jour"}.`);
}

principal()
  .catch((e: unknown) => {
    console.error(`Erreur : ${e instanceof Error ? e.message : String(e)}`);
    process.exitCode = 1;
  })
  .finally(() => fermerDb());
