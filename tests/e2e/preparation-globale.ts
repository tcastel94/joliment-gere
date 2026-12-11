// Préparation globale e2e : recrée la base de test (DATABASE_URL_TEST, lue par playwright.config.ts), applique les migrations, crée les comptes de test.
import path from "node:path";
import { config as lireEnv } from "dotenv";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { hacherMotDePasse } from "../../src/lib/auth/motdepasse";
import { clientIaFactice } from "../../src/lib/ia/factices";
import { verifierBaseDeTest } from "../garde-base-test";
import {
  ANNEE_ANCIENNE,
  COMPTE_ANNEE_ANCIENNE,
  ID_DOCUMENT_CONSULTATION,
  ID_MAIL_CONSULTATION,
  idMailAEcarter,
  libelleRattachement,
  marqueAClasser,
  marqueIa,
  moisAClasser,
  moisIa,
  moisChoixCredit,
  moisRattachement,
  moisReclassement,
  TOUS_LES_COMPTES,
  virementsAClasser,
} from "./comptes";

export default async function preparationGlobale(): Promise<void> {
  const url = process.env.DATABASE_URL_TEST;
  if (!url) throw new Error("DATABASE_URL_TEST est absente : renseignez-la dans .env (voir .env.exemple).");
  // Garde avant « drop schema » : la base principale est lue dans l'environnement ou, à défaut, dans .env (sans l'exporter).
  const fichierEnv: Record<string, string> = {};
  lireEnv({ processEnv: fichierEnv, quiet: true });
  verifierBaseDeTest(url, process.env.DATABASE_URL ?? fichierEnv.DATABASE_URL);
  const pool = new Pool({ connectionString: url, connectionTimeoutMillis: 5000 });
  try {
    const d = drizzle(pool);
    await d.execute(sql`drop schema if exists public cascade`);
    await d.execute(sql`drop schema if exists drizzle cascade`);
    await d.execute(sql`create schema public`);
    await migrate(d, { migrationsFolder: path.resolve(__dirname, "../../drizzle") });
    for (const c of TOUS_LES_COMPTES) {
      await d.execute(
        sql`insert into utilisateur (email, nom_affiche, hash_mdp) values (${c.email}, ${c.nom}, ${await hacherMotDePasse(c.mdp)})`,
      );
    }
    await fabriquerMailQuestions(d);
    await fabriquerDocumentsConsultation(d);
    await fabriquerMailsATrier(d);
    await fabriquerMailsEnErreur(d);
    await fabriquerMailsAVerifierPermanents(d);
    await fabriquerComptes(d);
    await fabriquerAnneeAncienne(d);
  } finally {
    await pool.end();
  }
}

// Un mail « foyer » et son fragment indexé, pour que l'écran « Questions » trouve une réponse connue. Le vecteur vient du
// faux client IA (le même que celui du serveur lancé avec JG_CONNECTEURS_FACTICES=1). Adresse @exemple.test uniquement.
async function fabriquerMailQuestions(d: ReturnType<typeof drizzle>): Promise<void> {
  const texte = "Le contrat d'entretien de la chaudière de la maison est renouvelé chaque année en septembre.";
  const [vecteur] = await clientIaFactice.incorporer([texte]);
  const litteral = `[${vecteur!.join(",")}]`;
  const lignes = await d.execute<{ id: string }>(sql`
    insert into mail (gm_msgid, uid, fil_id, expediteur, objet, date_mail, texte, statut)
    values ('e2e-questions-1', 1, 'e2e-fil-1', 'Chaudières Dupont <contrat@exemple.test>', 'Entretien chaudière', '2026-09-15T10:00:00Z', ${texte}, 'foyer')
    returning id`);
  const mailId = lignes.rows[0]!.id;
  await d.execute(sql`
    insert into fragment (source_type, mail_id, position, texte, vecteur, date_source)
    values ('mail', ${mailId}, 0, ${texte}, ${litteral}::vector, '2026-09-15T10:00:00Z')`);
}

