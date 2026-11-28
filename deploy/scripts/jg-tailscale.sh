#!/usr/bin/env bash
# Publie l'application sur le tailnet en HTTPS (tailscale serve) puis contrôle la configuration obtenue.
# @author : Jeff Pomponne
#
# À lancer avec un compte autorisé à piloter Tailscale (ex. : sudo bash deploy/scripts/jg-tailscale.sh).
# Variable : JG_PORT (3010) = port local publié par le quadlet joliment-app.
set -euo pipefail

JG_PORT="${JG_PORT:-3010}"
cible="http://127.0.0.1:${JG_PORT}"

echo "Publication de ${cible} sur le tailnet (HTTPS 443)…"
tailscale serve --bg --https=443 "$cible"

etat="$(tailscale serve status)"
echo "$etat"
if ! grep -qF "127.0.0.1:${JG_PORT}" <<<"$etat"; then
  echo "Contrôle en échec : tailscale serve ne redirige pas vers ${cible}." >&2
  exit 1
fi
echo "Accès tailnet configuré vers ${cible}."
