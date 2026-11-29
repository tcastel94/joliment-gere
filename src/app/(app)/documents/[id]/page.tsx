// Page d'un document (maquette `Document`, direction A) : lien de retour (vers son mail pour une pièce jointe), titre et
// étiquettes (type de fichier, origine), puis deux colonnes sur grand écran : l'aperçu existant dans un fond doux (PDF
// dans un cadre, image affichée, sinon un message) et, à droite, les informations (date, origine, type, ajout),
// « Télécharger » et « Poser une question dessus » (écran Questions, champ prérempli : rien n'est posé tout seul).
// Le fichier est servi par /api/documents/<id>/fichier ; Paperless n'apparaît jamais à l'écran. Une ancienne version
// remplacée n'affiche ni aperçu ni téléchargement, seulement le lien vers la nouvelle version.
import { and, eq, sql } from "drizzle-orm";
import { Download } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Bouton } from "@/components/jg/bouton";
import { BoutonTheme } from "@/components/jg/bouton-theme";
import { Carte } from "@/components/jg/carte";
import { Etiquette } from "@/components/jg/etiquette";
import { LienRetour } from "@/components/jg/lien-retour";
import { exigerSession } from "@/lib/auth/cookie";
import { db } from "@/lib/db";
import { document, mail, pieceJointe, televersement } from "@/lib/db/schema";
import { formaterDateLongueParis } from "@/lib/dates";
import { nomExpediteur } from "@/lib/mails/expediteur";

const ORIGINES = { piece_jointe: "Pièce jointe d'un mail", drive: "Google Drive", depot: "Ajouté depuis l'appli" } as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const IMAGES = ["image/jpeg", "image/png", "image/webp"];

/** Type de fichier en un mot. */
function typeLisible(typeMime: string): string {
  if (typeMime === "application/pdf") return "PDF";
  if (typeMime.startsWith("image/")) return "Image";
  return "Fichier";
}

export default async function PageDocument({ params }: { params: Promise<{ id: string }> }) {
  await exigerSession();
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const [d] = await db.select().from(document).where(eq(document.id, id));
  if (!d) notFound();
  // Mail d'origine d'une pièce jointe (même jointure que la page du mail : pièce → téléversement → document).
  const [origine] =
    d.origine === "piece_jointe"
      ? await db
          .select({ id: mail.id, expediteur: mail.expediteur })
          .from(televersement)
          .innerJoin(pieceJointe, sql`${pieceJointe.televersementId} = ${televersement.id}::text`)
          .innerJoin(mail, eq(mail.id, pieceJointe.mailId))
          .where(and(eq(televersement.documentId, d.id), eq(televersement.origine, "piece_jointe")))
          .limit(1)
      : [];
  const src = `/api/documents/${d.id}/fichier`;
  const type = d.typeMime.toLowerCase();
  const questionPreremplie = `/questions?q=${encodeURIComponent(`À propos de « ${d.titre} » : `)}`;
  const infos: { cle: string; valeur: string }[] = [
    { cle: "Date", valeur: d.dateDocument ? formaterDateLongueParis(d.dateDocument) : "Inconnue" },
    { cle: "Origine", valeur: origine ? `Mail de ${nomExpediteur(origine.expediteur)}` : ORIGINES[d.origine] },
    { cle: "Type", valeur: typeLisible(type) },
    { cle: "Ajouté le", valeur: formaterDateLongueParis(d.creeAt) },
  ];

  const informations = (
    <Carte delai={120} className="gap-3.5 rounded-[22px] p-[22px]">
      <h2 className="text-[15px] font-extrabold">Informations</h2>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2.5 text-sm">
        {infos.map((i) => (
          <div key={i.cle} className="contents">
            <dt className="text-muted-foreground">{i.cle}</dt>
            <dd className="font-bold break-words">{i.valeur}</dd>
          </div>
        ))}
      </dl>
    </Carte>
  );

  return (
    <div className="flex flex-col gap-[18px] sm:gap-[22px]">
      <div className="jg-entree flex items-center justify-between gap-3">
        {origine ? <LienRetour href={`/mails/${origine.id}`}>Retour au mail</LienRetour> : <LienRetour href="/documents">Retour aux documents</LienRetour>}
        <BoutonTheme className="flex-none rounded-[14px] sm:size-12 sm:rounded-2xl [&_svg:not([class*='size-'])]:size-5 sm:[&_svg:not([class*='size-'])]:size-[22px]" />
      </div>

      <header className="jg-entree flex flex-col gap-2" style={{ animationDelay: "40ms" }}>
        <h1 className="text-[26px] leading-tight font-extrabold tracking-[-0.02em] break-words sm:text-[30px]">{d.titre}</h1>
        <div data-testid="etiquettes-document" className="flex flex-wrap gap-2">
          <Etiquette ton="info">{typeLisible(type)}</Etiquette>
          <Etiquette>{ORIGINES[d.origine]}</Etiquette>
        </div>
      </header>

      {d.remplacePar ? (
        <>
          <p role="status" className="rounded-2xl border border-orange/50 bg-orange/10 p-4 text-base">
            Une version plus récente de ce document existe.{" "}
            <a href={`/documents/${d.remplacePar}`} className="font-bold text-lien underline underline-offset-4">
              Ouvrir la nouvelle version
            </a>
          </p>
          <div className="max-w-xl">{informations}</div>
        </>
      ) : (
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <section
            aria-label="Aperçu du document"
            className="jg-entree flex min-w-0 justify-center rounded-[26px] bg-douce p-3 sm:p-[22px]"
            style={{ animationDelay: "80ms" }}
          >
            {type === "application/pdf" ? (
              <iframe title={`Aperçu de ${d.titre}`} src={src} className="h-[60vh] w-full rounded-[10px] bg-white lg:h-[75vh] shadow-[0_20px_40px_-24px_rgba(20,32,51,0.45)]" />
            ) : IMAGES.includes(type) ? (
              // eslint-disable-next-line @next/next/no-img-element -- fichier authentifié servi par notre API, pas d'optimisation possible
              <img
                src={src}
                alt={`Aperçu de ${d.titre}`}
                className="max-h-[75vh] w-fit max-w-full rounded-[10px] bg-white object-contain shadow-[0_20px_40px_-24px_rgba(20,32,51,0.45)]"
              />
            ) : (
              <p className="px-4 py-10 text-center text-muted-foreground">Pas d&apos;aperçu pour ce type de fichier : téléchargez-le pour l&apos;ouvrir.</p>
            )}
          </section>

          <aside className="flex min-w-0 flex-col gap-4">
            {informations}
            <div className="jg-entree flex flex-wrap gap-2.5" style={{ animationDelay: "180ms" }}>
              <Bouton asChild className="h-[50px] flex-[1_1_160px] rounded-2xl font-extrabold">
                <a href={`${src}?telecharger=1`}>
                  <Download aria-hidden="true" className="size-5" />
                  Télécharger<span className="sr-only"> le fichier</span>
                </a>
              </Bouton>
              <Bouton variante="secondaire" asChild className="h-[50px] flex-[1_1_160px] rounded-2xl font-bold">
                <Link href={questionPreremplie}>Poser une question dessus</Link>
              </Bouton>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