// Un document déjà dans Paperless (faux), un mail dont le texte ressemble à du HTML, et sa pièce jointe liée au document.
async function fabriquerDocumentsConsultation(d: ReturnType<typeof drizzle>): Promise<void> {
  await d.execute(sql`
    insert into document (id, paperless_id, titre, type_mime, origine, date_document)
    values (${ID_DOCUMENT_CONSULTATION}, 9001, 'Facture de test.pdf', 'application/pdf', 'piece_jointe', '2026-10-01T10:00:00Z')`);
  const t = await d.execute<{ id: string }>(sql`
    insert into televersement (origine, origine_id, nom, type_mime, statut, document_id)
    values ('piece_jointe', 'e2e-pj-1', 'Facture de test.pdf', 'application/pdf', 'termine', ${ID_DOCUMENT_CONSULTATION})
    returning id`);
  await d.execute(sql`
    insert into mail (id, gm_msgid, uid, fil_id, expediteur, destinataires, objet, date_mail, texte, statut)
    values (${ID_MAIL_CONSULTATION}, 'e2e-consultation-1', 2, 'e2e-fil-2', 'Fournisseur <facture@exemple.test>', '{foyer@exemple.test}',
      'Votre facture', '2026-10-01T09:00:00Z', E'Bonjour,\nVoici la facture <b>urgente</b> <script>alert(1)</script>\nLien : https://exemple.test/factures/telechargement/FACTURECLIENTFOYERREFERENCEFOURNISSEURSANSESPACENIRETOURALALIGNE', 'foyer')`);
  await d.execute(sql`
    insert into piece_jointe (mail_id, nom, type_mime, taille, sha256, statut, televersement_id)
    values (${ID_MAIL_CONSULTATION}, 'Facture de test.pdf', 'application/pdf', 10, 'e2e-sha-1', 'envoyee', ${t.rows[0]!.id})`);
  // Une invitation (non prise en charge) et un scan que Paperless a refusé (échec visible, lien vers le mail).
  await d.execute(sql`
    insert into piece_jointe (mail_id, nom, type_mime, taille, sha256, statut)
    values (${ID_MAIL_CONSULTATION}, 'invitation.ics', 'text/calendar', 10, 'e2e-sha-2', 'non_pris_en_charge')`);
  const pj = await d.execute<{ id: string }>(sql`
    insert into piece_jointe (mail_id, nom, type_mime, taille, sha256, statut)
    values (${ID_MAIL_CONSULTATION}, 'scan-refuse.pdf', 'application/pdf', 10, 'e2e-sha-3', 'a_envoyer')
    returning id`);
  const echec = await d.execute<{ id: string }>(sql`
    insert into televersement (origine, origine_id, nom, type_mime, statut, essais, erreur)
    values ('piece_jointe', ${pj.rows[0]!.id}, 'scan-refuse.pdf', 'application/pdf', 'echec', 1, 'Paperless a refusé le fichier.')
    returning id`);
  await d.execute(sql`update piece_jointe set televersement_id = ${echec.rows[0]!.id} where id = ${pj.rows[0]!.id}`);
}

