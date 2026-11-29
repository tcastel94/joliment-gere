// Formulaire de l'écran « Questions » (direction A) : bandeau avec champ et « Demander », indicateur « Je lis vos
// documents… » pendant l'appel, puis la réponse (marqueurs [n] rendus en pastilles qui mènent à la carte de la source),
// les sources, ou la demande d'accord pour Claude, ou un message d'état. Le comportement est celui d'avant la refonte :
// seul le rendu change (garde des chiffres, accord pour Claude et plafond restent dans le moteur et les actions).
"use client";
import { Search, Sparkles, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, useState, useTransition } from "react";
import { Bandeau } from "@/components/jg/bandeau";
import { Bouton } from "@/components/jg/bouton";
import { Carte } from "@/components/jg/carte";
import type { SourceCitee } from "@/lib/assistant/moteur";
import { formaterDateParis } from "@/lib/dates";
import { demanderAClaudeAction, poserQuestionAction, refuserSecoursAction, type IssueAction } from "./actions";

const MSG_INDISPONIBLE = "Je n'ai pas pu répondre pour l'instant. Réessayez dans quelques minutes.";

/** Nom affiché de l'expéditeur : « Nom <adresse> » devient « Nom » ; sans nom, l'adresse telle quelle. */
function nomExpediteur(brut: string): string {
  const m = /^\s*"?([^"<]+?)"?\s*<[^>]*>\s*$/.exec(brut);
  return (m?.[1] ?? brut).trim();
}

/** Date de la source : le moteur la transmet en Date, mais elle peut arriver sous forme de texte ISO après sérialisation. */
function dateSource(d: Date | string | null): string {
  return d ? formaterDateParis(new Date(d)) : "";
}

/** Numéros contenus dans un marqueur : « 1 », « 1, 2 » ou « 1-3 » (la plage est développée). */
function numerosDuMarqueur(interieur: string): number[] {
  const numeros: number[] = [];
  for (const morceau of interieur.split(",")) {
    const plage = /^\s*(\d+)\s*[-–]\s*(\d+)\s*$/.exec(morceau);
    if (plage) {
      const [debut, fin] = [Number(plage[1]), Number(plage[2])];
      for (let n = debut; n <= fin && n - debut < 50; n++) numeros.push(n);
    } else if (/^\s*\d+\s*$/.test(morceau)) numeros.push(Number(morceau));
  }
  return numeros;
}

const MARQUEUR = /(\[\d+(?:\s*[,\-–]\s*\d+)*\])/;

/** Texte de la réponse : chaque marqueur [n] dont la source existe devient une petite pastille cliquable vers `#source-n`. */
function TexteReponse({ texte, numeros }: { texte: string; numeros: Set<number> }) {
  return (
    <p className="text-[17px] leading-relaxed whitespace-pre-line sm:text-[19px] sm:leading-[1.6]">
      {texte.split(MARQUEUR).map((morceau, i) => {
        if (!MARQUEUR.test(morceau)) return <Fragment key={i}>{morceau}</Fragment>;
        const liste = numerosDuMarqueur(morceau.slice(1, -1));
        if (liste.length === 0 || !liste.every((n) => numeros.has(n))) return <Fragment key={i}>{morceau}</Fragment>;
        return (
          <Fragment key={i}>
            {liste.map((n) => (
              <a
                key={`${i}-${n}`}
                href={`#source-${n}`}
                aria-label={`Source ${n}`}
                title={`Voir la source ${n}`}
                className="mx-0.5 inline-flex size-[22px] items-center justify-center rounded-[7px] bg-primary align-[2px] text-xs font-extrabold text-primary-foreground no-underline outline-none hover:brightness-110 focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                {n}
              </a>
            ))}
          </Fragment>
        );
      })}
    </p>
  );
}

