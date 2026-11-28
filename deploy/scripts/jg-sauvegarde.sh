#!/usr/bin/env bash
# Sauvegarde quotidienne chiffrée de la base Joliment Géré vers le NAS : pg_dump -Fc → age → fichier .partiel → renommage atomique → rotation.
# @author : Jeff Pomponne
#
# Lancé par jg-sauvegarde.timer (utilisateur « joliment »). Rien n'est jamais écrit en local : un échec supprime le .partiel
# et laisse le dossier du NAS inchangé. La clé privée age (JG_AGE_IDENTITE) n'est ni lue ni nécessaire ici.
# Variables : JG_NAS_MONTAGE (ex. /mnt/nas/joliment), JG_AGE_DESTINATAIRE (clé publique age), POSTGRES_USER, POSTGRES_DB.
#   Elles viennent de l'environnement (EnvironmentFile de l'unité systemd) ou, à défaut, de JG_ENV_FICHIER
#   (défaut ~/.config/joliment/joliment.env) dont seules ces quatre clés sont lues, jamais exportées.
# Facultatives : JG_ESPACE_MIN_KIO (1048576 = 1 Gio), JG_MAINTENANT (date de référence pour le nom du fichier, tests),
#   JG_ATTENTE_NAS (600 s) et JG_ATTENTE_DB (300 s) : attente maximale du montage NAS et de PostgreSQL (rattrapage
#   Persistent=true au démarrage après un jour rouge, quand le NAS ou la base ne sont pas encore prêts), JG_PAS (1 s).
# Codes de sortie : 0 OK, 2 NAS non monté (après l'attente), 4 espace insuffisant, 1 autre échec (voir le message).
# Rotation : union des 30 sauvegardes les plus récentes et de la 1re de chacun des 12 mois les plus récents (date Europe/Paris
# lue dans le nom joliment-AAAA-MM-JJ_HHMM.dump.age). Les fichiers qui ne suivent pas ce motif ne sont jamais supprimés.
set -euo pipefail

JG_ENV_FICHIER="${JG_ENV_FICHIER:-$HOME/.config/joliment/joliment.env}"
JG_ESPACE_MIN_KIO="${JG_ESPACE_MIN_KIO:-1048576}"
JG_ATTENTE_NAS="${JG_ATTENTE_NAS:-600}"
JG_ATTENTE_DB="${JG_ATTENTE_DB:-300}"
JG_PAS="${JG_PAS:-1}"
CONTENEUR_DB="systemd-joliment-db"

journal() { printf '[%s] %s\n' "$(date '+%F %T')" "$*"; }
echec() { journal "ERREUR : $1" >&2; exit "${2:-1}"; }

# Rejoue la commande « $2… » toutes les $JG_PAS s jusqu'à ce qu'elle réussisse, pendant au plus $1 s (code 1 sinon).
attendre() {
  local delai="$1" debut=$SECONDS
  shift
  until "$@" >/dev/null 2>&1; do
    ((SECONDS - debut < delai)) || return 1
    sleep "$JG_PAS"
  done
}

# Lit la variable $1 depuis le fichier d'environnement si elle est absente de l'environnement (sans l'exporter).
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
for v in JG_NAS_MONTAGE JG_AGE_DESTINATAIRE POSTGRES_USER POSTGRES_DB; do charger_var "$v"; done

partiel=""
# Quoi qu'il arrive (échec, signal), le .partiel ne reste jamais sur le NAS.
nettoyer() { [ -z "$partiel" ] || rm -f -- "${partiel:?}"; }
trap nettoyer EXIT

