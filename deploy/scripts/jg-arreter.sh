#!/usr/bin/env bash
# Arrêt propre de Joliment Géré avant un jour rouge : application → worker (fin de tâche, jusqu'à 90 s) → base.
# @author : Jeff Pomponne
#
# À lancer en tant qu'utilisateur « joliment ». Chaque étape est journalisée ; si un arrêt échoue, les suivants
# sont tout de même tentés puis le script sort en code 1.
set -euo pipefail

journal() { printf '[%s] %s\n' "$(date '+%F %T')" "$*"; }

echec=0
for unite in joliment-app.service joliment-worker.service joliment-db.service; do
  journal "Arrêt de ${unite}…"
  if systemctl --user stop "$unite"; then
    journal "${unite} arrêté."
  else
    journal "Échec de l'arrêt de ${unite}."
    echec=1
  fi
done

if ((echec)); then
  journal "Arrêt incomplet : vérifier avec « systemctl --user status 'joliment-*' »."
  exit 1
fi
journal "Joliment Géré est arrêté"
