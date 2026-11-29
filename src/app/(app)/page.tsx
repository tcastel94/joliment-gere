// Accueil : salutation, champ « Poser une question » (ouvre l'écran Questions, champ prérempli) et, tant qu'il n'y a
// rien à faire, un message rassurant.
import { exigerSession } from "@/lib/auth/cookie";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export default async function PageAccueil() {
  const { utilisateur } = await exigerSession();
  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-semibold">Bonjour {utilisateur.nomAffiche}</h1>
      {/* GET vers /questions?q=… : la question n'est posée qu'après le bouton « Demander » de l'écran suivant. */}
      <form action="/questions" method="get" className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <div className="flex flex-1 flex-col gap-2">
          <Label htmlFor="q" className="text-base">
            Poser une question
          </Label>
          <Input id="q" name="q" required maxLength={1000} placeholder="Par exemple : quand expire le contrat d'assurance ?" className="h-11 text-base" />
        </div>
        <Button type="submit" className="h-11 px-5 text-base">
          Poser la question
        </Button>
      </form>
      <p className="rounded-xl border bg-card p-6 text-lg text-card-foreground">
        Rien à faire pour l&apos;instant. Tout est joliment géré.
      </p>
    </div>
  );
}