# Garde la 1re de chacun des 12 derniers mois et les 30 plus récentes ; supprime le reste (fichiers au motif uniquement).
rotation() {
  local dossier="$1" f mois dernier_mois="" i
  local -a tous=() mois_vus=()
  local -A garder=() premier=()
  mapfile -t tous < <(
    cd "$dossier" && LC_ALL=C find . -maxdepth 1 -type f -name 'joliment-*.dump.age' -printf '%f\n' |
      grep -E '^joliment-[0-9]{4}-[0-9]{2}-[0-9]{2}_[0-9]{4}\.dump\.age$' | LC_ALL=C sort
  )
  for f in "${tous[@]}"; do
    mois="${f:9:7}"
    if [ "$mois" != "$dernier_mois" ]; then
      premier[$mois]="$f"
      mois_vus+=("$mois")
      dernier_mois="$mois"
    fi
  done
  for ((i = ${#tous[@]} > 30 ? ${#tous[@]} - 30 : 0; i < ${#tous[@]}; i++)); do garder[${tous[$i]}]=1; done
  for ((i = ${#mois_vus[@]} > 12 ? ${#mois_vus[@]} - 12 : 0; i < ${#mois_vus[@]}; i++)); do
    garder[${premier[${mois_vus[$i]}]}]=1
  done
  for f in "${tous[@]}"; do
    if [ -z "${garder[$f]:-}" ]; then
      rm -f -- "${dossier:?}/${f:?}"
      journal "Rotation : $f supprimée."
    fi
  done
}

[ -n "${JG_NAS_MONTAGE:-}" ] || echec "JG_NAS_MONTAGE n'est pas défini (voir deploy/env/joliment.env.exemple)."

# 1. Le NAS doit être réellement monté, sinon on écrirait dans le disque local (attente bornée : montage tardif au démarrage).
if ! mountpoint -q "$JG_NAS_MONTAGE"; then
  journal "Attente du partage NAS $JG_NAS_MONTAGE (max ${JG_ATTENTE_NAS} s)…"
  if ! attendre "$JG_ATTENTE_NAS" mountpoint -q "$JG_NAS_MONTAGE"; then
    echec "Partage NAS non monté : aucune sauvegarde écrite (attendu ${JG_ATTENTE_NAS} s)" 2
  fi
fi

# 2. Au moins 1 Gio libre sur le NAS.
libre_kio="$(df -Pk "$JG_NAS_MONTAGE" | awk 'NR==2 {print $4}')"
if ! [[ "$libre_kio" =~ ^[0-9]+$ ]] || ((libre_kio < JG_ESPACE_MIN_KIO)); then
  echec "Espace libre insuffisant sur le NAS (${libre_kio:-inconnu} Kio, minimum ${JG_ESPACE_MIN_KIO} Kio) : aucune sauvegarde écrite" 4
fi

[ -n "${JG_AGE_DESTINATAIRE:-}" ] || echec "JG_AGE_DESTINATAIRE (clé publique age) n'est pas défini."
if [ -z "${POSTGRES_USER:-}" ] || [ -z "${POSTGRES_DB:-}" ]; then echec "POSTGRES_USER et POSTGRES_DB doivent être définis."; fi

# La base peut démarrer après le minuteur (rattrapage au démarrage) : attente bornée de PostgreSQL, rien d'écrit avant.
if ! attendre "$JG_ATTENTE_DB" podman exec "$CONTENEUR_DB" pg_isready -h 127.0.0.1; then
  echec "La base ne répond pas : aucune sauvegarde écrite (attendu ${JG_ATTENTE_DB} s)"
fi

dossier="$JG_NAS_MONTAGE/sauvegardes"
mkdir -p -- "$dossier"
horodatage="$(TZ=Europe/Paris date ${JG_MAINTENANT:+-d "$JG_MAINTENANT"} '+%Y-%m-%d_%H%M')"
final="$dossier/joliment-${horodatage}.dump.age"
partiel="${final}.partiel"

# 3. Dump → chiffrement, directement sur le NAS ; pipefail fait échouer le tout si pg_dump échoue.
journal "Sauvegarde vers $final…"
if ! podman exec "$CONTENEUR_DB" pg_dump -Fc -U "$POSTGRES_USER" -d "$POSTGRES_DB" |
  age -r "$JG_AGE_DESTINATAIRE" -o "$partiel"; then
  echec "pg_dump ou le chiffrement a échoué : sauvegarde abandonnée, rien n'est conservé."
fi
[ -s "$partiel" ] || echec "Le fichier chiffré est vide : sauvegarde abandonnée."

mv -- "$partiel" "$final"
partiel=""
journal "Sauvegarde écrite : $final"

# 4. Rotation, uniquement après une sauvegarde réussie.
rotation "$dossier"
journal "Sauvegarde terminée."
