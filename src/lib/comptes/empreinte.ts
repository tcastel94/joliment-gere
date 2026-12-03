// Empreinte de dédoublonnage d'une opération importée : sha256 de « compte | jour | montant | rang », où le rang
// départage deux opérations identiques le même jour. Elle ne dépend volontairement pas du libellé.
import { createHash } from "node:crypto";

export function empreinteOperation(compteId: string, jour: string, montantCentimes: number, rang: number): string {
  return createHash("sha256").update(`${compteId}|${jour}|${montantCentimes}|${rang}`).digest("hex");
}