function CarteSource({ s }: { s: SourceCitee }) {
  const src = s.source;
  const href = src.type === "mail" ? `/mails/${src.id}` : `/documents/${src.id}`;
  const titre = src.type === "mail" ? src.objet : src.titre;
  const origine = [src.type === "mail" ? `Mail de ${nomExpediteur(src.expediteur)}` : "Document", dateSource(src.date)].filter(Boolean).join(" · ");
  return (
    <li id={`source-${s.numero}`} className="scroll-mt-6 target:ring-2 target:ring-primary rounded-[18px]">
      <Link
        href={href}
        className="flex min-h-11 gap-3.5 rounded-[18px] bg-douce p-4 text-foreground transition-transform outline-none hover:-translate-y-0.5 focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <span className="flex size-7 flex-none items-center justify-center rounded-[9px] bg-primary text-sm font-extrabold text-primary-foreground">{s.numero}</span>
        <span className="flex min-w-0 flex-col gap-1">
          <span className="text-[15px] font-bold break-words">{titre}</span>
          <span className="text-[13px] text-muted-foreground">{origine}</span>
          {s.extrait ? <span className="text-[13px] leading-normal break-words text-muted-foreground">« {s.extrait} »</span> : null}
        </span>
      </Link>
    </li>
  );
}

export function FormulaireQuestion({ texteInitial }: { texteInitial: string }) {
  const [issue, setIssue] = useState<IssueAction | null>(null);
  const [enCours, demarrer] = useTransition();
  const router = useRouter();

  function poser(formData: FormData) {
    setIssue(null);
    demarrer(async () => {
      setIssue(await poserQuestionAction(formData).catch((): IssueAction => ({ type: "erreur" })));
      router.refresh(); // l'historique « Vos questions précédentes » montre aussitôt la nouvelle question
    });
  }

  function accord(questionId: string, oui: boolean) {
    demarrer(async () => {
      const action = oui ? demanderAClaudeAction : refuserSecoursAction;
      setIssue(await action(questionId).catch((): IssueAction => ({ type: "erreur" })));
      router.refresh();
    });
  }

  return (
    <div className="flex flex-col gap-[18px] sm:gap-7">
      <Bandeau delai={60} className="gap-3.5 rounded-3xl p-[18px] sm:rounded-[28px] sm:p-6">
        <form action={poser} className="flex flex-col gap-3.5">
          <label htmlFor="question" className="text-[17px] font-bold sm:text-[19px]">
            Votre question
          </label>
          <div className="flex flex-col gap-2.5 sm:flex-row">
            <input
              id="question"
              name="question"
              type="text"
              required
              maxLength={1000}
              autoComplete="off"
              defaultValue={texteInitial}
              className="h-[50px] w-full min-w-0 rounded-[14px] border-none bg-white px-4 text-base text-[#142033] outline-none placeholder:text-[#5b6678] focus-visible:ring-3 focus-visible:ring-white/70 sm:h-14 sm:flex-1 sm:rounded-2xl sm:px-5"
            />
            <button
              type="submit"
              disabled={enCours}
              className="h-12 flex-none rounded-[14px] bg-[#0e2a52] px-[26px] text-base font-bold text-white transition-[filter,scale] duration-150 outline-none hover:brightness-125 focus-visible:ring-3 focus-visible:ring-white/70 active:scale-[.97] disabled:opacity-60 sm:h-14 sm:rounded-2xl"
            >
              Demander
            </button>
          </div>
        </form>
      </Bandeau>

      <div aria-live="polite" className="flex flex-col gap-[18px]">
        {enCours ? (
          <Carte className="flex-row items-center gap-3.5 rounded-[22px] p-5 sm:rounded-3xl sm:p-7">
            <span aria-hidden="true" className="flex gap-1.5">
              {[0, 150, 300].map((d) => (
                <span key={d} className="jg-pulse size-2.5 rounded-full bg-primary" style={{ animationDelay: `${d}ms` }} />
              ))}
            </span>
            <span className="text-base text-muted-foreground">Je lis vos documents…</span>
          </Carte>
        ) : null}
        {!enCours && issue ? <Resultat issue={issue} accord={accord} /> : null}
      </div>
    </div>
  );
}

