// Écran « À classer » (spec Bloc 2 §9 et §10, livraison 2a), ouvert depuis le lien « À classer (N) » de l'écran
// Comptes : les opérations que les règles n'ont pas su classer, regroupées par libellé, et les virements entre comptes
// proposés. Classer un groupe classe toutes ses opérations d'un geste et crée la règle ; confirmer un virement classe
// la paire en « Transfert interne ». La page lit les données (services `groupesAClasser`, `propositionsVirements`,
// listes des catégories et des biens) et les passe à `ListeAClasser` ; tout est rendu côté serveur, revalidé après
// chaque action (src/app/(app)/comptes/actions.ts). Aucune IA : chaque chiffre vient du SQL.
import { asc } from "drizzle-orm";
import { BoutonTheme } from "@/components/jg/bouton-theme";
import { EntetePage } from "@/components/jg/entete-page";
import { LienRetour } from "@/components/jg/lien-retour";
import { exigerSession } from "@/lib/auth/cookie";
import { groupesAClasser } from "@/lib/comptes/regles";
import { propositionsVirements } from "@/lib/comptes/virements";
import { db } from "@/lib/db";
import { bien, categorie } from "@/lib/db/schema";
import { ListeAClasser } from "./liste";

export default async function PageAClasser() {
  await exigerSession();
  const [propositions, groupes, categories, biens] = await Promise.all([
    propositionsVirements(),
    groupesAClasser(),
    db.select({ id: categorie.id, nom: categorie.nom }).from(categorie).orderBy(asc(categorie.nom)),
    db.select({ id: bien.id, nom: bien.nom }).from(bien).orderBy(asc(bien.nom)),
  ]);
  return (
    <div className="flex flex-col gap-5 sm:gap-[26px]">
      <div className="jg-entree flex flex-col gap-2">
        <LienRetour href="/comptes">Retour aux comptes</LienRetour>
        <EntetePage
          titre="À classer"
          sousTitre="Les opérations que l'appli n'a pas su classer, regroupées par libellé."
          actions={<BoutonTheme />}
        />
      </div>
      <ListeAClasser propositions={propositions} groupes={groupes} categories={categories} biens={biens} />
    </div>
  );
}
