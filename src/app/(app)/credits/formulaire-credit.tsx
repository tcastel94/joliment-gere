// Formulaire d'une fiche de crédit (création sur /credits/nouveau, modification sur /credits/[id]?modifier=1), en
// français courant, à remplir avec l'écran de la banque ouvert à côté : nom, banque, bien (facultatif), capital, taux
// en pourcentage (« 1,35 »), durée, mois de la première échéance, différé (type et durée), mensualité HORS assurance,
// assurance par mois (ajoutée à chaque échéance) et point de repère facultatif (capital restant dû et sa date).
// L'action serveur (`useActionState`) relit et vérifie tout ; en cas d'erreur, le message s'affiche sous le formulaire
// et la saisie est gardée (les valeurs envoyées reviennent dans l'état, et le formulaire est remonté avec elles). En
// cas de succès, l'action mène à la fiche. Le bouton se désactive pendant l'envoi (pas de double envoi).
"use client";
import { useActionState } from "react";
import { useFormStatus } from "react-dom";
import { Bouton } from "@/components/jg/bouton";
import { enregistrerCreditAction } from "./actions";

/** Valeurs de départ des champs (textes), par nom de champ. */
export type ValeursCredit = {
  libelle: string;
  banque: string;
  bienId: string;
  capital: string;
  taux: string;
  dureeMois: string;
  debut: string;
  differeType: string;
  differeMois: string;
  mensualite: string;
  assurance: string;
  repereCrd: string;
  repereJour: string;
};

const VALEURS_VIDES: ValeursCredit = {
  libelle: "",
  banque: "",
  bienId: "",
  capital: "",
  taux: "",
  dureeMois: "",
  debut: "",
  differeType: "aucun",
  differeMois: "0",
  mensualite: "",
  assurance: "",
  repereCrd: "",
  repereJour: "",
};

const CLASSE_CHAMP =
  "min-h-11 w-full rounded-xl border border-input bg-card px-3 text-[15px] font-normal text-foreground outline-hidden focus-visible:ring-3 focus-visible:ring-ring/50";
const CLASSE_LIBELLE = "flex flex-col gap-1 text-[13px] font-bold";
const CLASSE_AIDE = "text-[13px] font-normal text-muted-foreground";

function BoutonEnregistrer() {
  const { pending } = useFormStatus();
  return (
    <Bouton type="submit" disabled={pending}>
      {pending ? "Enregistrement…" : "Enregistrer"}
    </Bouton>
  );
}

export function FormulaireCredit({
  creditId,
  initiales = VALEURS_VIDES,
  biens,
}: {
  /** Présent pour modifier une fiche existante. */
  creditId?: string;
  /** Valeurs de départ (fiche existante) ; champs vides par défaut. */
  initiales?: ValeursCredit;
  biens: { id: string; nom: string }[];
}) {
  const [etat, envoyer] = useActionState(enregistrerCreditAction, null);
  const v = (champ: keyof ValeursCredit) => etat?.valeurs[champ] ?? initiales[champ];
  const champ = (nom: keyof ValeursCredit, libelle: string, options: { aide?: string; type?: string; montant?: boolean; requis?: boolean } = {}) => (
    <label className={CLASSE_LIBELLE}>
      {libelle}
      <input
        name={nom}
        type={options.type ?? "text"}
        inputMode={options.montant ? "decimal" : undefined}
        required={options.requis ?? true}
        defaultValue={v(nom)}
        autoComplete="off"
        className={CLASSE_CHAMP}
      />
      {options.aide ? <span className={CLASSE_AIDE}>{options.aide}</span> : null}
    </label>
  );

  return (
    // La clé change à chaque envoi refusé : le formulaire repart des valeurs envoyées (React vide un formulaire après son action).
    <form key={etat?.envoi ?? 0} action={envoyer} className="flex flex-col gap-5">
      {creditId ? <input type="hidden" name="id" value={creditId} /> : null}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <label className={CLASSE_LIBELLE}>
          Nom du crédit
          <input name="libelle" required maxLength={80} defaultValue={v("libelle")} autoComplete="off" className={CLASSE_CHAMP} />
          <span className={CLASSE_AIDE}>Par exemple « Prêt de la maison ».</span>
        </label>
        <label className={CLASSE_LIBELLE}>
          Banque
          <input name="banque" maxLength={60} defaultValue={v("banque")} autoComplete="off" className={CLASSE_CHAMP} />
        </label>
        <label className={CLASSE_LIBELLE}>
          Bien
          <select name="bienId" defaultValue={v("bienId")} className={CLASSE_CHAMP}>
            <option value="">Aucun (crédit à la consommation…)</option>
            {biens.map((b) => (
              <option key={b.id} value={b.id}>
                {b.nom}
              </option>
            ))}
          </select>
        </label>
        {champ("capital", "Capital emprunté (€)", { montant: true })}
        {champ("taux", "Taux annuel (%)", { montant: true, aide: "Par exemple 1,35 (0 pour un prêt à taux zéro)." })}
        {champ("dureeMois", "Durée (en mois)", { aide: "Par exemple 240 pour 20 ans." })}
        {champ("debut", "Mois de la première échéance", { type: "month", aide: "Au format AAAA-MM si besoin." })}
        <label className={CLASSE_LIBELLE}>
          Différé
          <select name="differeType" defaultValue={v("differeType")} className={CLASSE_CHAMP}>
            <option value="aucun">Aucun</option>
            <option value="partiel">Partiel : seuls les intérêts sont payés</option>
            <option value="total">Total : les intérêts s&apos;ajoutent au capital</option>
          </select>
        </label>
        {champ("differeMois", "Durée du différé (en mois)", { requis: false, aide: "0 s'il n'y a pas de différé." })}
        {champ("mensualite", "Mensualité hors assurance (€)", { montant: true })}
        {champ("assurance", "Assurance par mois (€)", { montant: true, requis: false, aide: "Ajoutée à chaque échéance, même pendant un différé." })}
      </div>

      <fieldset className="flex flex-col gap-3 rounded-2xl bg-douce p-4">
        <legend className="float-left text-[15px] font-bold">Point de repère (facultatif)</legend>
        <p className="clear-left text-[13px] text-muted-foreground">
          Le capital restant dû affiché par la banque, et la date de cet affichage : l&apos;appli le compare à son calcul.
        </p>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {champ("repereCrd", "Capital restant dû (€)", { montant: true, requis: false })}
          {champ("repereJour", "À la date du", { type: "date", requis: false })}
        </div>
      </fieldset>

      {creditId ? <p className="text-sm text-muted-foreground">Après modification, la fiche devra être validée à nouveau.</p> : null}
      <div className="flex flex-wrap items-center gap-3">
        <BoutonEnregistrer />
      </div>
      {etat?.erreur ? (
        <p role="alert" className="text-sm text-destructive">
          {etat.erreur}
        </p>
      ) : null}
    </form>
  );
}
