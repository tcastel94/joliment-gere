// Tests unitaires des éléments d'affichage de l'écran « Comptes » : libellé du solde des comptes (revue finale du
// Bloc 2a, mineur 2) : une seule date quand tous les soldes sont du même jour, sinon « entre le … et le … » ; l'année
// est toujours écrite ; dates en heure de Paris.
import { describe, expect, it } from "vitest";
import { libelleSolde } from "@/lib/comptes/affichage";

describe("libelleSolde", () => {
  it("une seule date, année comprise, quand tous les soldes sont du même jour", () => {
    const jour = new Date("2025-03-30T22:00:00Z"); // 31/03/2025 00:00 à Paris
    expect(libelleSolde({ du: jour, au: jour })).toBe("Solde des comptes au 31/03/2025");
  });

  it("deux dates différentes : « entre le … et le … »", () => {
    expect(libelleSolde({ du: new Date("2025-03-27T23:00:00Z"), au: new Date("2025-04-14T22:00:00Z") })).toBe(
      "Solde des comptes entre le 28/03/2025 et le 15/04/2025",
    );
  });

  it("le même jour de Paris à deux instants différents reste une seule date", () => {
    expect(libelleSolde({ du: new Date("2025-03-30T22:00:00Z"), au: new Date("2025-03-31T21:59:00Z") })).toBe(
      "Solde des comptes au 31/03/2025",
    );
  });

  it("à cheval sur deux années : l'année de chaque date", () => {
    expect(libelleSolde({ du: new Date("2024-12-30T23:00:00Z"), au: new Date("2025-01-01T23:00:00Z") })).toBe(
      "Solde des comptes entre le 31/12/2024 et le 02/01/2025",
    );
  });
});
