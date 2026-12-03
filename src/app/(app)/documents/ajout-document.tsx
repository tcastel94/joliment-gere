// Bouton « Ajouter un document » (en-tête de l'écran Documents, bouton accent de la maquette) : un seul geste. Le libellé
// est un <label> stylé en bouton lié à un champ fichier masqué ; sur téléphone, sans attribut `capture`, iOS et Android
// proposent à la fois l'appareil photo et la photothèque. Le dépôt part dès que le fichier est choisi ; le message
// (confirmation ou refus) s'affiche sous le bouton, dans une zone annoncée aux lecteurs d'écran.
"use client";
import { Plus } from "lucide-react";
import { useRef, useState, useTransition } from "react";
import { cn } from "@/lib/utils";
import { deposerDocumentAction } from "./actions";

export function AjoutDocument() {
  const champ = useRef<HTMLInputElement>(null);
  const [message, setMessage] = useState<{ ok: boolean; texte: string } | null>(null);
  const [enCours, demarrer] = useTransition();

  function choisi(e: React.ChangeEvent<HTMLInputElement>) {
    const fichier = e.target.files?.[0];
    if (!fichier) return;
    const donnees = new FormData();
    donnees.set("fichier", fichier);
    setMessage(null);
    demarrer(async () => {
      const r = await deposerDocumentAction(donnees).catch(() => ({
        ok: false,
        message: "Le document n'a pas pu être ajouté. Réessayez dans quelques instants.",
      }));
      setMessage({ ok: r.ok, texte: r.message });
      if (champ.current) champ.current.value = "";
    });
  }

  return (
    <div className="flex flex-col sm:items-end">
      <label
        className={cn(
          "inline-flex h-11 w-fit cursor-pointer items-center gap-2.5 rounded-[14px] bg-primary px-5 text-[15px] font-extrabold text-primary-foreground transition-[filter,scale] duration-150 hover:brightness-105 focus-within:ring-3 focus-within:ring-ring/50 active:scale-[.97] sm:h-12 sm:rounded-2xl",
          enCours && "pointer-events-none opacity-60",
        )}
      >
        <Plus aria-hidden="true" className="size-5" strokeWidth={2.2} />
        {enCours ? "Envoi en cours…" : "Ajouter un document"}
        <input ref={champ} type="file" name="fichier" accept="application/pdf,image/*" onChange={choisi} disabled={enCours} className="sr-only" />
      </label>
      <p role="status" className={cn("max-w-xs text-sm sm:text-right", message && "mt-2", message && !message.ok && "text-destructive")}>
        {message?.texte}
      </p>
    </div>
  );
}
