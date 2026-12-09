#!/usr/bin/env bash
# Test de restauration mensuel : déchiffre la sauvegarde la plus récente du NAS, la restaure dans un pgvector/pgvector:0.8.7-pg16-trixie jetable
# et vérifie les tables de production et les 2 comptes. Une sauvegarde jamais restaurée n'est pas une sauvegarde.
# @author : Jeff Pomponne
#
# Variables : JG_NAS_MONTAGE, JG_AGE_IDENTITE (chemin de la clé privée age, 0600, hors du NAS), POSTGRES_USER, POSTGRES_DB,
#   lues dans l'environnement (EnvironmentFile) ou dans JG_ENV_FICHIER (défaut ~/.config/joliment/joliment.env), sans export.
# Facultatives : JG_ATTENTE_NAS (600 s, attente du montage NAS, utile au rattrapage après un jour rouge),
#   JG_ATTENTE_DB (60 s, attente du PostgreSQL temporaire), JG_PAS (1 s), TMPDIR.
# Le conteneur temporaire n'a aucun port publié, un nom aléatoire et --rm ; conteneur et fichier déchiffré sont toujours
# supprimés (trap). Le fichier déchiffré lui est monté en lecture seule (/restauration) : pg_restore le lit sur place.
# Codes de sortie : 0 OK, 1 échec (message explicite).
set -euo pipefail

JG_ENV_FICHIER="${JG_ENV_FICHIER:-$HOME/.config/joliment/joliment.env}"
JG_ATTENTE_NAS="${JG_ATTENTE_NAS:-600}"
JG_ATTENTE_DB="${JG_ATTENTE_DB:-60}"
JG_PAS="${JG_PAS:-1}"
IMAGE="docker.io/pgvector/pgvector:0.8.7-pg16-trixie"
# Socle (bloc 0), documents et assistant (bloc 1a), puis comptes (bloc 2a).
TABLES_ATTENDUES=(
  utilisateur session journal_audit secret execution_tache
  mail piece_jointe document televersement fragment question
  compte_bancaire bien categorie import_fichier operation regle_categorisation credit echeance_credit
)

journal() { printf '[%s] %s\n' "$(date '+%F %T')" "$*"; }
echec() { journal "ÉCHEC de la restauration : $1" >&2; exit 1; }

# Rejoue la commande « $2… » toutes les $JG_PAS s jusqu'à ce qu'elle réussisse, pendant au plus $1 s (code 1 sinon).
attendre() {
  local delai="$1" debut=$SECONDS
  shift
  until "$@" >/dev/null 2>&1; do
    ((SECONDS - debut < delai)) || return 1
    sleep "$JG_PAS"
  done
}

charger_var() {
  local nom="$1" ligne
  [ -z "${!nom:-}" ] || return 0
  [ -f "$JG_ENV_FICHIER" ] || return 0
  ligne="$(grep -m1 "^${nom}=" "$JG_ENV_FICHIER" || true)"
  [ -n "$ligne" ] || return 0
  ligne="${ligne#*=}"
  ligne="${ligne%\"}"; ligne="${ligne#\"}"
  printf -v "$nom" '%s' "$ligne"
}
for v in JG_NAS_MONTAGE JG_AGE_IDENTITE POSTGRES_USER POSTGRES_DB; do charger_var "$v"; done

conteneur=""
tmp=""
# -v : l'image PostgreSQL déclare un volume de données ; sans lui, chaque test laisserait un volume anonyme de la taille de la base.
nettoyer() {
  [ -z "$conteneur" ] || podman rm -f -v "$conteneur" >/dev/null 2>&1 || true
  [ -z "$tmp" ] || rm -rf -- "${tmp:?}"
}
trap nettoyer EXIT

[ -n "${JG_NAS_MONTAGE:-}" ] || echec "JG_NAS_MONTAGE n'est pas défini."
[ -n "${JG_AGE_IDENTITE:-}" ] || echec "JG_AGE_IDENTITE (chemin de la clé privée age) n'est pas défini."
[ -r "$JG_AGE_IDENTITE" ] || echec "clé privée age illisible : $JG_AGE_IDENTITE"
if [ -z "${POSTGRES_USER:-}" ] || [ -z "${POSTGRES_DB:-}" ]; then echec "POSTGRES_USER et POSTGRES_DB doivent être définis."; fi

# Le NAS peut être monté après le démarrage du minuteur (rattrapage) : attente bornée avant de chercher la sauvegarde.
if ! mountpoint -q "$JG_NAS_MONTAGE"; then
  journal "Attente du partage NAS $JG_NAS_MONTAGE (max ${JG_ATTENTE_NAS} s)…"
  attendre "$JG_ATTENTE_NAS" mountpoint -q "$JG_NAS_MONTAGE" || echec "partage NAS non monté (attendu ${JG_ATTENTE_NAS} s)."
fi

# Sauvegarde la plus récente (le nom contient la date : le tri lexicographique est chronologique).
sauvegarde="$(LC_ALL=C find "$JG_NAS_MONTAGE/sauvegardes" -maxdepth 1 -type f -name 'joliment-*.dump.age' 2>/dev/null | LC_ALL=C sort | tail -n 1)"
[ -n "$sauvegarde" ] || echec "aucune sauvegarde .dump.age trouvée dans $JG_NAS_MONTAGE/sauvegardes"
journal "Sauvegarde testée : $sauvegarde"

umask 077
tmp="$(mktemp -d "${TMPDIR:-/tmp}/jg-restauration.XXXXXX")"
age -d -i "$JG_AGE_IDENTITE" -o "$tmp/base.dump" "$sauvegarde" || echec "déchiffrement impossible (mauvaise clé ?)."
[ -s "$tmp/base.dump" ] || echec "le fichier déchiffré est vide."

conteneur="jg-restauration-$$-${RANDOM}"
journal "Démarrage du conteneur temporaire $conteneur…"
# Le dump est monté, pas envoyé par « podman exec -i » : pousser plusieurs Go dans l'entrée standard fait écrire à conmon
# des dizaines de milliers de « Failed to write container stdin », qui noient le journal (et le résultat de ce test).
podman run -d --rm --name "$conteneur" \
  -v "$tmp:/restauration:ro" \
  -e POSTGRES_USER="$POSTGRES_USER" -e POSTGRES_DB="$POSTGRES_DB" -e POSTGRES_PASSWORD="$(head -c 18 /dev/urandom | base64)" \
  "$IMAGE" >/dev/null || echec "impossible de démarrer le conteneur $IMAGE."

attendre "$JG_ATTENTE_DB" podman exec "$conteneur" pg_isready -h 127.0.0.1 ||
  echec "PostgreSQL temporaire muet après ${JG_ATTENTE_DB} s."

sql() { podman exec "$conteneur" psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -tA -c "$1"; }

journal "Restauration (pg_restore)…"
podman exec "$conteneur" pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --no-owner --exit-on-error /restauration/base.dump ||
  echec "pg_restore a échoué."

for table in "${TABLES_ATTENDUES[@]}"; do
  [ "$(sql "select to_regclass('public.${table}') is not null")" = "t" ] || echec "table de production absente : ${table}"
done
utilisateurs="$(sql 'select count(*) from utilisateur')"
[ "$utilisateurs" = "2" ] || echec "utilisateur contient ${utilisateurs} ligne(s) au lieu de 2."
tables="$(sql "select count(*) from information_schema.tables where table_schema='public' and table_type='BASE TABLE'")"

echo "Restauration OK : ${utilisateurs} utilisateurs, ${tables} tables"
