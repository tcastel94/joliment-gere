// Écran « Classé par l'IA » (amendement du 09/12/2026 au Bloc 2), ouvert depuis le lien « Classé par l'IA, à relire
// (N) » de l'écran Comptes : les groupes d'opérations que l'IA locale a classés seule et qu'aucun utilisateur n'a encore
// relus. Ces opérations comptent déjà dans les totaux ; relire un groupe (valider tel quel, ou corriger la catégorie et
// le bien) en fait une règle ordinaire. La page lit les données (`groupesClassesParIa`, listes des catégories et des
// biens) et les passe à `ListeClasseParIa` ; tout est rendu côté serveur, revalidé après chaque action
// (src/app/(app)/comptes/actions.ts). L'IA ne calcule aucun chiffre : nombres et totaux viennent du SQL.
// `?tri=volume` montre les groupes les plus fournis d'abord, toutes certitudes confondues ; sans paramètre (ou avec
// une valeur inconnue), les moins sûrs d'abord. Le tri est dans l'adresse : il survit à une validation.
import { asc } from "drizzle-orm";
import { BoutonTheme } from "@/components/jg/bouton-theme";
import { EntetePage } from "@/components/jg/entete-page";
import { LienRetour } from "@/components/jg/lien-retour";
import { exigerSession } from "@/lib/auth/cookie";
import { groupesClassesParIa, type TriGroupesIa } from "@/lib/comptes/classement-ia";
import { db } from "@/lib/db";
import { bien, categorie } from "@/lib/db/schema";
import { ListeClasseParIa } from "./liste";

export default async function PageClasseParIa({ searchParams }: { searchParams: Promise<{ tri?: string | string[] }> }) {
  await exigerSession();
  const tri: TriGroupesIa = (await searchParams).tri === "volume" ? "volume" : "certitude";
  const [groupes, categories, biens] = await Promise.all([
    groupesClassesParIa(tri),
    db.select({ id: categorie.id, nom: categorie.nom }).from(categorie).orderBy(asc(categorie.nom)),
    db.select({ id: bien.id, nom: bien.nom }).from(bien).orderBy(asc(bien.nom)),
  ]);
  return (
    <div className="flex flex-col gap-5 sm:gap-[26px]">
      <div className="jg-entree flex flex-col gap-2">
        <LienRetour href="/comptes">Retour aux comptes</LienRetour>
        <EntetePage
          titre="Classé par l'IA"
          sousTitre="Ce que l'appli a classé toute seule. Un coup d'œil suffit : validez, ou corrigez la catégorie."
          actions={<BoutonTheme />}
        />
      </div>
      <ListeClasseParIa groupes={groupes} categories={categories} biens={biens} tri={tri} />
    </div>
  );
}