/** Carte de message d'état : titre fort, détail discret optionnel, icône de recherche. */
function Message({ titre, detail }: { titre: string; detail?: string }) {
  return (
    <Carte className="flex-row flex-wrap items-center gap-5 rounded-[22px] p-6 sm:rounded-3xl sm:p-8">
      <Search aria-hidden="true" className="size-14 flex-none text-primary" strokeWidth={1.6} />
      <div className="flex min-w-0 flex-[1_1_240px] flex-col gap-1.5">
        <h2 className="text-[19px] font-extrabold">{titre}</h2>
        {detail ? <p className="text-[15px] leading-relaxed text-muted-foreground">{detail}</p> : null}
      </div>
    </Carte>
  );
}

function Resultat({ issue, accord }: { issue: IssueAction; accord: (id: string, oui: boolean) => void }) {
  switch (issue.type) {
    case "reponse": {
      const numeros = new Set(issue.sources.map((s) => s.numero));
      return (
        <Carte className="gap-5 rounded-[22px] p-5 sm:rounded-3xl sm:p-7">
          <div className="flex items-center gap-2.5">
            <span aria-hidden="true" className="flex size-9 items-center justify-center rounded-xl bg-douce text-lien">
              <Sparkles className="size-5" />
            </span>
            <span className="text-sm font-bold text-muted-foreground">{issue.externe ? "Réponse de Claude" : "Réponse de l'assistant local"}</span>
          </div>
          <TexteReponse texte={issue.texte} numeros={numeros} />
          <div className="flex flex-col gap-2.5">
            <h2 className="text-sm font-extrabold tracking-[0.06em] text-muted-foreground uppercase">Sources</h2>
            <ol className="grid gap-3 sm:grid-cols-2">
              {issue.sources.map((s) => (
                <CarteSource key={s.numero} s={s} />
              ))}
            </ol>
          </div>
          {issue.externe ? <p className="text-sm text-muted-foreground">Réponse rédigée par Claude (Anthropic).</p> : null}
        </Carte>
      );
    }
    case "rien_trouve":
      return <Message titre="Je n'ai rien trouvé dans vos documents." />;
    case "secours_propose":
      return (
        <Carte className="gap-4 rounded-[22px] border-[1.5px] border-orange/60 p-5 sm:rounded-3xl sm:p-7">
          <div className="flex items-center gap-3">
            <span aria-hidden="true" className="flex size-10 flex-none items-center justify-center rounded-[14px] bg-orange/20 text-[#8a5200] dark:text-[#f5b54a]">
              <TriangleAlert className="size-[22px]" />
            </span>
            <p className="text-[17px] leading-relaxed font-bold">
              La réponse locale n&apos;est pas possible. Demander à Claude ? Les extraits concernés seront envoyés à Anthropic.
            </p>
          </div>
          <div className="flex flex-wrap gap-2.5">
            <Bouton type="button" className="h-12 rounded-[14px] px-6 text-base font-extrabold" onClick={() => accord(issue.questionId, true)}>
              Oui
            </Bouton>
            <Bouton type="button" variante="secondaire" className="h-12 rounded-[14px] px-6 text-base" onClick={() => accord(issue.questionId, false)}>
              Non
            </Bouton>
          </div>
        </Carte>
      );
    case "refus":
      return <Message titre="Je n'ai pas pu répondre." detail="Rien n'a été envoyé à Anthropic. Vous pouvez reformuler la question." />;
    case "plafond_atteint":
      return <Message titre="Le budget Claude du mois est atteint. Réessayez le mois prochain ou augmentez le plafond." />;
    case "indisponible":
      // Ollama a lu les passages mais n'y a pas trouvé de réponse sûre : ce n'est pas une panne, réessayer n'y changera rien.
      if (issue.raison === "pas_de_reponse_fiable")
        return (
          <Message
            titre="Je n'ai pas trouvé de réponse sûre dans vos documents."
            detail="Essayez une question plus précise (un nom de fournisseur, un bien, une date)."
          />
        );
      return <Message titre={MSG_INDISPONIBLE} />;
    case "erreur":
      return <Message titre={MSG_INDISPONIBLE} />;
  }
}
