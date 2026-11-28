// Libellé lisible de l'appareil (« Chrome sur Android ») déduit du User-Agent, pour la liste des sessions.
const SYSTEMES: [RegExp, string][] = [
  [/Android/i, "Android"],
  [/iPhone/i, "iPhone"],
  [/iPad/i, "iPad"],
  [/Windows/i, "Windows"],
  [/Macintosh|Mac OS X/i, "Mac"],
  [/Linux/i, "Linux"],
];

// L'ordre compte : Edge et Opera se déclarent aussi « Chrome », Chrome se déclare aussi « Safari ».
const NAVIGATEURS: [RegExp, string][] = [
  [/Edg\//, "Edge"],
  [/OPR\//, "Opera"],
  [/Firefox\/|FxiOS\//, "Firefox"],
  [/Chrome\/|CriOS\//, "Chrome"],
  [/Safari\//, "Safari"],
];

function trouver(ua: string, table: [RegExp, string][], defaut: string): string {
  return table.find(([motif]) => motif.test(ua))?.[1] ?? defaut;
}

export function decrireAppareil(userAgent: string | null | undefined): string {
  if (!userAgent) return "Appareil inconnu";
  return `${trouver(userAgent, NAVIGATEURS, "Navigateur")} sur ${trouver(userAgent, SYSTEMES, "appareil inconnu")}`;
}
