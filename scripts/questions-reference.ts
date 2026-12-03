// Rejeu des questions de référence : pnpm jg:questions-reference <fichier.json> [--compte <e-mail>].
// Ollama seul répond (jamais d'appel à Anthropic). Le fichier contient des données réelles : il doit rester HORS du
// dépôt (refusé sinon, code 2). Chaque question est enregistrée comme une vraie question du compte choisi (table
// `question` et journal d'audit) : c'est voulu, et sans conséquence. Format :
// [{ "question": "...", "attendu": ["mot", ...], "source": "expéditeur, objet ou titre attendu" }]
import "dotenv/config";
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import { poserQuestion, type DiagnosticReponse } from "@/lib/assistant/moteur";
import { estDansLeDepot, noterReponse, type Verdict } from "@/lib/assistant/notation";
import { db, fermerDb } from "@/lib/db";
import { utilisateur } from "@/lib/db/schema/utilisateurs";
import { obtenirClientIa } from "@/lib/ia/ollama";

const USAGE = "Usage : pnpm jg:questions-reference <fichier.json> [--compte <e-mail>]";
const Fichier = z.array(z.object({ question: z.string().min(1), attendu: z.array(z.string()), source: z.string() })).min(1);

async function principal(): Promise<void> {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { compte: { type: "string" } } });
  const chemin = positionals[0];
  if (!chemin) {
    console.error(USAGE);
    process.exitCode = 2;
    return;
  }
  let contenu: string;
  try {
    if (estDansLeDepot(chemin)) {
      console.error("Refusé : ce fichier est dans le dépôt. Les vraies questions doivent rester hors du dépôt.");
      process.exitCode = 2;
      return;
    }
    contenu = readFileSync(chemin, "utf8");
  } catch (e) {
    console.error(`Fichier illisible : ${e instanceof Error ? e.message : String(e)}`);
    process.exitCode = 2;
    return;
  }
  let json: unknown;
  try {
    json = JSON.parse(contenu);
  } catch {
    console.error("Le fichier n'est pas du JSON valide.");
    process.exitCode = 2;
    return;
  }
  const lu = Fichier.safeParse(json);
  if (!lu.success) {
    console.error("Format invalide : attendu une liste non vide de { question, attendu[], source }.");
    process.exitCode = 2;
    return;
  }
  const questions = lu.data;

  const [compte] = values.compte
    ? await db.select().from(utilisateur).where(eq(utilisateur.email, values.compte.toLowerCase()))
    : await db.select().from(utilisateur).orderBy(asc(utilisateur.creeAt)).limit(1);
  if (!compte) throw new Error("Aucun compte trouvé (créer un compte ou vérifier --compte).");

  const ia = obtenirClientIa();
  const total: Record<Verdict, number> = { juste: 0, rien_trouve: 0, a_relire: 0 };
  let n = 0;
  for (const q of questions) {
    n += 1;
    let diag: DiagnosticReponse | undefined;
    const r = await poserQuestion(compte.id, q.question, { ia, claude: async () => null, diagnostic: (d) => (diag = d) });
    const verdict = noterReponse(r, q.attendu, q.source);
    total[verdict] += 1;
    console.log(`\n[${n}/${questions.length}] ${q.question}\n  résultat : ${r.type} -> ${verdict}`);
    if (r.type === "indisponible" || r.type === "secours_propose") console.log(`  raison : ${r.raison}`);
    if (diag) {
      const d: DiagnosticReponse = diag;
      console.log(`  diagnostic : ${d.fragments} fragment(s) ; modèle : ${d.statutModele ?? d.erreur ?? "?"} ; citations : [${(d.citations ?? []).join(", ")}] ; chiffres non justifiés : [${(d.chiffresRejetes ?? []).join(", ")}]`);
      if (d.reponseModele) console.log(`  réponse rejetée : ${d.reponseModele.replace(/\s+/g, " ")}`);
      for (const [i, src] of (d.sources ?? []).entries()) console.log(`    passage [${i + 1}] ${src}`);
    }
    if (r.type === "reponse") {
      console.log(`  réponse : ${r.texte.replace(/\s+/g, " ")}`);
      for (const s of r.sources) {
        const nom = s.source.type === "mail" ? `mail « ${s.source.objet} » de ${s.source.expediteur}` : `document « ${s.source.titre} »`;
        console.log(`  source [${s.numero}] ${nom}`);
      }
    }
  }
  console.log(`\nRésumé : ${total.juste} justes, ${total.rien_trouve} rien trouvé, ${total.a_relire} à relire (sur ${n}).`);
}

principal()
  .catch((e: unknown) => {
    console.error(`Erreur : ${e instanceof Error ? e.message : String(e)}`);
    process.exitCode = 1;
  })
  .finally(() => fermerDb());
