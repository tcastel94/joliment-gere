// Comptes de test e2e (base de test uniquement) et aide `seConnecter`, réutilisée par les autres tests e2e.
// Les tests qui MODIFIENT un compte (thème, verrou) ont un compte par projet Playwright (pc, telephone) : les deux
// projets tournent en parallèle et ne doivent jamais partager une ligne `utilisateur` qu'ils modifient.
import { expect, type Page } from "@playwright/test";

export type CompteTest = { email: string; nom: string; mdp: string };

export const COMPTES_TEST = {
  a: { email: "a@exemple.test", nom: "Aline", mdp: "mot-de-passe-test-a" },
  b: { email: "b@exemple.test", nom: "Bruno", mdp: "mot-de-passe-test-b" },
} as const satisfies Record<string, CompteTest>;

/** Comptes dédiés, un par projet : `theme` (test du thème) et `verrou` (test du verrouillage, jamais connecté). */
export const COMPTES_DEDIES = {
  theme: {
    pc: { email: "theme-pc@exemple.test", nom: "Thème PC", mdp: "mot-de-passe-test-theme-pc" },
    telephone: { email: "theme-telephone@exemple.test", nom: "Thème Téléphone", mdp: "mot-de-passe-test-theme-tel" },
  },
  verrou: {
    pc: { email: "verrou-pc@exemple.test", nom: "Verrou PC", mdp: "mot-de-passe-test-verrou-pc" },
    telephone: { email: "verrou-telephone@exemple.test", nom: "Verrou Téléphone", mdp: "mot-de-passe-test-verrou-tel" },
  },
  // Écran « Questions » (questions posées, secours refusé) et réglage du secours Claude : deux comptes distincts,
  // car le réglage change l'état d'un compte que les questions lisent.
  questions: {
    pc: { email: "questions-pc@exemple.test", nom: "Questions PC", mdp: "mot-de-passe-test-questions-pc" },
    telephone: { email: "questions-telephone@exemple.test", nom: "Questions Téléphone", mdp: "mot-de-passe-test-questions-tel" },
  },
  secours: {
    pc: { email: "secours-pc@exemple.test", nom: "Secours PC", mdp: "mot-de-passe-test-secours-pc" },
    telephone: { email: "secours-telephone@exemple.test", nom: "Secours Téléphone", mdp: "mot-de-passe-test-secours-tel" },
  },
  // Bouton de thème des en-têtes (bascule puis remise à « Comme l'appareil ») : distinct de `theme`, dont un autre test
  // attend l'état de départ « Comme l'appareil ».
  boutonTheme: {
    pc: { email: "bouton-theme-pc@exemple.test", nom: "Bouton PC", mdp: "mot-de-passe-test-bouton-pc" },
    telephone: { email: "bouton-theme-telephone@exemple.test", nom: "Bouton Téléphone", mdp: "mot-de-passe-test-bouton-tel" },
  },
  // Écran « Documents » : dépôt et consultation.
  documents: {
    pc: { email: "documents-pc@exemple.test", nom: "Documents PC", mdp: "mot-de-passe-test-documents-pc" },
    telephone: { email: "documents-telephone@exemple.test", nom: "Documents Téléphone", mdp: "mot-de-passe-test-documents-tel" },
  },
  // Écran « Comptes » : chiffres d'un mois fabriqué, reclassement et dépôt de relevés.
  comptes: {
    pc: { email: "comptes-pc@exemple.test", nom: "Comptes PC", mdp: "mot-de-passe-test-comptes-pc" },
    telephone: { email: "comptes-telephone@exemple.test", nom: "Comptes Téléphone", mdp: "mot-de-passe-test-comptes-tel" },
  },
} as const satisfies Record<string, Record<string, CompteTest>>;

/** Tous les comptes à créer dans la base de test (tests/e2e/preparation-globale.ts). */
export const TOUS_LES_COMPTES: CompteTest[] = [
  ...Object.values(COMPTES_TEST),
  ...Object.values(COMPTES_DEDIES).flatMap((parProjet) => Object.values(parProjet)),
];

/** Compte dédié `usage` du projet Playwright `projet` (info.project.name) ; erreur si le projet est inconnu. */
export function compteDuProjet(usage: keyof typeof COMPTES_DEDIES, projet: string): CompteTest {
  const compte = (COMPTES_DEDIES[usage] as Record<string, CompteTest>)[projet];
  if (!compte) throw new Error(`Aucun compte « ${usage} » pour le projet Playwright « ${projet} ».`);
  return compte;
}

