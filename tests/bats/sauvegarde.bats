#!/usr/bin/env bats
# Tests de jg-sauvegarde.sh et jg-restauration-test.sh avec de faux binaires (mountpoint, df, podman, age) en tête du PATH.
# Le « chiffrement » factice copie simplement l'entrée : on vérifie l'orchestration, pas age.

setup() {
  RACINE="$(cd "$BATS_TEST_DIRNAME/../.." && pwd)"
  FAUX="$BATS_TEST_TMPDIR/bin"
  NAS="$BATS_TEST_TMPDIR/nas"
  mkdir -p "$FAUX" "$NAS/sauvegardes" "$BATS_TEST_TMPDIR/tmp"
  export JOURNAL_APPELS="$BATS_TEST_TMPDIR/appels.log"
  : >"$JOURNAL_APPELS"
  export PATH="$FAUX:$PATH"
  export TMPDIR="$BATS_TEST_TMPDIR/tmp"
  export JG_ENV_FICHIER="$BATS_TEST_TMPDIR/absent.env"
  export JG_NAS_MONTAGE="$NAS" JG_AGE_DESTINATAIRE="age1cleexemple" POSTGRES_USER=jg POSTGRES_DB=jg
  export JG_AGE_IDENTITE="$BATS_TEST_TMPDIR/identite.txt" JG_PAS=0.1 JG_ATTENTE_DB=1 JG_ATTENTE_NAS=1
  echo "AGE-SECRET-KEY-EXEMPLE" >"$JG_AGE_IDENTITE"

  # mountpoint : code de $FAUX_MOUNTPOINT_CODE (0 = monté) ; avec $FAUX_MOUNTPOINT_APRES=N, « non monté » aux N
  # premiers appels puis monté (NAS qui arrive après le démarrage de la box).
  cat >"$FAUX/mountpoint" <<'FIN'
#!/usr/bin/env bash
echo "mountpoint $*" >>"$JOURNAL_APPELS"
if [ -n "${FAUX_MOUNTPOINT_APRES:-}" ]; then
  n=$(($(grep -c '^mountpoint' "$JOURNAL_APPELS")))
  ((n > FAUX_MOUNTPOINT_APRES)) && exit 0 || exit 1
fi
exit "${FAUX_MOUNTPOINT_CODE:-0}"
FIN
  # df -Pk : 5 Gio libres par défaut, ou $FAUX_DF_KIO.
  cat >"$FAUX/df" <<'FIN'
#!/usr/bin/env bash
echo "Filesystem 1024-blocks Used Available Capacity Mounted on"
echo "nas 9999999 1 ${FAUX_DF_KIO:-5242880} 1% /mnt/nas"
FIN
  # age : -o FICHIER → copie l'entrée (stdin ou dernier argument) ; consigne les arguments.
  cat >"$FAUX/age" <<'FIN'
#!/usr/bin/env bash
echo "age $*" >>"$JOURNAL_APPELS"
sortie=""; args=("$@")
for ((i = 0; i < $#; i++)); do [ "${args[$i]}" = "-o" ] && sortie="${args[$((i + 1))]}"; done
if [ -n "${FAUX_AGE_CODE:-}" ]; then exit "$FAUX_AGE_CODE"; fi
if [ "$1" = "-d" ]; then cat "${args[$(($# - 1))]}" >"$sortie"; else cat >"$sortie"; fi
FIN
  # podman : exec pg_dump → contenu factice ; exec psql → réponses selon la requête ; run/rm consignés.
  cat >"$FAUX/podman" <<'FIN'
#!/usr/bin/env bash
echo "podman $*" >>"$JOURNAL_APPELS"
case "$1" in
  exec)
    case "$*" in
      *pg_dump*) [ -z "${FAUX_PGDUMP_CODE:-}" ] || exit "$FAUX_PGDUMP_CODE"; echo "DUMP-FACTICE" ;;
      *pg_isready*)
        # $FAUX_PGISREADY_APRES=N : base muette aux N premiers appels, puis prête.
        if [ -n "${FAUX_PGISREADY_APRES:-}" ]; then
          (($(grep -c 'pg_isready' "$JOURNAL_APPELS") > FAUX_PGISREADY_APRES)) && exit 0 || exit 1
        fi
        exit "${FAUX_PGISREADY_CODE:-0}" ;;
      *pg_restore*) exit "${FAUX_PGRESTORE_CODE:-0}" ;;
      *to_regclass*) if [[ "$*" == *"public.${FAUX_TABLE_ABSENTE:-aucune}'"* ]]; then echo f; else echo t; fi ;;
      *"from utilisateur"*) echo "${FAUX_NB_UTILISATEURS:-2}" ;;
      *information_schema*) echo 14 ;;
    esac ;;
