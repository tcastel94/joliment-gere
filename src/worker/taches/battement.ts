// Tâche « battement » : réussit toutes les 5 min sans autre effet ; sa dernière réussite prouve que le worker tourne.
import type { DefinitionTache } from "@/worker/planificateur";

export const NOM_BATTEMENT = "battement";
export const INTERVALLE_BATTEMENT_MINUTES = 5;

export const battement: DefinitionTache = {
  nom: NOM_BATTEMENT,
  intervalleMinutes: INTERVALLE_BATTEMENT_MINUTES,
  executer: async () => {},
};