// Un mail « à vérifier » et un mail écarté par projet Playwright (pc, telephone) : les deux projets tournent en
// parallèle et chacun en modifie un. Adresses @exemple.test uniquement.
async function fabriquerMailsATrier(d: ReturnType<typeof drizzle>): Promise<void> {
  for (const projet of ["pc", "telephone"]) {
    await d.execute(sql`
      insert into mail (gm_msgid, uid, fil_id, expediteur, objet, date_mail, texte, statut)
      values (${`e2e-verifier-${projet}`}, 10, ${`e2e-fil-v-${projet}`}, 'Syndic <syndic-${sql.raw(projet)}@exemple.test>', ${`Appel de fonds ${projet}`}, '2026-10-05T10:00:00Z', 'Texte', 'a_verifier')`);
    await d.execute(sql`
      insert into mail (gm_msgid, uid, fil_id, expediteur, objet, date_mail, texte, statut)
      values (${`e2e-ecarte-${projet}`}, 11, ${`e2e-fil-e-${projet}`}, 'Boutique <promo-${sql.raw(projet)}@exemple.test>', ${`Soldes ${projet}`}, '2026-10-06T10:00:00Z', 'Texte', 'ecarte')`);
    // Une lettre d'information gardée à tort (« foyer »), à écarter depuis la page du mail.
    await d.execute(sql`
      insert into mail (id, gm_msgid, uid, fil_id, expediteur, objet, date_mail, texte, statut, statut_par)
      values (${idMailAEcarter(projet)}, ${`e2e-foyer-${projet}`}, 12, ${`e2e-fil-f-${projet}`}, 'Magazine <lettre-${sql.raw(projet)}@exemple.test>', ${`Lettre d'information ${projet}`}, '2026-10-07T10:00:00Z', 'Texte', 'foyer', 'ia')`);
  }
}

// Deux mails en erreur pour les totaux de « À regarder » (documents.spec.ts) : un tri en échec (statut « erreur ») et un
// mail gardé dont l'indexation a échoué (« erreur_index »). Total attendu : « 2 mails en erreur ». Ni l'un ni l'autre
// n'est consultable par l'assistant (non indexés).
async function fabriquerMailsEnErreur(d: ReturnType<typeof drizzle>): Promise<void> {
  await d.execute(sql`
    insert into mail (gm_msgid, uid, fil_id, expediteur, objet, date_mail, texte, statut, erreur)
    values ('e2e-erreur-tri', 20, 'e2e-fil-err-1', 'Inconnu <inconnu@exemple.test>', 'Mail illisible', '2026-10-08T10:00:00Z', 'Texte', 'erreur', 'Le tri automatique a échoué.')`);
  await d.execute(sql`
    insert into mail (gm_msgid, uid, fil_id, expediteur, objet, date_mail, texte, statut, erreur_index, essais_index)
    values ('e2e-erreur-index', 21, 'e2e-fil-err-2', 'Banque <banque@exemple.test>', 'Relevé illisible', '2026-10-09T10:00:00Z', 'Texte', 'foyer', 'Lecture impossible.', 3)`);
}

// Deux mails « à vérifier » qu'aucun test ne trie : le compteur « À vérifier » de l'accueil vaut donc toujours au moins
// 2 (test du mouvement réduit : une valeur > 1 montrerait un défilement en cours ; carte « Trier maintenant » présente).
async function fabriquerMailsAVerifierPermanents(d: ReturnType<typeof drizzle>): Promise<void> {
  for (const i of [1, 2]) {
    await d.execute(sql`
      insert into mail (gm_msgid, uid, fil_id, expediteur, objet, date_mail, texte, statut)
      values (${`e2e-verifier-permanent-${i}`}, ${30 + i}, ${`e2e-fil-vp-${i}`}, ${`Association <asso-${i}@exemple.test>`}, ${`Assemblée générale ${i}`}, '2026-10-10T10:00:00Z', 'Texte', 'a_verifier')`);
  }
}

// Écran « Comptes » (comptes.spec.ts) et écran « Crédits » (credits.spec.ts, voir `moisChoixCredit` et
// `moisRattachement` dans comptes.ts) : données entièrement inventées (« Banque Exemple », libellés « … Exemple »).
// Mars 2025 (MOIS_COMPTES), jamais modifié par un test :
//   foyer   : entrées 3 320,00 ; sorties 1 595,00 (Crédits 900 avec découpage 700 / 150 / 50, Non réparti 300,
//             Courses 200 dont une opération datée au mois, Charges de copropriété 150, À classer 45) ; un transfert
//             interne de 500,00 ne compte nulle part ;
//   maison  : entrées 2 500,00 ; sorties 200,00 ;
//   locatif : entrées 820,00 ; sorties 1 050,00 (tout sur « Chessy », bien créé par la migration du référentiel).
// Un mois par projet Playwright (avril pour pc, mai pour telephone) porte deux courses (40,00 et 25,00), une
// opération semblable à la seconde encore à classer (15,00) et une mensualité du prêt (900,00, avec son échéance) :
// le test de reclassement les modifie. Écran « À classer » : un autre mois par projet (juin pour pc, juillet pour
// telephone, voir `fabriquerAClasser`). Le « Livret Exemple » n'a aucun relevé : ces mois sont signalés incomplets pour lui. Les
// deux comptes ont un numéro : ils ne sont jamais proposés quand un relevé arrive d'un compte inconnu.
async function fabriquerComptes(d: ReturnType<typeof drizzle>): Promise<void> {
  const joint = "bbbbbbbb-0000-4000-8000-000000000001";
  const livret = "bbbbbbbb-0000-4000-8000-000000000002";
  const credit = "bbbbbbbb-0000-4000-8000-000000000003";
  const debutMars = "2025-02-28T23:00:00Z"; // 1er mars 2025, minuit à Paris
  await d.execute(sql`
    insert into compte_bancaire (id, banque, libelle, titulaire, type, identifiant_ofx, suivi_depuis) values
      (${joint}, 'Banque Exemple', 'Compte joint Exemple', 'commun', 'courant', '99999:00000000001', ${debutMars}),
      (${livret}, 'Banque Exemple', 'Livret Exemple', 'commun', 'epargne', '99999:00000000002', ${debutMars})`);
  const imp = await d.execute<{ id: string }>(sql`
    insert into import_fichier (sha256, type, compte_id, debut_at, fin_at, lues, importees, deja_connues, ecartees, controle)
    values ('e2e-comptes-import', 'ofx', ${joint}, ${debutMars}, '2025-05-30T22:00:00Z', 0, 0, 0, 0, 'ok')
    returning id`);
  const importId = imp.rows[0]!.id;
  const categories: [string, string][] = [
    ["Salaires", "revenu"],
    ["Loyers", "revenu"],
    ["Courses", "vie_courante"],
    ["Loisirs", "confort"],
    ["Charges de copropriété", "charge"],
    ["Travaux", "travaux"],
    ["Crédits", "charge"],
  ];
  for (const [nom, nature] of categories) {
    await d.execute(sql`insert into categorie (nom, nature) values (${nom}, ${nature}) on conflict (nom) do nothing`);
  }
  const idCategorie = async (nom: string) =>
    (await d.execute<{ id: string }>(sql`select id from categorie where nom = ${nom}`)).rows[0]!.id;
  const chessy = (await d.execute<{ id: string }>(sql`select id from bien where nom = 'Chessy'`)).rows[0]!.id;

  await d.execute(sql`
    insert into credit (id, libelle, bien_id, banque, capital_centimes, taux_pcm, duree_mois, debut_at, mensualite_centimes, assurance_centimes, etat)
    values (${credit}, 'Prêt Exemple', ${chessy}, 'Banque Exemple', 10000000, 1350, 240, '2019-12-31T23:00:00Z', 85000, 5000, 'valide')`);
  await d.execute(sql`
    insert into echeance_credit (credit_id, mois, capital_centimes, interets_centimes, assurance_centimes, restant_du_centimes, origine)
    values (${credit}, ${debutMars}, 70000, 15000, 5000, 5000000, 'calcul')`);

  type Op = {
    date: string;
    montant: number;
    libelle: string;
    categorie: string | null;
    bien?: string;
    credit?: string;
    precision?: "jour" | "mois";
    compte?: string;
  };
  let rang = 0;
  const inserer = async (o: Op) => {
    rang += 1;
    const categorieId = o.categorie === null ? null : await idCategorie(o.categorie);
    await d.execute(sql`
      insert into operation (compte_id, date_operation, precision_date, montant_centimes, libelle_origine, libelle_normalise,
        categorie_id, bien_id, credit_id, etat, source, import_id, empreinte)
      values (${o.compte ?? joint}, ${o.date}, ${o.precision ?? "jour"}, ${o.montant}, ${o.libelle}, ${o.libelle.toUpperCase()},
        ${categorieId}, ${o.bien ?? null}, ${o.credit ?? null}, ${categorieId === null ? "a_classer" : "sur"}, 'fichier',
        ${importId}, ${`e2e-comptes-${rang}`})`);
  };
  const mars: Op[] = [
    { date: "2025-03-03T11:00:00Z", montant: 250000, libelle: "VIR Salaire Exemple", categorie: "Salaires" },
    { date: "2025-03-05T11:00:00Z", montant: 82000, libelle: "VIR Locataire Exemple", categorie: "Loyers", bien: chessy },
    { date: "2025-03-12T11:00:00Z", montant: -12000, libelle: "CB Marché Exemple", categorie: "Courses" },
    { date: debutMars, montant: -8000, libelle: "Courses du mois Exemple", categorie: "Courses", precision: "mois" },
    { date: "2025-03-14T11:00:00Z", montant: -15000, libelle: "PRLV Syndic Exemple", categorie: "Charges de copropriété", bien: chessy },
    { date: "2025-03-18T11:00:00Z", montant: -30000, libelle: "CB Bricolage Exemple", categorie: "Travaux" },
    { date: "2025-03-20T11:00:00Z", montant: -4500, libelle: "CB Inconnu Exemple", categorie: null },
    { date: "2025-03-22T11:00:00Z", montant: -50000, libelle: "VIR Vers Livret Exemple", categorie: "Transfert interne" },
    { date: "2025-03-25T11:00:00Z", montant: -90000, libelle: "ECH Prêt Exemple", categorie: "Crédits", bien: chessy, credit },
  ];
  for (const o of mars) await inserer(o);
  for (const projet of ["pc", "telephone"]) {
    const mois = moisReclassement(projet);
    await inserer({ date: `${mois}-08T10:00:00Z`, montant: -4000, libelle: `CB Epicerie Exemple ${projet}`, categorie: "Courses" });
    await inserer({ date: `${mois}-09T10:00:00Z`, montant: -2500, libelle: `CB Boulangerie Exemple ${projet}`, categorie: "Courses" });
    // Semblable encore à classer : classée par « Faire pareil pour les opérations semblables ».
    await inserer({ date: `${mois}-16T10:00:00Z`, montant: -1500, libelle: `CB Boulangerie Exemple ${projet}`, categorie: null });
    // Mensualité du prêt, avec l'échéance du mois : son découpage doit survivre à un reclassement.
    const debutMois = mois === "2025-04" ? "2025-03-31T22:00:00Z" : "2025-04-30T22:00:00Z"; // 1er du mois, minuit à Paris
    await d.execute(sql`
      insert into echeance_credit (credit_id, mois, capital_centimes, interets_centimes, assurance_centimes, restant_du_centimes, origine)
      values (${credit}, ${debutMois}, 70000, 15000, 5000, 5000000, 'calcul')`);
    await inserer({ date: `${mois}-25T10:00:00Z`, montant: -90000, libelle: `ECH Prêt Exemple ${projet}`, categorie: "Crédits", bien: chessy, credit });
  }
  for (const projet of ["pc", "telephone"]) {
    for (const o of operationsAClasser(projet, joint, livret)) await inserer({ ...o, categorie: null });
  }
  // Écran « Classé par l'IA » : pour chaque projet, deux règles d'origine `ia` et leurs opérations, marquées « à relire ».
  for (const projet of ["pc", "telephone"]) {
    const groupes = [
      { libelle: `CB Boulangerie ${marqueIa(projet)}`, categorie: "Courses", confiance: "haute", montants: [-600, -400] },
      { libelle: `VIR Mystere ${marqueIa(projet)}`, categorie: "Divers", confiance: "basse", montants: [-3000] },
    ];
    for (const g of groupes) {
      await d.execute(sql`
        insert into regle_categorisation (motif, compte_id, sens, categorie_id, origine, confiance)
        values (${g.libelle.toUpperCase()}, null, 'sortie', ${await idCategorie(g.categorie)}, 'ia', ${g.confiance})`);
      for (const [i, montant] of g.montants.entries()) {
        await inserer({ date: `${moisIa(projet)}-${String(10 + i).padStart(2, "0")}T10:00:00Z`, montant, libelle: g.libelle, categorie: g.categorie });
      }
      await d.execute(sql`update operation set classee_par_ia = true where libelle_normalise = ${g.libelle.toUpperCase()}`);
    }
  }
  for (const projet of ["pc", "telephone"]) {
    // Choix du crédit dans le formulaire de reclassement : mensualité sans crédit, échéance du « Prêt Exemple » ce mois-là.
    const mois = moisChoixCredit(projet);
    const debutMois = mois === "2025-08" ? "2025-07-31T22:00:00Z" : "2025-08-31T22:00:00Z"; // 1er du mois, minuit à Paris
    await d.execute(sql`
      insert into echeance_credit (credit_id, mois, capital_centimes, interets_centimes, assurance_centimes, restant_du_centimes, origine)
      values (${credit}, ${debutMois}, 70000, 15000, 5000, 5000000, 'calcul')`);
    await inserer({ date: `${mois}-25T10:00:00Z`, montant: -90000, libelle: `ECH Prêt Choix ${projet}`, categorie: "Crédits", bien: chessy });
    // Écran « Crédits » : deux prélèvements d'un prêt pas encore saisi, sur deux mois consécutifs.
    const [annee, m] = moisRattachement(projet).split("-").map(Number) as [number, number];
    for (const n of [m, m + 1]) {
      const date = `${annee}-${String(n).padStart(2, "0")}-05T10:00:00Z`;
      await inserer({ date, montant: -57267, libelle: libelleRattachement(projet), categorie: "Crédits", bien: chessy });
    }
  }
}

/**
 * Opérations à classer de l'écran « À classer » pour un projet (comptes.spec.ts), toutes dans son mois
 * (`moisAClasser`) sauf une : 9 opérations à classer ce mois-là.
 *   - « PRLV Assurance » : 3 × 20,00 (groupe sur un seul mois) ;
 *   - « CB Librairie » : 18,00 cinq mois plus tôt et 12,00 (groupe sur deux mois) ; « CB Fleuriste » : 35,00 ;
 *   - deux paires sortie du compte joint / entrée sur le livret, le lendemain : proposées comme virements.
 */
function operationsAClasser(projet: string, joint: string, livret: string) {
  const mois = moisAClasser(projet);
  const avant = projet === "pc" ? "2025-01" : "2025-02";
  const m = marqueAClasser(projet);
  const { confirme, autrement } = virementsAClasser(projet);
  const le = (jour: string) => `${mois}-${jour}T10:00:00Z`;
  return [
    { date: le("05"), montant: -2000, libelle: `PRLV Assurance ${m}` },
    { date: le("12"), montant: -2000, libelle: `PRLV Assurance ${m}` },
    { date: le("19"), montant: -2000, libelle: `PRLV Assurance ${m}` },
    { date: `${avant}-15T10:00:00Z`, montant: -1800, libelle: `CB Librairie ${m}` },
    { date: le("15"), montant: -1200, libelle: `CB Librairie ${m}` },
    { date: le("17"), montant: -3500, libelle: `CB Fleuriste ${m}` },
    { date: le("03"), montant: -confirme, libelle: `VIR Epargne ${m}` },
    { date: le("04"), montant: confirme, libelle: `VIR Recu ${m}`, compte: livret },
    { date: le("20"), montant: -autrement, libelle: `VIR Divers ${m}` },
    { date: le("21"), montant: autrement, libelle: `VIR Arrivee ${m}`, compte: livret },
  ];
}

// Écran « Année par année » (comptes.spec.ts) : une année ancienne (ANNEE_ANCIENNE), sur un compte à elle, clos au
// 1er janvier suivant, dont le seul relevé s'arrête au 30 juin : l'année est « incomplet : il manque <compte> ».
// Salaire 1 800,00 en mars (maison), loyer de Chessy 600,00 en avril (locatif), courses 250,00 en mai (maison).
// Toutes classées. Le compte a un numéro : il n'est jamais proposé quand un relevé arrive d'un compte inconnu.
async function fabriquerAnneeAncienne(d: ReturnType<typeof drizzle>): Promise<void> {
  const a = ANNEE_ANCIENNE;
  const compte = "bbbbbbbb-0000-4000-8000-000000000021";
  const minuit = (jour: string) => sql`(${jour}::timestamp at time zone 'Europe/Paris')`;
  await d.execute(sql`
    insert into compte_bancaire (id, banque, libelle, titulaire, type, identifiant_ofx, suivi_depuis, clos_at)
    values (${compte}, 'Banque Exemple', ${COMPTE_ANNEE_ANCIENNE}, 'commun', 'courant', '99999:00000000021',
      ${minuit(`${a}-01-01`)}, ${minuit(`${a + 1}-01-01`)})`);
  const imp = await d.execute<{ id: string }>(sql`
    insert into import_fichier (sha256, type, compte_id, debut_at, fin_at, lues, importees, deja_connues, ecartees, controle)
    values ('e2e-annees-import', 'ofx', ${compte}, ${minuit(`${a}-01-01`)}, ${minuit(`${a}-06-30`)}, 0, 0, 0, 0, 'ok')
    returning id`);
  const importId = imp.rows[0]!.id;
  const chessy = (await d.execute<{ id: string }>(sql`select id from bien where nom = 'Chessy'`)).rows[0]!.id;
  const ops: { jour: string; montant: number; libelle: string; categorie: string; bien: string | null }[] = [
    { jour: `${a}-03-05`, montant: 180000, libelle: "VIR Salaire Ancien Exemple", categorie: "Salaires", bien: null },
    { jour: `${a}-04-05`, montant: 60000, libelle: "VIR Locataire Ancien Exemple", categorie: "Loyers", bien: chessy },
    { jour: `${a}-05-12`, montant: -25000, libelle: "CB Marché Ancien Exemple", categorie: "Courses", bien: null },
  ];
  for (const [i, o] of ops.entries()) {
    await d.execute(sql`
      insert into operation (compte_id, date_operation, precision_date, montant_centimes, libelle_origine, libelle_normalise,
        categorie_id, bien_id, etat, source, import_id, empreinte)
      values (${compte}, ${`${o.jour}T10:00:00Z`}, 'jour', ${o.montant}, ${o.libelle}, ${o.libelle.toUpperCase()},
        (select id from categorie where nom = ${o.categorie}), ${o.bien}, 'sur', 'fichier', ${importId}, ${`e2e-annees-${i}`})`);
  }
}
