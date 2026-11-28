#!/usr/bin/env bash
# Démarrage de Joliment Géré après un jour rouge : base → attente PostgreSQL → worker → application → attente /api/sante.
# @author : Jeff Pomponne
#
# À lancer en tant qu'utilisateur « joliment » : sudo -iu joliment bash deploy/scripts/jg-demarrer.sh
# Variables (toutes facultatives) : JG_PORT (3010), JG_ATTENTE_DB (60 s), JG_ATTENTE_SANTE (120 s), JG_PAS (1 s).
# Codes de sortie : 0 démarré, 3 base muette, 5 application non saine, 1 autre échec (voir le message).
set -euo pipefail

JG_PORT="${JG_PORT:-3010}"
JG_ATTENTE_DB="${JG_ATTENTE_DB:-60}"
JG_ATTENTE_SANTE="${JG_ATTENTE_SANTE:-120}"
JG_PAS="${JG_PAS:-1}"

journal() { printf '[%s] %s\n' "$(date '+%F %T')" "$*"; }

# Démarre une unité systemd utilisateur ; arrêt immédiat (code 1) si systemd refuse.
demarrer_unite() {
  journal "Démarrage de $1…"
  if ! systemctl --user start "$1"; then
    journal "Échec du démarrage de $1 (voir : journalctl --user -u $1)."
    exit 1
  fi
}

# Attend (max $2 s) que la commande $1 réussisse, en la rejouant toutes les $JG_PAS secondes.
attendre() {
  local commande="$1" delai="$2" debut=$SECONDS
  until eval "$commande" >/dev/null 2>&1; do
    if ((SECONDS - debut >= delai)); then
      return 1
    fi
    sleep "$JG_PAS"
  done
}

demarrer_unite joliment-db.service
journal "Attente de PostgreSQL (max ${JG_ATTENTE_DB} s)…"
if ! attendre "podman exec systemd-joliment-db pg_isready -h 127.0.0.1" "$JG_ATTENTE_DB"; then
  journal "La base ne répond pas après ${JG_ATTENTE_DB} s"
  exit 3
fi
journal "La base répond."

demarrer_unite joliment-worker.service
demarrer_unite joliment-app.service

journal "Attente de l'application (max ${JG_ATTENTE_SANTE} s)…"
if ! attendre "curl -fsS http://127.0.0.1:${JG_PORT}/api/sante | grep -q '\"etat\":\"ok\"'" "$JG_ATTENTE_SANTE"; then
  journal "L'application n'est pas saine après ${JG_ATTENTE_SANTE} s (http://127.0.0.1:${JG_PORT}/api/sante)"
  exit 5
fi
journal "Joliment Géré est démarré"
