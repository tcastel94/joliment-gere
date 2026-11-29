// Formulaire de l'écran « Questions » : champ, bouton « Demander », puis réponse, sources ou demande d'accord pour Claude.
"use client";
import Link from "next/link";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { SourceCitee } from "@/lib/assistant/moteur";
import { formaterDateParis } from "@/lib/dates";
import { demanderAClaudeAction, poserQuestionAction, refuserSecoursAction, type IssueAction } from "./actions";

const MSG_INDISPONIBLE = "Je n'ai pas pu répondre pour l'instant. Réessayez dans quelques minutes.";
const MSG_PAS_DE_REPONSE_SURE =
  "Je n'ai pas trouvé de réponse sûre dans vos documents. Essayez une question plus précise (un nom de fournisseur, un bien, une date).";

/** Nom affiché de l'expéditeur : « Nom <adresse> » devient « Nom » ; sans nom, l'adresse telle quelle. */
function nomExpediteur(brut: string): string {
  const m = /^\s*"?([^"<]+?)"?\s*<[^>]*>\s*$/.exec(brut);
  return (m?.[1] ?? brut).trim();
}

/** Date de la source : le moteur la transmet en Date, mais elle peut arriver sous forme de texte ISO après sérialisation. */
function dateSource(d: Date | string | null): string {
  return d ? formaterDateParis(new Date(d)) : "";
}

function Source({ s }: { s: SourceCitee }) {
  const src = s.source;
  const href = src.type === "mail" ? `/mails/${src.id}` : `/documents/${src.id}`;
  const titre = src.type === "mail" ? src.objet : src.titre;
  const detail = [src.type === "mail" ? nomExpediteur(src.expediteur) : "", dateSource(src.date)].filter(Boolean).join(" · ");
  return (
    <li>
      <Link href={href} className="inline-flex min-h-11 flex-col justify-center text-base underline-offset-4 hover:underline">
        <span className="font-medium">{titre}</span>
        {detail ? <span className="text-sm text-muted-foreground">{detail}</span> : null}
      </Link>
    </li>
  );
}

export function FormulaireQuestion({ texteInitial }: { texteInitial: string }) {
  const [issue, setIssue] = useState<IssueAction | null>(null);
  const [enCours, demarrer] = useTransition();

  function poser(formData: FormData) {
    setIssue(null);
    demarrer(async () => {
      setIssue(await poserQuestionAction(formData).catch((): IssueAction => ({ type: "erreur" })));
    });
  }

  function accord(questionId: string, oui: boolean) {
    demarrer(async () => {
      const action = oui ? demanderAClaudeAction : refuserSecoursAction;
      setIssue(await action(questionId).catch((): IssueAction => ({ type: "erreur" })));
    });
  }

  return (
    <div className="flex flex-col gap-6">
      <form action={poser} className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <div className="flex flex-1 flex-col gap-2">
          <Label htmlFor="question" className="text-base">
            Votre question
          </Label>
          <Input id="question" name="question" required maxLength={1000} defaultValue={texteInitial} className="h-11 text-base" />
        </div>
        <Button type="submit" disabled={enCours} className="h-11 px-5 text-base">
          Demander
        </Button>
      </form>

      <div aria-live="polite" className="flex flex-col gap-4">
        {enCours ? <p className="text-base text-muted-foreground">Je cherche dans vos documents…</p> : null}
        {!enCours && issue ? <Resultat issue={issue} accord={accord} /> : null}
      </div>
    </div>
  );
}

function Resultat({ issue, accord }: { issue: IssueAction; accord: (id: string, oui: boolean) => void }) {
  switch (issue.type) {
    case "reponse":
      return (
        <section className="flex flex-col gap-3 rounded-xl border bg-card p-5 text-card-foreground">
          <p className="text-lg whitespace-pre-line">{issue.texte}</p>
          <h2 className="text-base font-semibold">Sources</h2>
          <ol className="flex list-decimal flex-col gap-1 pl-6">
            {issue.sources.map((s) => (
              <Source key={s.numero} s={s} />
            ))}
          </ol>
          {issue.externe ? <p className="text-sm text-muted-foreground">Réponse rédigée par Claude (Anthropic).</p> : null}
        </section>
      );
    case "rien_trouve":
      return <p className="text-lg">Je n&apos;ai rien trouvé dans vos documents.</p>;
    case "secours_propose":
      return (
        <section className="flex flex-col gap-3 rounded-xl border bg-card p-5">
          <p className="text-lg">
            La réponse locale n&apos;est pas possible. Demander à Claude ? Les extraits concernés seront envoyés à Anthropic.
          </p>
          <div className="flex gap-3">
            <Button type="button" className="h-11 px-6 text-base" onClick={() => accord(issue.questionId, true)}>
              Oui
            </Button>
            <Button type="button" variant="outline" className="h-11 px-6 text-base" onClick={() => accord(issue.questionId, false)}>
              Non
            </Button>
          </div>
        </section>
      );
    case "refus":
      return <p className="text-lg">Je n&apos;ai pas pu répondre.</p>;
    case "plafond_atteint":
      return <p className="text-lg">Le budget Claude du mois est atteint. Réessayez le mois prochain ou augmentez le plafond.</p>;
    case "indisponible":
      // Ollama a lu les passages mais n'y a pas trouvé de réponse sûre : ce n'est pas une panne, réessayer n'y changera rien.
      if (issue.raison === "pas_de_reponse_fiable") return <p className="text-lg">{MSG_PAS_DE_REPONSE_SURE}</p>;
      return <p className="text-lg">{MSG_INDISPONIBLE}</p>;
    case "erreur":
      return <p className="text-lg">{MSG_INDISPONIBLE}</p>;
  }
}
