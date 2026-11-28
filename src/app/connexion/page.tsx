// Page de connexion : nom de l'application, accroche et formulaire ; un utilisateur déjà connecté va à l'accueil.
import { redirect } from "next/navigation";
import { sessionCourante } from "@/lib/auth/cookie";
import { FormulaireConnexion } from "./formulaire-connexion";

export default async function PageConnexion() {
  if (await sessionCourante()) redirect("/");
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-6 p-4">
      <div className="flex flex-col items-center gap-2">
        <h1 className="text-3xl font-semibold">Joliment Géré</h1>
        <p>Tout est joliment géré chez nous</p>
        <p className="text-sm tracking-widest text-muted-foreground">J·O·L·I·M·E·N·T</p>
      </div>
      <FormulaireConnexion />
    </main>
  );
}
