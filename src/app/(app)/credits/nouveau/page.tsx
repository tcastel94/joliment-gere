// Ajout d'une fiche de crédit (spec Bloc 2 §11) : le formulaire vide (`FormulaireCredit`), à remplir avec l'écran de
// la banque ouvert à côté. Une fois enregistrée, la fiche est « à valider » et l'on arrive sur sa page.
import { asc } from "drizzle-orm";
import { BoutonTheme } from "@/components/jg/bouton-theme";
import { Carte } from "@/components/jg/carte";
import { EntetePage } from "@/components/jg/entete-page";
import { LienRetour } from "@/components/jg/lien-retour";
import { exigerSession } from "@/lib/auth/cookie";
import { db } from "@/lib/db";
import { bien } from "@/lib/db/schema";
import { FormulaireCredit } from "../formulaire-credit";

export default async function PageNouveauCredit() {
  await exigerSession();
  const biens = await db.select({ id: bien.id, nom: bien.nom }).from(bien).orderBy(asc(bien.nom));
  return (
    <div className="flex flex-col gap-5 sm:gap-[26px]">
      <div className="jg-entree flex flex-col gap-2">
        <LienRetour href="/credits">Retour aux crédits</LienRetour>
        <EntetePage titre="Ajouter un crédit" sousTitre="Recopiez l'écran de la banque : l'appli calcule l'échéancier." actions={<BoutonTheme />} />
      </div>
      <Carte delai={60}>
        <FormulaireCredit biens={biens} />
      </Carte>
    </div>
  );
}
