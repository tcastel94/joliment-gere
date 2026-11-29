// Réglages (direction A) : apparence (thème propre à chaque utilisateur), assistant (secours Claude + budget du mois)
// et « Mes appareils » (sessions ouvertes, « cet appareil » repéré) avec les deux déconnexions.
// Pas de bouton de thème dans l'en-tête : le choix se fait dans la carte « Apparence ».
import { eq } from "drizzle-orm";
import { Monitor, Smartphone } from "lucide-react";
import { Bouton } from "@/components/jg/bouton";
import { Carte } from "@/components/jg/carte";
import { EntetePage } from "@/components/jg/entete-page";
import { SecoursClaude, type BudgetClaude } from "@/components/secours-claude";
import { SelecteurTheme } from "@/components/selecteur-theme";
import { dureeRelative } from "@/lib/accueil/donnees";
import { etatConsommation } from "@/lib/assistant/moteur";
import { actionDeconnexion, actionDeconnexionPartout } from "@/lib/auth/actions";
import { exigerSession } from "@/lib/auth/cookie";
import { listerSessions } from "@/lib/auth/sessions";
import { db } from "@/lib/db";
import { utilisateur as tableUtilisateur } from "@/lib/db/schema";

/** Budget du mois en dollars ; sans configuration lisible, on n'affiche simplement pas la ligne. */
async function budgetDuMois(): Promise<BudgetClaude | undefined> {
  try {
    const { coutMicrodollars, plafond } = await etatConsommation();
    return { depenseDollars: coutMicrodollars / 1_000_000, plafondDollars: plafond / 1_000_000 };
  } catch {
    // Une seule ligne, sans montant ni identité.
    console.error("reglages : budget Claude du mois indisponible");
    return undefined;
  }
}

export default async function PageReglages() {
  const { utilisateur, session } = await exigerSession();
  const maintenant = new Date();
  // Le réglage du secours n'est pas dans l'utilisateur de session : on le relit en base.
  const [[reglage], budget, appareils] = await Promise.all([
    db.select({ auto: tableUtilisateur.secoursClaudeAuto }).from(tableUtilisateur).where(eq(tableUtilisateur.id, utilisateur.id)),
    budgetDuMois(),
    listerSessions(utilisateur.id, session.id),
  ]);
  const theme = utilisateur.theme as "clair" | "sombre" | "systeme";
  return (
    <div className="flex max-w-[860px] flex-col gap-[22px]">
      <div className="jg-entree">
        <EntetePage titre="Réglages" sousTitre={`Ces réglages ne concernent que vous, ${utilisateur.nomAffiche}.`} />
      </div>
      <Carte titre="Apparence" delai={60}>
        <SelecteurTheme themeInitial={theme} />
      </Carte>
      <Carte titre="Assistant" delai={120}>
        <SecoursClaude actifInitial={reglage?.auto ?? false} budget={budget} />
      </Carte>
      <Carte titre="Mes appareils" delai={180} className="gap-3.5">
        <ul className="flex flex-col gap-3.5">
          {appareils.map((a) => {
            const Icone = /iPhone|iPad|Android/i.test(a.appareil) ? Smartphone : Monitor;
            return (
              <li key={`${a.appareil}|${a.derniereActiviteAt.getTime()}`} className="flex items-center gap-3.5">
                <span aria-hidden="true" className="flex size-[42px] flex-none items-center justify-center rounded-[14px] bg-douce text-lien">
                  <Icone className="size-5" />
                </span>
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="text-[15px] font-bold">{a.appareil}</span>
                  <span className="text-[13px] text-muted-foreground">
                    {a.courante ? "Connecté · cet appareil" : "Connecté"} · utilisé {dureeRelative(a.derniereActiviteAt, maintenant)}
                  </span>
                </span>
              </li>
            );
          })}
        </ul>
        <div className="flex flex-col gap-3 sm:flex-row">
          <form action={actionDeconnexion}>
            <Bouton type="submit" variante="secondaire" className="w-full">
              Se déconnecter
            </Bouton>
          </form>
          <form action={actionDeconnexionPartout}>
            <Bouton type="submit" variante="secondaire" className="w-full">
              Se déconnecter de tous les appareils
            </Bouton>
          </form>
        </div>
      </Carte>
    </div>
  );
}