esac
exit 0
FIN
  chmod +x "$FAUX"/*
}

# Crée la sauvegarde factice du jour $1 (AAAA-MM-JJ) à 03:15.
fichier() { echo "CHIFFRE-FACTICE" >"$NAS/sauvegardes/joliment-$1_0315.dump.age"; }

@test "NAS non monté : code 2 et aucun fichier écrit" {
  FAUX_MOUNTPOINT_CODE=1 JG_NAS_MONTAGE="$BATS_TEST_TMPDIR/absent" run "$RACINE/deploy/scripts/jg-sauvegarde.sh"
  [ "$status" -eq 2 ]
  [[ "$output" == *"Partage NAS non monté : aucune sauvegarde écrite"* ]]
  [ -z "$(find "$BATS_TEST_TMPDIR" -name '*.dump*')" ]
  ! grep -q '^podman' "$JOURNAL_APPELS"
}

@test "NAS monté avec retard (rattrapage au démarrage) : attente puis sauvegarde réussie" {
  FAUX_MOUNTPOINT_APRES=3 JG_ATTENTE_NAS=10 JG_MAINTENANT="2026-11-28 03:15" run "$RACINE/deploy/scripts/jg-sauvegarde.sh"
  [ "$status" -eq 0 ]
  [[ "$output" == *"Attente du partage NAS"* ]]
  [ "$(grep -c '^mountpoint' "$JOURNAL_APPELS")" -ge 4 ]
  [ "$(ls "$NAS/sauvegardes")" = "joliment-2026-11-28_0315.dump.age" ]
}

@test "NAS jamais monté : code 2 après l'attente (délai réduit), aucun fichier écrit" {
  debut=$SECONDS
  FAUX_MOUNTPOINT_CODE=1 JG_ATTENTE_NAS=1 run "$RACINE/deploy/scripts/jg-sauvegarde.sh"
  [ "$status" -eq 2 ]
  [[ "$output" == *"Partage NAS non monté : aucune sauvegarde écrite (attendu 1 s)"* ]]
  [ "$(grep -c '^mountpoint' "$JOURNAL_APPELS")" -ge 2 ]
  ((SECONDS - debut < 10))
  [ -z "$(ls -A "$NAS/sauvegardes")" ]
}

@test "base prête avec retard : attente de pg_isready puis sauvegarde réussie" {
  FAUX_PGISREADY_APRES=3 JG_ATTENTE_DB=10 JG_MAINTENANT="2026-11-28 03:15" run "$RACINE/deploy/scripts/jg-sauvegarde.sh"
  [ "$status" -eq 0 ]
  [ "$(grep -c '^podman exec systemd-joliment-db pg_isready -h 127.0.0.1' "$JOURNAL_APPELS")" -ge 4 ]
  [ "$(ls "$NAS/sauvegardes")" = "joliment-2026-11-28_0315.dump.age" ]
}

@test "base jamais prête : code 1 après l'attente, pg_dump jamais lancé, rien d'écrit" {
  FAUX_PGISREADY_CODE=1 JG_ATTENTE_DB=1 run "$RACINE/deploy/scripts/jg-sauvegarde.sh"
  [ "$status" -eq 1 ]
  [[ "$output" == *"La base ne répond pas : aucune sauvegarde écrite (attendu 1 s)"* ]]
  ! grep -q 'pg_dump' "$JOURNAL_APPELS"
  [ -z "$(ls -A "$NAS/sauvegardes")" ]
}

@test "moins de 1 Gio libre : code 4, message clair, rien d'écrit" {
  FAUX_DF_KIO=1000 run "$RACINE/deploy/scripts/jg-sauvegarde.sh"
  [ "$status" -eq 4 ]
  [[ "$output" == *"Espace libre insuffisant sur le NAS"* ]]
  [ -z "$(ls -A "$NAS/sauvegardes")" ]
}

@test "sauvegarde nominale : fichier final chiffré, pas de .partiel, clé privée jamais utilisée" {
  JG_MAINTENANT="2026-11-28 03:15" run "$RACINE/deploy/scripts/jg-sauvegarde.sh"
  [ "$status" -eq 0 ]
  [ "$(ls "$NAS/sauvegardes")" = "joliment-2026-11-28_0315.dump.age" ]
  [ "$(cat "$NAS/sauvegardes/joliment-2026-11-28_0315.dump.age")" = "DUMP-FACTICE" ]
  grep -q "^podman exec systemd-joliment-db pg_dump -Fc -U jg -d jg" "$JOURNAL_APPELS"
  grep -q "^age -r age1cleexemple -o .*\.partiel" "$JOURNAL_APPELS"
  ! grep -q -- "-i" "$JOURNAL_APPELS"
}

@test "la sauvegarde n'a pas besoin de JG_AGE_IDENTITE" {
  unset JG_AGE_IDENTITE
  JG_MAINTENANT="2026-11-28 03:15" run "$RACINE/deploy/scripts/jg-sauvegarde.sh"
  [ "$status" -eq 0 ]
}

@test "échec de pg_dump : aucun .partiel ni .dump.age laissé, dossier inchangé" {
  fichier 2026-11-27
  avant="$(ls -A "$NAS/sauvegardes")"
  FAUX_PGDUMP_CODE=1 JG_MAINTENANT="2026-11-28 03:15" run "$RACINE/deploy/scripts/jg-sauvegarde.sh"
  [ "$status" -ne 0 ]
  [ "$(ls -A "$NAS/sauvegardes")" = "$avant" ]
  [ -z "$(find "$NAS" -name '*.partiel')" ]
}

@test "échec d'age : aucun .partiel laissé" {
  FAUX_AGE_CODE=1 JG_MAINTENANT="2026-11-28 03:15" run "$RACINE/deploy/scripts/jg-sauvegarde.sh"
  [ "$status" -ne 0 ]
  [ -z "$(ls -A "$NAS/sauvegardes")" ]
}

@test "échec : la rotation ne s'exécute pas (aucun ancien fichier supprimé)" {
  for j in $(seq -w 1 31); do fichier "2026-10-$j"; done
  for j in $(seq -w 1 9); do fichier "2026-11-0$j"; done
  avant="$(ls "$NAS/sauvegardes" | wc -l)"
  FAUX_PGDUMP_CODE=1 JG_MAINTENANT="2026-11-28 03:15" run "$RACINE/deploy/scripts/jg-sauvegarde.sh"
  [ "$status" -ne 0 ]
  [ "$(ls "$NAS/sauvegardes" | wc -l)" -eq "$avant" ]
}

@test "rotation : 400 quotidiennes + nouvelle sauvegarde -> 41 conservées (30 récentes + 11 premiers de mois hors doublon)" {
  # 400 fichiers du 2025-10-24 au 2026-11-27 (un par jour), puis la sauvegarde du 2026-11-28 = 401 fichiers.
  # Les 30 plus récentes : du 2026-10-30 au 2026-11-28 (30 jours).
  # Les 12 mois les plus récents ayant des sauvegardes : 2026-11 … 2025-12 ; leur 1re sauvegarde est le 1er du mois
  # (les 12 mois sont complets). Le 2026-11-01 est déjà parmi les 30 récentes : 11 firsts supplémentaires
  # (2026-10-01 … 2025-12-01). Total = 30 + 11 = 41, et non 42 : le plan comptait 12 mensuelles sans retirer
  # le doublon avec le mois courant. 2025-10 et 2025-11 (hors des 12 mois) disparaissent.
  # Un fichier hors motif ne doit jamais être supprimé.
  for i in $(seq 1 400); do fichier "$(date -d "2026-11-28 -$i days" +%F)"; done
  touch "$NAS/sauvegardes/notes-perso.txt" "$NAS/sauvegardes/joliment-2020-01-01_0315.dump.age.partiel-ancien"
  [ "$(ls "$NAS/sauvegardes" | grep -c '^joliment-.*_0315\.dump\.age$')" -eq 400 ]
  JG_MAINTENANT="2026-11-28 03:15" run "$RACINE/deploy/scripts/jg-sauvegarde.sh"
  [ "$status" -eq 0 ]
  restants="$(ls "$NAS/sauvegardes" | grep -E '^joliment-[0-9]{4}-[0-9]{2}-[0-9]{2}_[0-9]{4}\.dump\.age$')"
  [ "$(echo "$restants" | wc -l)" -eq 41 ]
  # Les 30 plus récentes.
  for i in $(seq 0 29); do
    echo "$restants" | grep -qx "joliment-$(date -d "2026-11-28 -$i days" +%F)_0315.dump.age"
  done
  # La 1re de chacun des 12 derniers mois.
  for m in 2026-11 2026-10 2026-09 2026-08 2026-07 2026-06 2026-05 2026-04 2026-03 2026-02 2026-01 2025-12; do
    echo "$restants" | grep -qx "joliment-${m}-01_0315.dump.age"
  done
  # Mois trop anciens supprimés ; fichiers hors motif intacts.
  ! echo "$restants" | grep -q 'joliment-2025-11'
  ! echo "$restants" | grep -q 'joliment-2025-10'
  [ -e "$NAS/sauvegardes/notes-perso.txt" ]
  [ -e "$NAS/sauvegardes/joliment-2020-01-01_0315.dump.age.partiel-ancien" ]
}

@test "restauration : aucune sauvegarde -> échec explicite, aucun conteneur lancé" {
  run "$RACINE/deploy/scripts/jg-restauration-test.sh"
  [ "$status" -ne 0 ]
  [[ "$output" == *"aucune sauvegarde"* ]]
  ! grep -q '^podman run' "$JOURNAL_APPELS"
  [ -z "$(ls -A "$TMPDIR")" ]
}

@test "restauration : NAS monté avec retard -> attente puis OK" {
  fichier 2026-11-27
  FAUX_MOUNTPOINT_APRES=3 JG_ATTENTE_NAS=10 run "$RACINE/deploy/scripts/jg-restauration-test.sh"
  [ "$status" -eq 0 ]
  [ "$(grep -c '^mountpoint' "$JOURNAL_APPELS")" -ge 4 ]
  [[ "$output" == *"Restauration OK : 2 utilisateurs, 14 tables"* ]]
}

@test "restauration : NAS jamais monté -> échec après l'attente, aucun conteneur lancé" {
  fichier 2026-11-27
  FAUX_MOUNTPOINT_CODE=1 JG_ATTENTE_NAS=1 run "$RACINE/deploy/scripts/jg-restauration-test.sh"
  [ "$status" -eq 1 ]
  [[ "$output" == *"partage NAS non monté (attendu 1 s)"* ]]
  ! grep -q '^podman run' "$JOURNAL_APPELS"
}

@test "restauration : chemin nominal -> OK, conteneur sans port publié, nettoyage" {
  fichier 2026-11-20
  fichier 2026-11-27
  run "$RACINE/deploy/scripts/jg-restauration-test.sh"
  [ "$status" -eq 0 ]
  [[ "$output" == *"joliment-2026-11-27_0315.dump.age"* ]]
  [[ "$output" == *"Restauration OK : 2 utilisateurs, 14 tables"* ]]
  grep -q "^age -d -i $JG_AGE_IDENTITE" "$JOURNAL_APPELS"
  ligne="$(grep '^podman run' "$JOURNAL_APPELS")"
  [[ "$ligne" == *"--rm"* ]] && [[ "$ligne" == *"--name jg-restauration-"* ]] && [[ "$ligne" == *"pgvector/pgvector:0.8.7-pg16-trixie"* ]]
  [[ "$ligne" != *" -p "* ]] && [[ "$ligne" != *"--publish"* ]]
  grep -q "^podman rm -f -v jg-restauration-" "$JOURNAL_APPELS"
  [ -z "$(ls -A "$TMPDIR")" ]
}

@test "restauration : pg_restore lit le dump monté en lecture seule, jamais par l'entrée standard" {
  fichier 2026-11-27
  run "$RACINE/deploy/scripts/jg-restauration-test.sh"
  [ "$status" -eq 0 ]
  # Le dossier temporaire est monté dans le conteneur : pousser des Go par « exec -i » noie le journal (conmon).
  ligne="$(grep '^podman run' "$JOURNAL_APPELS")"
  [[ "$ligne" == *"-v $TMPDIR/jg-restauration."*":/restauration:ro"* ]]
  ligne="$(grep 'pg_restore' "$JOURNAL_APPELS")"
  [[ "$ligne" == *"/restauration/base.dump"* ]]
  [[ "$ligne" != "podman exec -i "* ]]
}

@test "restauration : table de production absente -> échec, nettoyage fait" {
  fichier 2026-11-27
  FAUX_TABLE_ABSENTE=journal_audit run "$RACINE/deploy/scripts/jg-restauration-test.sh"
  [ "$status" -ne 0 ]
  [[ "$output" == *"table de production absente : journal_audit"* ]]
  grep -q "^podman rm -f -v jg-restauration-" "$JOURNAL_APPELS"
  [ -z "$(ls -A "$TMPDIR")" ]
}

@test "restauration : table du bloc 1a absente (fragment) -> échec, nettoyage fait" {
  fichier 2026-11-27
  FAUX_TABLE_ABSENTE=fragment run "$RACINE/deploy/scripts/jg-restauration-test.sh"
  [ "$status" -ne 0 ]
  [[ "$output" == *"table de production absente : fragment"* ]]
  grep -q "^podman rm -f -v jg-restauration-" "$JOURNAL_APPELS"
}

@test "restauration : les tables du bloc 1a sont vérifiées" {
  fichier 2026-11-27
  run "$RACINE/deploy/scripts/jg-restauration-test.sh"
  [ "$status" -eq 0 ]
  for table in mail piece_jointe document televersement fragment question; do
    grep -q "public.${table}'" "$JOURNAL_APPELS"
  done
}

@test "restauration : table du bloc 2a absente (operation) -> échec, nettoyage fait" {
  fichier 2026-11-27
  FAUX_TABLE_ABSENTE=operation run "$RACINE/deploy/scripts/jg-restauration-test.sh"
  [ "$status" -ne 0 ]
  [[ "$output" == *"table de production absente : operation"* ]]
  grep -q "^podman rm -f -v jg-restauration-" "$JOURNAL_APPELS"
}

@test "restauration : les tables du bloc 2a sont vérifiées" {
  fichier 2026-11-27
  run "$RACINE/deploy/scripts/jg-restauration-test.sh"
  [ "$status" -eq 0 ]
  for table in compte_bancaire bien categorie import_fichier operation regle_categorisation credit echeance_credit; do
    grep -q "public.${table}'" "$JOURNAL_APPELS"
  done
}

@test "restauration : 3 utilisateurs au lieu de 2 -> échec" {
  fichier 2026-11-27
  FAUX_NB_UTILISATEURS=3 run "$RACINE/deploy/scripts/jg-restauration-test.sh"
  [ "$status" -ne 0 ]
  [[ "$output" == *"3 ligne(s) au lieu de 2"* ]]
}

@test "restauration : pg_restore en échec -> échec, nettoyage fait" {
  fichier 2026-11-27
  FAUX_PGRESTORE_CODE=1 run "$RACINE/deploy/scripts/jg-restauration-test.sh"
  [ "$status" -ne 0 ]
  [[ "$output" == *"pg_restore a échoué"* ]]
  grep -q "^podman rm -f -v jg-restauration-" "$JOURNAL_APPELS"
  [ -z "$(ls -A "$TMPDIR")" ]
}
