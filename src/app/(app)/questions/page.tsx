// Écran « Questions » : on pose une question en français, l'assistant répond à partir des mails et documents du foyer.
// Le champ est seulement PRÉREMPLI quand on arrive depuis l'accueil (?q=…) : la question n'est jamais posée toute seule,
// pour ne pas la reposer à chaque rafraîchissement ou retour en arrière. Il reste un geste : « Demander ».
import { exigerSession } from "@/lib/auth/cookie";
import { etatConsommation } from "@/lib/assistant/moteur";
import { FormulaireQuestion } from "./formulaire-question";

export default async function PageQuestions({ searchParams }: { searchParams: Promise<{ q?: string | string[] }> }) {
  await exigerSession();
  const { q } = await searchParams;
  const initiale = (typeof q === "string" ? q : "").slice(0, 1000);
  const { alerte } = await etatConsommation();
  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-semibold">Questions</h1>
      {alerte ? (
        <p role="status" className="rounded-xl border border-amber-500/50 bg-amber-500/10 p-4 text-base">
          Budget Claude du mois utilisé à 80 %
        </p>
      ) : null}
      <FormulaireQuestion texteInitial={initiale} />
    </div>
  );
}
