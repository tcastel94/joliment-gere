"use client";
// Enregistre le service worker (page de pause hors ligne) ; uniquement en production pour ne pas gêner le développement.
import { useEffect } from "react";

export function EnregistrerSw() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {
      // Sans service worker l'appli fonctionne normalement : seule la page de pause hors ligne manquera.
    });
  }, []);
  return null;
}
