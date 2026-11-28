// Utilitaire d'interface (shadcn) : fusionne des classes CSS Tailwind sans doublons contradictoires.
import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...entrees: ClassValue[]): string {
  return twMerge(clsx(entrees));
}
