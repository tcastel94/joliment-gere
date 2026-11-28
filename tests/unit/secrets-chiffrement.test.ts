// Tests unitaires du chiffrement AES-256-GCM des secrets (sans base de données).
import { randomBytes } from "node:crypto";
import { expect, test } from "vitest";
import { chiffrer, dechiffrer, ErreurSecret } from "@/lib/secrets";

const cle = randomBytes(32);
const autreCle = randomBytes(32);

test("aller-retour", () => expect(dechiffrer(chiffrer("mdp-app", cle), cle)).toBe("mdp-app"));
test("aller-retour avec texte vide et accents", () => {
  expect(dechiffrer(chiffrer("", cle), cle)).toBe("");
  expect(dechiffrer(chiffrer("é€ß", cle), cle)).toBe("é€ß");
});
test("IV aléatoire", () => expect(chiffrer("x", cle)).not.toBe(chiffrer("x", cle)));
test("paquet altéré refusé", () => {
  const p = Buffer.from(chiffrer("x", cle), "base64");
  p[p.length - 1]! ^= 1;
  expect(() => dechiffrer(p.toString("base64"), cle)).toThrow(ErreurSecret);
});
test("étiquette altérée refusée", () => {
  const p = Buffer.from(chiffrer("x", cle), "base64");
  p[12]! ^= 1;
  expect(() => dechiffrer(p.toString("base64"), cle)).toThrow(ErreurSecret);
});
test("mauvaise clé refusée", () => expect(() => dechiffrer(chiffrer("x", cle), autreCle)).toThrow(ErreurSecret));
test("paquet tronqué refusé", () => {
  const court = randomBytes(27).toString("base64");
  expect(() => dechiffrer(court, cle)).toThrow(ErreurSecret);
  expect(() => dechiffrer("", cle)).toThrow(ErreurSecret);
});
test("charabia non base64 refusé", () => {
  expect(() => dechiffrer("pas du base64 !!!", cle)).toThrow(ErreurSecret);
});
test("clé de mauvaise taille refusée", () => {
  expect(() => chiffrer("x", randomBytes(16))).toThrow(ErreurSecret);
  expect(() => dechiffrer(chiffrer("x", cle), randomBytes(31))).toThrow(ErreurSecret);
});
test("les erreurs ne divulguent ni le clair ni la clé", () => {
  const p = Buffer.from(chiffrer("très-secret", cle), "base64");
  p[p.length - 1]! ^= 1;
  try {
    dechiffrer(p.toString("base64"), cle);
    expect.unreachable();
  } catch (e) {
    const m = (e as Error).message;
    expect(m).not.toContain("très-secret");
    expect(m).not.toContain(cle.toString("base64"));
    expect(m).not.toContain(cle.toString("hex"));
  }
});
