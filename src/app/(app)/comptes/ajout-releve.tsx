// Bouton « Ajouter un relevé » de l'écran Comptes (client) : un <label> stylé en bouton, lié à un champ fichier masqué
// qui accepte plusieurs fichiers. Les fichiers partent un par un, dans l'ordre ; chacun reçoit un compte rendu en
// français courant (« Compte « Compte joint », relevé du 01/03/2024 au 31/03/2024 : 42 opérations ajoutées, 12 déjà
// connues, 30 à classer. Solde vérifié. »).
// Deux issues demandent une réponse avant de passer au fichier suivant :
//  - compte inconnu : « À quel compte appartient ce relevé (numéro finissant par 1234) ? », avec les comptes encore sans
//    numéro et ouverts, et « Nouveau compte » (banque, nom, titulaire, type) ; si le fichier contient des opérations
//    d'avant 2024 et qu'il reste des comptes du classeur sans numéro, une phrase le signale avant « Nouveau compte »
//    (sinon ces mois seraient comptés deux fois) ; le même fichier repart avec la réponse ;
//  - écart de solde : le message du service, « Annuler » (rien n'est importé) ou « Importer quand même » (le même
//    fichier repart avec `accepterEcart`).
// Un fichier de plus de `tailleMax` octets est refusé ici sans être envoyé (l'action le refuse aussi). Les comptes
// rendus sont dans une zone annoncée aux lecteurs d'écran ; l'écran est rafraîchi une fois la file terminée.
"use client";
import { Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Bouton } from "@/components/jg/bouton";
import type { IssueImport } from "@/lib/comptes/import-ofx";
import { cn } from "@/lib/utils";
import { importerReleveAction } from "./actions";

/** Compte encore sans numéro et ouvert ; `classeur` : il porte des opérations du classeur. */
export type CompteSansNumero = { id: string; libelle: string; banque: string; classeur: boolean };

/** Réponse à la question du compte : un compte existant, ou un nouveau compte décrit par ses champs. */
type Reponse = { compteId: string } | { banque: string; libelle: string; titulaire: string; type: string };
type Options = { reponse?: Reponse; accepterEcart?: boolean };
type Rapport = { nom: string; texte: string; ok: boolean };
type Attente = {
  fichiers: File[];
  indice: number;
  options: Options;
  question: { type: "compte"; finNumero: string; avantBascule: boolean } | { type: "ecart"; message: string };
};

const MSG_GENERIQUE = "Le relevé n'a pas pu être importé. Réessayez dans quelques instants.";
const NOUVEAU = "nouveau";

const pluriel = (n: number, un: string, plusieurs: string) => `${n.toLocaleString("fr-FR")} ${n > 1 ? plusieurs : un}`;

/** "2024-03-01" (jour de Paris) → "01/03/2024". */
const jourFrancais = (jour: string) => `${jour.slice(8, 10)}/${jour.slice(5, 7)}/${jour.slice(0, 4)}`;

/**
 * Compte rendu d'un relevé importé, en français courant : le compte auquel le fichier a été rattaché (une erreur de
 * rattachement se voit aussitôt), la période couverte, les compteurs, puis le résultat du contrôle des soldes.
 */
export function texteImporte(r: Extract<IssueImport, { etat: "importe" }>): string {
  const morceaux = [
    pluriel(r.ajoutees, "opération ajoutée", "opérations ajoutées"),
    pluriel(r.dejaConnues, "déjà connue", "déjà connues"),
    ...(r.ecartees > 0 ? [pluriel(r.ecartees, "déjà dans le classeur", "déjà dans le classeur")] : []),
    `${r.aClasser.toLocaleString("fr-FR")} à classer`,
  ];
  const controle = {
    ok: "Solde vérifié.",
    premier_import: "Premier relevé de ce compte : solde enregistré.",
    non_controle:
      r.typeSolde === "disponible"
        ? "Solde non vérifié : cette banque ne donne que le solde disponible, qui peut différer du solde réel."
        : "Solde non vérifié : le relevé n'indique pas de solde.",
    ecart_accepte: "Importé avec un écart de solde signalé.",
  }[r.controle];
  return `Compte « ${r.compte} », relevé du ${jourFrancais(r.debut)} au ${jourFrancais(r.fin)} : ${morceaux.join(", ")}. ${controle}`;
}

