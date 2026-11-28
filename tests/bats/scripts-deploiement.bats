#!/usr/bin/env bats
# Tests des scripts de déploiement (deploy/scripts) avec de faux binaires placés en tête du PATH :
# systemctl, podman, curl et tailscale consignent leurs arguments dans $JOURNAL_APPELS.

setup() {
  RACINE="$(cd "$BATS_TEST_DIRNAME/../.." && pwd)"
  FAUX="$BATS_TEST_TMPDIR/bin"
  mkdir -p "$FAUX"
  export JOURNAL_APPELS="$BATS_TEST_TMPDIR/appels.log"
  : >"$JOURNAL_APPELS"
  export PATH="$FAUX:$PATH"
  export JG_PAS=0.1 JG_ATTENTE_DB=1 JG_ATTENTE_SANTE=1 JG_PORT=3010
  # Faux binaire : consigne « nom arguments », puis exécute le code de $FAUX_<NOM>_CODE (0 par défaut).
  for nom in systemctl podman curl tailscale; do
    cat >"$FAUX/$nom" <<'FIN'
#!/usr/bin/env bash
nom="$(basename "$0")"
echo "$nom $*" >>"$JOURNAL_APPELS"
var="FAUX_${nom^^}_CODE"
[ -z "${!var:-}" ] || exit "${!var}"
if [ "$nom" = curl ]; then echo '{"etat":"ok","base":"ok","worker":"ok"}'; fi
if [ "$nom" = tailscale ] && [ "$1" = serve ] && [ "${2:-}" = status ]; then echo "https://clawhost.exemple.test (tailnet only)
|-- / proxy http://127.0.0.1:3010"; fi
exit 0
FIN
    chmod +x "$FAUX/$nom"
  done
}

@test "jg-demarrer : base muette -> code 3 et message" {
  FAUX_PODMAN_CODE=1 run bash "$RACINE/deploy/scripts/jg-demarrer.sh"
  [ "$status" -eq 3 ]
  [[ "$output" == *"La base ne répond pas après 1 s"* ]]
  # Ni worker ni application n'ont été lancés.
  ! grep -q "joliment-worker" "$JOURNAL_APPELS"
  ! grep -q "joliment-app" "$JOURNAL_APPELS"
}

@test "jg-demarrer : chemin nominal -> démarré, ordre db, worker, app" {
  run bash "$RACINE/deploy/scripts/jg-demarrer.sh"
  [ "$status" -eq 0 ]
  [[ "$output" == *"Joliment Géré est démarré"* ]]
  grep -n "^podman exec systemd-joliment-db pg_isready -h 127.0.0.1" "$JOURNAL_APPELS"
  run grep '^systemctl' "$JOURNAL_APPELS"
  [ "${lines[0]}" = "systemctl --user start joliment-db.service" ]
  [ "${lines[1]}" = "systemctl --user start joliment-worker.service" ]
  [ "${lines[2]}" = "systemctl --user start joliment-app.service" ]
  grep -q "curl .*http://127.0.0.1:3010/api/sante" "$JOURNAL_APPELS"
}

@test "jg-demarrer : application non saine -> code 5" {
  FAUX_CURL_CODE=22 run bash "$RACINE/deploy/scripts/jg-demarrer.sh"
  [ "$status" -eq 5 ]
  [[ "$output" == *"n'est pas saine après 1 s"* ]]
}

@test "jg-arreter : systemctl appelé dans l'ordre app, worker, db" {
  run bash "$RACINE/deploy/scripts/jg-arreter.sh"
  [ "$status" -eq 0 ]
  run cat "$JOURNAL_APPELS"
  [ "${lines[0]}" = "systemctl --user stop joliment-app.service" ]
  [ "${lines[1]}" = "systemctl --user stop joliment-worker.service" ]
  [ "${lines[2]}" = "systemctl --user stop joliment-db.service" ]
  [ "${#lines[@]}" -eq 3 ]
}

@test "jg-arreter : un échec n'empêche pas les arrêts suivants mais sort en erreur" {
  FAUX_SYSTEMCTL_CODE=1 run bash "$RACINE/deploy/scripts/jg-arreter.sh"
  [ "$status" -eq 1 ]
  [[ "$output" == *"Échec de l'arrêt de joliment-app.service"* ]]
  [ "$(grep -c '^systemctl --user stop' "$JOURNAL_APPELS")" -eq 3 ]
}

@test "jg-tailscale : serve puis contrôle du statut" {
  run bash "$RACINE/deploy/scripts/jg-tailscale.sh"
  [ "$status" -eq 0 ]
  run cat "$JOURNAL_APPELS"
  [ "${lines[0]}" = "tailscale serve --bg --https=443 http://127.0.0.1:3010" ]
  [ "${lines[1]}" = "tailscale serve status" ]
}

@test "jg-tailscale : statut sans la bonne cible -> échec" {
  # Statut factice qui ne mentionne pas le port attendu.
  JG_PORT=3999 run bash "$RACINE/deploy/scripts/jg-tailscale.sh"
  [ "$status" -eq 1 ]
}

@test "shellcheck : aucun avertissement sur deploy/scripts/*.sh" {
  run shellcheck "$RACINE"/deploy/scripts/*.sh
  [ "$status" -eq 0 ]
}