/** Connecte le compte via le formulaire et attend l'accueil ; `base` permet de viser un autre serveur. */
export async function seConnecter(page: Page, compte: keyof typeof COMPTES_TEST | CompteTest, base = ""): Promise<void> {
  const { email, mdp, nom } = typeof compte === "string" ? COMPTES_TEST[compte] : compte;
  await page.goto(`${base}/connexion`);
  await page.getByLabel("E-mail").fill(email);
  await page.getByLabel("Mot de passe").fill(mdp);
  await page.getByRole("button", { name: "Se connecter" }).click();
  await expect(page.getByRole("heading", { name: `Bonjour ${nom}` })).toBeVisible();
}

/** Identifiants fixes du mail et du document de consultation, créés par preparation-globale.ts (documents.spec.ts). */
export const ID_MAIL_CONSULTATION = "aaaaaaaa-0000-4000-8000-000000000001";
export const ID_DOCUMENT_CONSULTATION = "aaaaaaaa-0000-4000-8000-000000000002";

/** Mail « foyer » propre à chaque projet Playwright, à écarter depuis sa page (les deux projets tournent en parallèle). */
export const idMailAEcarter = (projet: string): string =>
  projet === "pc" ? "aaaaaaaa-0000-4000-8000-000000000010" : "aaaaaaaa-0000-4000-8000-000000000011";

/**
 * Mois fabriqué de l'écran « Comptes » (preparation-globale.ts) : stable, aucun test ne le modifie. Les mois de
 * reclassement sont propres à chaque projet Playwright (les deux projets tournent en parallèle sur la même base).
 */
export const MOIS_COMPTES = "2025-03";
export const moisReclassement = (projet: string): string => (projet === "pc" ? "2025-04" : "2025-05");

/**
 * Écran « À classer » : mois propre à chaque projet Playwright (opérations à classer et virements proposés, fabriqués
 * par preparation-globale.ts), et marque de leurs libellés (« PRLV Assurance AC pc »), propre au projet et distincte
 * des libellés que d'autres tests laissent à classer.
 */
export const moisAClasser = (projet: string): string => (projet === "pc" ? "2025-06" : "2025-07");
export const marqueAClasser = (projet: string): string => `AC ${projet}`;
/** Montants (centimes) des deux virements proposés de chaque projet : distincts, pour ne jamais s'apparier entre projets. */
export const virementsAClasser = (projet: string): { confirme: number; autrement: number } =>
  projet === "pc" ? { confirme: 61000, autrement: 73000 } : { confirme: 62000, autrement: 74000 };

/**
 * Écran « Année par année » : année ancienne fabriquée (preparation-globale.ts, `fabriquerAnneeAncienne`), sur un compte
 * clos fin 2021 dont le relevé ne couvre que le premier semestre : l'année est incomplète pour lui. Aucun autre test
 * n'écrit d'opération cette année-là. Foyer : entrées 2 400,00 (maison 1 800,00, locatif 600,00).
 */
export const ANNEE_ANCIENNE = 2021;
export const COMPTE_ANNEE_ANCIENNE = "Compte ancien Exemple";

/**
 * Choix d'un crédit dans le formulaire de reclassement (comptes.spec.ts) : mois propre à chaque projet, où une
 * mensualité « ECH Prêt Choix <projet> » (900,00, catégorie « Crédits », bien Chessy) n'a pas encore de crédit ; le
 * « Prêt Exemple » a une échéance ce mois-là (700,00 / 150,00 / 50,00).
 */
export const moisChoixCredit = (projet: string): string => (projet === "pc" ? "2025-08" : "2025-09");

/**
 * Écran « Crédits » (credits.spec.ts) : premier de deux mois consécutifs propres à chaque projet, portant chacun un
 * prélèvement « PRLV Pret Rattache <projet> » (572,67 = mensualité 562,67 + assurance 10,00 ; catégorie « Crédits »,
 * bien Chessy, sans crédit), que le test rattache au crédit qu'il crée avec ce mois comme première échéance.
 */
export const moisRattachement = (projet: string): string => (projet === "pc" ? "2024-02" : "2024-04");
export const libelleRattachement = (projet: string): string => `PRLV Pret Rattache ${projet}`;

/**
 * Écran « Classé par l'IA » : deux groupes par projet, fabriqués comme si l'IA locale les avait classés
 * (preparation-globale.ts, `fabriquerClassesParIa`), dans un mois qu'aucun autre test n'utilise :
 *   - « CB Boulangerie IA <projet> » : 2 opérations (6,00 et 4,00), « Courses », certitude haute ;
 *   - « VIR Mystere IA <projet> » : 1 opération (30,00), « Divers », certitude basse.
 */
export const marqueIa = (projet: string): string => `IA ${projet}`;
export const moisIa = (projet: string): string => (projet === "pc" ? "2025-11" : "2025-12");
