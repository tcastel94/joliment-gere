// Écran « Questions » (direction A) : on pose une question en français, l'assistant répond à partir des mails et documents du foyer.
// Le champ est seulement PRÉREMPLI quand on arrive depuis l'accueil (?q=…) : la question n'est jamais posée toute seule,
// pour ne pas la reposer à chaque rafraîchissement ou retour en arrière. Il reste un geste : « Demander ».
// Sous le formulaire : « Vos questions précédentes », les 10 dernières du foyer (texte, quand, qui) ; toucher l'une d'elles
// la remet dans le champ. Aucune réponse n'est relue ici : les chiffres affichés viennent toujours du moteur et de sa garde.
import { desc, eq } from "drizzle-orm";
import { MessageCircle } from "lucide-react";
import Link from "next/link";
import { BoutonTheme } from "@/components/jg/bouton-theme";
import { EntetePage } from "@/components/jg/entete-page";
import { dureeRelative } from "@/lib/accueil/donnees";
import { etatConsommation } from "@/lib/assistant/moteur";
import { exigerSession } from "@/lib/auth/cookie";
import { db } from "@/lib/db";
import { question, utilisateur } from "@/lib/db/schema";
import { FormulaireQuestion } from "./formulaire-question";

export default async function PageQuestions({ searchParams }: { searchParams: Promise<{ q?: string | string[] }> }) {
  await exigerSession();
  const { q } = await searchParams;
  const initiale = (typeof q === "string" ? q : "").slice(0, 1000);
  const maintenant = new Date();
  const [{ alerte }, historique] = await Promise.all([
    etatConsommation(),
    db
      .select({ id: question.id, texte: question.texte, qui: utilisateur.nomAffiche, poseeLe: question.creeAt })
      .from(question)
      .innerJoin(utilisateur, eq(utilisateur.id, question.utilisateurId))
      .orderBy(desc(question.creeAt), desc(question.id))
      .limit(10),
  ]);
  return (
    <div className="flex flex-col gap-[18px] sm:gap-7">
      <div className="jg-entree">
        <EntetePage
          titre="Questions"
          sousTitre="L'assistant cherche dans vos mails et documents, et vous montre toujours d'où vient sa réponse."
          actions={<BoutonTheme className="flex-none rounded-[14px] sm:size-12 sm:rounded-2xl [&_svg:not([class*='size-'])]:size-5 sm:[&_svg:not([class*='size-'])]:size-[22px]" />}
        />
      </div>
      {alerte ? (
        <p role="status" className="rounded-2xl border border-orange/50 bg-orange/10 p-4 text-base">
          Budget Claude du mois utilisé à 80 %
        </p>
      ) : null}
      {/* key : un nouveau ?q= (clic dans l'historique) remonte le formulaire, donc remplit le champ et efface l'ancien résultat. */}
      <FormulaireQuestion key={initiale} texteInitial={initiale} />

      <section aria-labelledby="titre-historique" className="jg-entree flex flex-col gap-3" style={{ animationDelay: "160ms" }}>
        <h2 id="titre-historique" className="text-lg font-extrabold">
          Vos questions précédentes
        </h2>
        {historique.length === 0 ? (
          <p className="text-muted-foreground">Aucune question pour l&apos;instant.</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {historique.map((h) => (
              <li key={h.id}>
                <Link
                  href={`/questions?q=${encodeURIComponent(h.texte)}`}
                  className="flex min-h-11 items-center gap-3.5 rounded-[18px] bg-card px-[18px] py-4 text-foreground shadow-carte transition-transform outline-none hover:-translate-y-0.5 focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  <MessageCircle aria-hidden="true" className="size-5 flex-none text-lien" />
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="text-[15px] font-bold break-words">{h.texte}</span>
                    <span className="text-[13px] text-muted-foreground">
                      {dureeRelative(h.poseeLe, maintenant)} · {h.qui}
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
