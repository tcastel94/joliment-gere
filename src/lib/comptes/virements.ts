// Transferts internes (spec §9.2) : détection des paires « sortie d'un compte / entrée sur un autre » de montants
// exactement opposés, à 3 jours d'écart au plus, et confirmation explicite par l'utilisateur. Rien n'est jamais
// classé sans appel à `confirmerVirement`.
//
// Appariement déterministe : les paires candidates sont triées par écart de jours, puis par date de sortie, date
// d'entrée, identifiant de sortie et identifiant d'entrée ; affectation gloutonne, chaque opération n'est utilisée
// qu'une fois. Les opérations dont la date n'est connue qu'au mois (classeur) ne sont jamais proposées.
// Aucun libellé ni montant dans les logs ni dans le journal d'audit.
import { and, eq } from "drizzle-orm";
import { journaliser } from "@/lib/audit";
import { jourDeParis } from "@/lib/comptes/libelle";
import { poserEtAppliquerRegle } from "@/lib/comptes/regles";
import { db } from "@/lib/db";
import { categorie, compteBancaire, operation } from "@/lib/db/schema";

export type PropositionVirement = {
  sortieId: string;
  entreeId: string;
  montantCentimes: number;
  jourSortie: string;
  jourEntree: string;
  /** Libellés des comptes (pas leurs numéros). */
  compteSortie: string;
  compteEntree: string;
};

/** Écart maximal, en jours, entre la sortie et l'entrée. */
const ECART_MAX_JOURS = 3;
const MS_PAR_JOUR = 86_400_000;

/** Numéro de jour (jours écoulés depuis 1970) d'un "AAAA-MM-JJ" : la différence de deux jours est exacte. */
const numeroDeJour = (jour: string): number => Date.parse(`${jour}T00:00:00Z`) / MS_PAR_JOUR;

type Candidate = { id: string; compteId: string; compte: string; jour: string; numero: number; montant: number };

async function chargerCandidates(): Promise<Candidate[]> {
  const lignes = await db
    .select({
      id: operation.id,
      compteId: operation.compteId,
      compte: compteBancaire.libelle,
      date: operation.dateOperation,
      montant: operation.montantCentimes,
    })
    .from(operation)
    .innerJoin(compteBancaire, eq(compteBancaire.id, operation.compteId))
    .where(and(eq(operation.etat, "a_classer"), eq(operation.precisionDate, "jour")));
  return lignes
    .filter((l) => l.montant !== 0)
    .map((l) => {
      const jour = jourDeParis(l.date);
      return { id: l.id, compteId: l.compteId, compte: l.compte, jour, numero: numeroDeJour(jour), montant: l.montant };
    });
}

/** Paires sortie / entrée proposées comme transferts internes, dans l'ordre d'affectation (les plus proches d'abord). */
export async function propositionsVirements(): Promise<PropositionVirement[]> {
  const candidates = await chargerCandidates();
  const entreesParMontant = new Map<number, Candidate[]>();
  for (const c of candidates) if (c.montant > 0) entreesParMontant.set(c.montant, [...(entreesParMontant.get(c.montant) ?? []), c]);

  const paires: { sortie: Candidate; entree: Candidate; ecart: number }[] = [];
  for (const sortie of candidates) {
    if (sortie.montant >= 0) continue;
    for (const entree of entreesParMontant.get(-sortie.montant) ?? []) {
      const ecart = Math.abs(entree.numero - sortie.numero);
      if (entree.compteId !== sortie.compteId && ecart <= ECART_MAX_JOURS) paires.push({ sortie, entree, ecart });
    }
  }
  paires.sort(
    (a, b) =>
      a.ecart - b.ecart ||
      a.sortie.numero - b.sortie.numero ||
      a.entree.numero - b.entree.numero ||
      a.sortie.id.localeCompare(b.sortie.id) ||
      a.entree.id.localeCompare(b.entree.id),
  );

  const utilisees = new Set<string>();
  const propositions: PropositionVirement[] = [];
  for (const { sortie, entree } of paires) {
    if (utilisees.has(sortie.id) || utilisees.has(entree.id)) continue;
    utilisees.add(sortie.id);
    utilisees.add(entree.id);
    propositions.push({
      sortieId: sortie.id,
      entreeId: entree.id,
      montantCentimes: entree.montant,
      jourSortie: sortie.jour,
      jourEntree: entree.jour,
      compteSortie: sortie.compte,
      compteEntree: entree.compte,
    });
  }
  return propositions;
}

/**
 * Confirme un transfert interne : classe la sortie et l'entrée en « Transfert interne » (`sur`, classées à la main).
 * Avec `creerRegles`, pose une règle par côté : la sortie de ce compte-ci au libellé normalisé EXACTEMENT égal à
 * celui de la sortie confirmée, et l'entrée de l'autre compte au libellé exactement égal à celui de l'entrée confirmée
 * (libellé + sens + compte ; aucun lien entre les deux règles, aucun autre libellé n'est touché), puis l'applique aux
 * opérations `a_classer` semblables. La paire doit être valide (mêmes critères que la proposition) : sinon une erreur est levée
 * et rien n'est modifié. Une seule transaction.
 */
export async function confirmerVirement(sortieId: string, entreeId: string, creerRegles: boolean, utilisateurId: string): Promise<void> {
  const { operations, reglesCreees } = await db.transaction(async (tx) => {
    const [transfert] = await tx
      .select({ id: categorie.id })
      .from(categorie)
      .where(and(eq(categorie.nature, "transfert_interne"), eq(categorie.nom, "Transfert interne")));
    if (!transfert) throw new Error("La catégorie « Transfert interne » est introuvable.");

    const lire = async (id: string) => (await tx.select().from(operation).where(eq(operation.id, id)).for("update"))[0];
    const [sortie, entree] = [await lire(sortieId), await lire(entreeId)];
    if (!sortie || !entree) throw new Error("Opération introuvable.");
    const valide =
      sortie.etat === "a_classer" &&
      entree.etat === "a_classer" &&
      sortie.precisionDate === "jour" &&
      entree.precisionDate === "jour" &&
      sortie.montantCentimes < 0 &&
      entree.montantCentimes === -sortie.montantCentimes &&
      sortie.compteId !== entree.compteId &&
      Math.abs(numeroDeJour(jourDeParis(sortie.dateOperation)) - numeroDeJour(jourDeParis(entree.dateOperation))) <= ECART_MAX_JOURS;
    if (!valide) throw new Error("Ces deux opérations ne forment pas un transfert interne à confirmer.");

    const cible = { categorieId: transfert.id, bienId: null, creditId: null };
    for (const id of [sortieId, entreeId]) {
      await tx.update(operation).set({ ...cible, etat: "sur", classeeManuellement: true }).where(eq(operation.id, id));
    }
    let operations = 2;
    let reglesCreees = 0;
    if (creerRegles) {
      for (const [op, sens] of [[sortie, "sortie"], [entree, "entree"]] as const) {
        if (op.libelleNormalise === "") continue; // pas de règle sur un libellé vide (elle correspondrait à tout)
        const r = await poserEtAppliquerRegle(tx, { motif: op.libelleNormalise, compteId: op.compteId, sens, cible, origine: "classement" });
        if (r.regle === "creee") reglesCreees++;
        operations += r.classees;
      }
    }
    return { operations, reglesCreees };
  });
  await journaliser({ utilisateurId, action: "comptes.virement", cible: sortieId, details: { operations, reglesCreees } });
}
