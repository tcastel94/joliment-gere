// Enregistrement d'un secret applicatif chiffré : pnpm jg:secret <nom> (valeur lue sur l'entrée standard, sans écho,
// ou depuis un tube). Refuse un nom inconnu (code 2) et une valeur vide ; ne jamais afficher la valeur.
import "dotenv/config";
import { createInterface } from "node:readline";
import { Writable } from "node:stream";
import { analyserCompteService, NOMS_SECRETS, type NomSecret } from "@/lib/connecteurs/config";
import { fermerDb } from "@/lib/db";
import { enregistrerSecret } from "@/lib/secrets";

/** Lit la valeur (une ligne en terminal ; tout le flux depuis un tube, utile pour un JSON multiligne). */
async function lireValeur(): Promise<string> {
  if (process.stdin.isTTY) {
    const muet = new Writable({ write: (_m, _c, suite) => suite() });
    const rl = createInterface({ input: process.stdin, output: muet, terminal: true });
    rl.on("SIGINT", () => {
      rl.close();
      process.stdout.write("\nAbandon.\n");
      process.exit(130);
    });
    process.stdout.write("Valeur (non affichée) : ");
    try {
      const r = await rl[Symbol.asyncIterator]().next();
      process.stdout.write("\n");
      return r.done ? "" : String(r.value);
    } finally {
      rl.close();
    }
  }
  const morceaux: Buffer[] = [];
  for await (const m of process.stdin) morceaux.push(Buffer.from(m as Buffer));
  return Buffer.concat(morceaux).toString("utf8");
}

async function principal(): Promise<void> {
  const nom = process.argv[2];
  if (!nom || !(NOMS_SECRETS as readonly string[]).includes(nom)) {
    console.error(`Nom de secret inconnu. Usage : pnpm jg:secret <nom>\nNoms acceptés : ${NOMS_SECRETS.join(", ")}`);
    process.exitCode = 2;
    return;
  }
  const valeur = (await lireValeur()).trim();
  if (!valeur) throw new Error("La valeur est vide.");
  if ((nom as NomSecret) === "drive.compte_service") analyserCompteService(valeur);
  await enregistrerSecret(nom, valeur);
  console.log(`Secret « ${nom} » enregistré.`);
}

principal()
  .catch((e: unknown) => {
    console.error(`Erreur : ${e instanceof Error ? e.message : String(e)}`);
    process.exitCode = 1;
  })
  .finally(() => fermerDb());
