// Réglages : thème de l'utilisateur et déconnexion (de cet appareil ou de tous).
import { SecoursClaude } from "@/components/secours-claude";
import { SelecteurTheme } from "@/components/selecteur-theme";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { actionDeconnexion, actionDeconnexionPartout } from "@/lib/auth/actions";
import { eq } from "drizzle-orm";
import { exigerSession } from "@/lib/auth/cookie";
import { db } from "@/lib/db";
import { utilisateur as tableUtilisateur } from "@/lib/db/schema";

export default async function PageReglages() {
  const { utilisateur } = await exigerSession();
  // Le réglage du secours n'est pas dans l'utilisateur de session : on le relit en base.
  const [reglage] = await db
    .select({ auto: tableUtilisateur.secoursClaudeAuto })
    .from(tableUtilisateur)
    .where(eq(tableUtilisateur.id, utilisateur.id));
  const theme = utilisateur.theme as "clair" | "sombre" | "systeme";
  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-semibold">Réglages</h1>
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Thème</CardTitle>
        </CardHeader>
        <CardContent>
          <SelecteurTheme themeInitial={theme} />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Assistant</CardTitle>
        </CardHeader>
        <CardContent>
          <SecoursClaude actifInitial={reglage?.auto ?? false} />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Connexion</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3 sm:flex-row">
          <form action={actionDeconnexion}>
            <Button type="submit" variant="outline" className="h-11 w-full px-4 text-base">
              Se déconnecter
            </Button>
          </form>
          <form action={actionDeconnexionPartout}>
            <Button type="submit" variant="outline" className="h-11 w-full px-4 text-base">
              Se déconnecter de tous les appareils
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
