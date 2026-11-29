// Accueil : tableau de bord de la direction A (maquettes `Main` sur PC et `Telephone`), avec les vraies données du foyer.
// En-tête (date, « Bonjour <nom> », phrase d'état, bouton de thème), bandeau « Que voulez-vous savoir ? » (formulaire GET
// vers /questions?q=… : la question n'est posée qu'après « Demander » sur l'écran suivant, jamais toute seule), trois
// cartes (installation, à vérifier, connexions), arrivés récemment, dernières questions et « Bientôt ici ».
// Tout vient de `donneesAccueil` (SQL et configuration locale, aucun appel réseau). Les cartes apparaissent l'une après
// l'autre (`jg-entree` décalée) ; avec le mouvement réduit, tout s'affiche immédiatement (globals.css).
import Link from "next/link";
import { Bandeau } from "@/components/jg/bandeau";
import { BoutonTheme } from "@/components/jg/bouton-theme";
import { CarteAVerifier, CarteBientot, CarteConnexions, CarteInstallation, CarteQuestions, CarteRecents } from "@/components/accueil/cartes";
import { donneesAccueil } from "@/lib/accueil/donnees";
import { exigerSession } from "@/lib/auth/cookie";

/** Suggestions fixes et génériques (spec §5) : elles ouvrent l'écran Questions avec le champ prérempli. */
const SUGGESTIONS = [
  "Quand se termine l'assurance habitation ?",
  "Quel est notre fournisseur d'électricité ?",
  "Quels documents avons-nous pour la maison ?",
] as const;

/** Décalage d'apparition de chaque bloc (ms), comme dans la maquette. */
const DELAIS = { bandeau: 80, installation: 160, aVerifier: 220, connexions: 280, recents: 340, questions: 400, bientot: 460 };

export default async function PageAccueil() {
  const { utilisateur } = await exigerSession();
  const maintenant = new Date();
  const d = await donneesAccueil(utilisateur.id, maintenant);
  const date = d.dateDuJour.charAt(0).toUpperCase() + d.dateDuJour.slice(1);

  return (
    <div className="flex flex-col gap-[18px] sm:gap-8">
      <header className="jg-entree flex items-start justify-between gap-3 sm:gap-4">
        <div className="flex min-w-0 flex-col gap-1 sm:gap-1.5">
          <span data-testid="date-du-jour" className="text-[13px] font-semibold text-muted-foreground sm:text-[15px]">
            {date}
          </span>
          <h1 className="text-[30px] leading-[1.1] font-extrabold tracking-[-0.03em] break-words md:text-[40px]">Bonjour {utilisateur.nomAffiche}</h1>
          <p data-testid="phrase-etat" className="mt-1 text-[15px] text-muted-foreground sm:text-[17px]">
            {d.phrase}
          </p>
        </div>
        <BoutonTheme className="flex-none rounded-[14px] sm:size-12 sm:rounded-2xl [&_svg:not([class*='size-'])]:size-5 sm:[&_svg:not([class*='size-'])]:size-[22px]" />
      </header>

      <Bandeau delai={DELAIS.bandeau} className="gap-3 rounded-3xl p-[18px] sm:gap-[18px] sm:rounded-[28px] sm:p-7">
        <form action="/questions" method="get" role="search" className="flex flex-col gap-3 sm:gap-[18px]">
          <label htmlFor="q" className="text-[17px] font-bold tracking-[-0.01em] sm:text-[22px]">
            Que voulez-vous savoir ?
          </label>
          <div className="flex flex-col gap-2.5 sm:flex-row">
            <input
              id="q"
              name="q"
              type="text"
              required
              maxLength={1000}
              autoComplete="off"
              placeholder="Une question sur vos documents"
              className="h-[50px] w-full min-w-0 rounded-[14px] border-none bg-white px-4 text-base text-[#142033] outline-none placeholder:text-[#5b6678] focus-visible:ring-3 focus-visible:ring-white/70 sm:h-14 sm:flex-1 sm:rounded-2xl sm:px-5"
            />
            <button
              type="submit"
              className="h-12 flex-none rounded-[14px] bg-[#0e2a52] px-[26px] text-base font-bold text-white transition-[filter,scale] duration-150 outline-none hover:brightness-125 focus-visible:ring-3 focus-visible:ring-white/70 active:scale-[.97] sm:h-14 sm:rounded-2xl"
            >
              Demander
            </button>
          </div>
        </form>
        {/* Téléphone : une seule rangée qui défile à l'horizontale (pas de puce sur deux lignes), fondu à droite pour le
            signaler ; PC : retour à la ligne. */}
        <ul
          aria-label="Suggestions"
          className="-mx-[18px] flex gap-2 overflow-x-auto px-[18px] [mask-image:linear-gradient(to_right,black_85%,transparent)] [scrollbar-width:none] sm:mx-0 sm:[mask-image:none] sm:flex-wrap sm:overflow-visible sm:px-0"
        >
          {SUGGESTIONS.map((s) => (
            <li key={s} className="flex-none">
              {/* Fond bleu nuit translucide (et non blanc comme la maquette) : le texte blanc garde un contraste ≥ 4,5:1. */}
              <Link
                href={`/questions?q=${encodeURIComponent(s)}`}
                className="inline-flex min-h-11 items-center rounded-full border whitespace-nowrap border-white/45 bg-[#0e2a52]/20 px-4 text-sm font-semibold text-white transition-colors outline-none hover:bg-[#0e2a52]/35 focus-visible:ring-3 focus-visible:ring-white/70"
              >
                {s}
              </Link>
            </li>
          ))}
        </ul>
      </Bandeau>

      <div className="grid grid-cols-2 gap-3 sm:gap-5 xl:grid-cols-3">
        <CarteInstallation installation={d.installation} delaiMs={DELAIS.installation} />
        <CarteAVerifier aVerifier={d.aVerifier} delaiMs={DELAIS.aVerifier} />
        <CarteConnexions connexions={d.connexions} delaiMs={DELAIS.connexions} />
      </div>

      <div className="grid gap-[18px] sm:gap-5 lg:grid-cols-2">
        <CarteRecents recents={d.recents} maintenant={maintenant} delaiMs={DELAIS.recents} />
        <CarteQuestions questions={d.questions} maintenant={maintenant} delaiMs={DELAIS.questions} />
      </div>

      <CarteBientot delaiMs={DELAIS.bientot} />
    </div>
  );
}
