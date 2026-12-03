// Écran « Crédits » (spec Bloc 2 §10 et §11), ouvert depuis le lien « Crédits » de l'écran Comptes : la liste des
// fiches de crédit (nom, banque, bien, état « à valider » / « validée », capital restant dû du mois en cours à Paris)
// et le bouton « Ajouter un crédit ». Chaque fiche ouvre sa page (/credits/[id]). Le capital restant dû vient de
// l'échéancier calculé et enregistré (`listeCredits`) : capital emprunté avant la première échéance, 0 après la
// dernière. Tout est rendu côté serveur ; aucune IA.
import { TZDate } from "@date-fns/tz";
import { format } from "date-fns";
import { fr } from "date-fns/locale";
import { ChevronRight, Plus } from "lucide-react";
import Link from "next/link";
import { Bouton } from "@/components/jg/bouton";
import { BoutonTheme } from "@/components/jg/bouton-theme";
import { Carte } from "@/components/jg/carte";
import { EntetePage } from "@/components/jg/entete-page";
import { EtatVide } from "@/components/jg/etat-vide";
import { Etiquette } from "@/components/jg/etiquette";
import { LienRetour } from "@/components/jg/lien-retour";
import { exigerSession } from "@/lib/auth/cookie";
import { listeCredits } from "@/lib/credits/service";
import { ZONE_PARIS } from "@/lib/dates";
import { formaterEuros } from "@/lib/montants";

export default async function PageCredits() {
  await exigerSession();
  const maintenant = new TZDate(new Date(), ZONE_PARIS);
  const credits = await listeCredits(format(maintenant, "yyyy-MM"));
  const moisCourant = format(maintenant, "LLLL yyyy", { locale: fr });

  return (
    <div className="flex flex-col gap-5 sm:gap-[26px]">
      <div className="jg-entree flex flex-col gap-2">
        <LienRetour href="/comptes">Retour aux comptes</LienRetour>
        <EntetePage
          titre="Crédits"
          sousTitre="Une fiche par prêt : l'appli en calcule l'échéancier."
          actions={
            <>
              <Bouton asChild>
                <Link href="/credits/nouveau">
                  <Plus aria-hidden="true" />
                  Ajouter un crédit
                </Link>
              </Bouton>
              <BoutonTheme />
            </>
          }
        />
      </div>

      {credits.length === 0 ? (
        <Carte>
          <EtatVide titre="Aucun crédit pour l'instant." texte="Ajoutez une fiche par prêt, avec l'écran de la banque ouvert à côté." />
        </Carte>
      ) : (
        <ul className="grid grid-cols-1 gap-3 min-[900px]:grid-cols-2">
          {credits.map((c, n) => (
            <li key={c.id} data-testid="credit" className="jg-entree" style={{ animationDelay: `${Math.min(n, 8) * 40}ms` }}>
              <Link
                href={`/credits/${c.id}`}
                className="flex min-h-11 items-center gap-3 rounded-[22px] bg-card p-5 text-card-foreground shadow-carte outline-hidden hover:bg-douce focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                <span className="flex min-w-0 flex-1 flex-col gap-1.5">
                  <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="text-[17px] font-extrabold break-words">{c.libelle}</span>
                    {c.etat === "valide" ? <Etiquette ton="ok">validée</Etiquette> : <Etiquette ton="attention">à valider</Etiquette>}
                  </span>
                  <span className="text-[13px] break-words text-muted-foreground">
                    {[c.banque, c.bien ?? "Aucun bien"].filter((t) => t !== "").join(" · ")}
                  </span>
                  <span className="text-[15px]">
                    Capital restant dû en {moisCourant} :{" "}
                    <span data-testid="restant-du" className="font-extrabold whitespace-nowrap tabular-nums">
                      {formaterEuros(c.restantDuCentimes)}
                    </span>
                  </span>
                </span>
                <ChevronRight aria-hidden="true" className="size-[18px] flex-none text-muted-foreground" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