export function AjoutReleve({ comptes, tailleMax }: { comptes: CompteSansNumero[]; tailleMax: number }) {
  const router = useRouter();
  const champ = useRef<HTMLInputElement>(null);
  const [rapports, setRapports] = useState<Rapport[]>([]);
  const [attente, setAttente] = useState<Attente | null>(null);
  const [occupe, setOccupe] = useState(false);

  const ajouter = (r: Rapport) => setRapports((liste) => [...liste, r]);

  /** Traite les fichiers à partir de `indice` ; `options` ne vaut que pour le premier d'entre eux. */
  async function traiter(fichiers: File[], indice: number, options: Options = {}) {
    setOccupe(true);
    setAttente(null);
    for (let i = indice; i < fichiers.length; i++) {
      const fichier = fichiers[i]!;
      const opts = i === indice ? options : {};
      if (fichier.size > tailleMax) {
        ajouter({ nom: fichier.name, texte: `Ce fichier est trop lourd (${(tailleMax / (1024 * 1024)).toLocaleString("fr-FR")} Mo au plus).`, ok: false });
        continue;
      }
      const donnees = new FormData();
      donnees.set("fichier", fichier);
      if (opts.reponse) for (const [cle, valeur] of Object.entries(opts.reponse)) donnees.set(cle, valeur);
      if (opts.accepterEcart) donnees.set("accepterEcart", "1");
      const issue: IssueImport = await importerReleveAction(donnees).catch(() => ({ etat: "refuse", message: MSG_GENERIQUE }));
      if (issue.etat === "compte_inconnu" || issue.etat === "ecart") {
        setAttente({
          fichiers,
          indice: i,
          options: opts,
          question:
            issue.etat === "ecart"
              ? { type: "ecart", message: issue.message }
              : { type: "compte", finNumero: issue.finNumero, avantBascule: issue.avantBascule },
        });
        setOccupe(false);
        return;
      }
      ajouter(issue.etat === "importe" ? { nom: fichier.name, texte: texteImporte(issue), ok: true } : { nom: fichier.name, texte: issue.message, ok: false });
    }
    setOccupe(false);
    router.refresh();
  }

  function choisis(e: React.ChangeEvent<HTMLInputElement>) {
    const fichiers = Array.from(e.target.files ?? []);
    if (champ.current) champ.current.value = "";
    if (fichiers.length === 0) return;
    setRapports([]);
    void traiter(fichiers, 0);
  }

  /** « Annuler » : le fichier en attente n'est pas importé, la file continue. */
  function annuler() {
    if (!attente) return;
    ajouter({ nom: attente.fichiers[attente.indice]!.name, texte: "Relevé non importé.", ok: false });
    void traiter(attente.fichiers, attente.indice + 1);
  }

  function repondreCompte(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!attente) return;
    const f = new FormData(e.currentTarget);
    const choix = String(f.get("choix") ?? "");
    const reponse: Reponse =
      choix === NOUVEAU
        ? { banque: String(f.get("banque") ?? ""), libelle: String(f.get("libelle") ?? ""), titulaire: String(f.get("titulaire") ?? ""), type: String(f.get("type") ?? "") }
        : { compteId: choix };
    void traiter(attente.fichiers, attente.indice, { ...attente.options, reponse });
  }

  const enAttenteDe = attente ? attente.fichiers[attente.indice]!.name : null;

  return (
    <div className="flex flex-col gap-3 sm:items-end">
      <label
        className={cn(
          "inline-flex h-11 w-fit cursor-pointer items-center gap-2.5 rounded-[14px] bg-primary px-5 text-[15px] font-extrabold text-primary-foreground transition-[filter,scale] duration-150 hover:brightness-105 focus-within:ring-3 focus-within:ring-ring/50 active:scale-[.97] sm:h-12 sm:rounded-2xl",
          (occupe || attente) && "pointer-events-none opacity-60",
        )}
      >
        <Plus aria-hidden="true" className="size-5" strokeWidth={2.2} />
        {occupe ? "Import en cours…" : "Ajouter un relevé"}
        <input ref={champ} type="file" name="fichier" multiple onChange={choisis} disabled={occupe || attente !== null} className="sr-only" />
      </label>

      {attente ? (
        <div className="flex w-[min(26rem,calc(100vw-2.5rem))] flex-col gap-3 rounded-3xl bg-card p-5 text-card-foreground shadow-carte">
          <p className="text-[13px] break-words text-muted-foreground">{enAttenteDe}</p>
          {attente.question.type === "ecart" ? (
            <>
              <p className="text-[15px]">{attente.question.message}</p>
              <div className="flex flex-wrap gap-2.5">
                <Bouton variante="secondaire" type="button" onClick={annuler}>
                  Annuler
                </Bouton>
                <Bouton type="button" onClick={() => void traiter(attente.fichiers, attente.indice, { ...attente.options, accepterEcart: true })}>
                  Importer quand même
                </Bouton>
              </div>
            </>
          ) : (
            <QuestionCompte
              finNumero={attente.question.finNumero}
              avantBascule={attente.question.avantBascule}
              comptes={comptes}
              onSubmit={repondreCompte}
              onAnnuler={annuler}
            />
          )}
        </div>
      ) : null}

      <div data-testid="comptes-rendus" role="status" className="max-w-[26rem] text-sm sm:text-right">
        {rapports.length > 0 ? (
          <ul className="flex flex-col gap-1.5">
            {rapports.map((r, i) => (
              <li key={i} className={cn("break-words", !r.ok && "text-destructive")}>
                <span className="font-bold">{r.nom}</span> : {r.texte}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </div>
  );
}

const CLASSE_CHAMP = "min-h-11 w-full rounded-xl border border-input bg-card px-3 text-[15px] text-foreground outline-hidden focus-visible:ring-3 focus-visible:ring-ring/50";

/** Avertissement affiché avant « Nouveau compte » (revue finale I-3). */
const AVERTISSEMENT_CLASSEUR =
  "Ce relevé contient des opérations d'avant 2024 : s'il s'agit d'un compte du classeur, choisissez-le ci-dessus, " +
  "sinon ces mois seraient comptés deux fois.";

/**
 * Question « À quel compte appartient ce relevé ? » : comptes encore sans numéro (ouverts), ou nouveau compte. Quand
 * le fichier contient des opérations d'avant 2024 et qu'il reste des comptes du classeur sans numéro, une phrase
 * prévient, avant « Nouveau compte », que ce choix compterait ces mois deux fois.
 */
export function QuestionCompte({
  finNumero,
  avantBascule,
  comptes,
  onSubmit,
  onAnnuler,
}: {
  finNumero: string;
  avantBascule: boolean;
  comptes: CompteSansNumero[];
  onSubmit: (e: React.FormEvent<HTMLFormElement>) => void;
  onAnnuler: () => void;
}) {
  const [choix, setChoix] = useState(comptes.length === 0 ? NOUVEAU : "");
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3">
      <fieldset className="flex flex-col gap-1.5">
        <legend className="mb-1.5 text-[15px] font-bold">À quel compte appartient ce relevé (numéro finissant par {finNumero}) ?</legend>
        {comptes.map((c) => (
          <label key={c.id} className="flex min-h-11 cursor-pointer items-center gap-2.5 text-[15px]">
            <input type="radio" name="choix" value={c.id} checked={choix === c.id} onChange={() => setChoix(c.id)} required className="size-[18px] accent-primary" />
            <span className="break-words">
              {c.libelle} <span className="text-muted-foreground">({c.banque})</span>
            </span>
          </label>
        ))}
        {avantBascule && comptes.some((c) => c.classeur) ? (
          <p data-testid="avertissement-classeur" className="text-[13px] text-muted-foreground">
            {AVERTISSEMENT_CLASSEUR}
          </p>
        ) : null}
        <label className="flex min-h-11 cursor-pointer items-center gap-2.5 text-[15px]">
          <input type="radio" name="choix" value={NOUVEAU} checked={choix === NOUVEAU} onChange={() => setChoix(NOUVEAU)} required className="size-[18px] accent-primary" />
          Nouveau compte
        </label>
      </fieldset>
      {choix === NOUVEAU ? (
        <div className="grid grid-cols-1 gap-2.5 min-[480px]:grid-cols-2">
          <label className="flex flex-col gap-1 text-[13px] font-bold">
            Banque
            <input name="banque" required maxLength={100} className={CLASSE_CHAMP} />
          </label>
          <label className="flex flex-col gap-1 text-[13px] font-bold">
            Nom du compte
            <input name="libelle" required maxLength={100} className={CLASSE_CHAMP} />
          </label>
          <label className="flex flex-col gap-1 text-[13px] font-bold">
            Titulaire
            <select name="titulaire" defaultValue="commun" className={CLASSE_CHAMP}>
              <option value="commun">Commun</option>
              <option value="jeff">Jeff</option>
              <option value="morgane">Morgane</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 text-[13px] font-bold">
            Type
            <select name="type" defaultValue="courant" className={CLASSE_CHAMP}>
              <option value="courant">Compte courant</option>
              <option value="epargne">Épargne</option>
            </select>
          </label>
        </div>
      ) : null}
      <div className="flex flex-wrap gap-2.5">
        <Bouton variante="secondaire" type="button" onClick={onAnnuler}>
          Annuler
        </Bouton>
        <Bouton type="submit">Importer</Bouton>
      </div>
    </form>
  );
}
