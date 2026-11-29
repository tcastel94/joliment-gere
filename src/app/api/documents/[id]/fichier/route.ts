// GET /api/documents/<id>/fichier : sert l'original du document depuis Paperless, en flux (jamais chargé en mémoire).
// 401 sans session valide (pas de redirection), 404 si le document est inconnu ou remplacé, 503 si Paperless est
// indisponible. Le nom du fichier n'est jamais journalisé. Jamais de cache : le fichier est privé.
import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { sessionCourante } from "@/lib/auth/cookie";
import { db } from "@/lib/db";
import { document } from "@/lib/db/schema";
import { obtenirClientPaperless } from "@/lib/paperless/client";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ENTETES_JSON = { "Cache-Control": "private, no-store" };

export async function GET(requete: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await sessionCourante())) {
    return NextResponse.json({ erreur: "Connexion requise." }, { status: 401, headers: ENTETES_JSON });
  }
  const { id } = await params;
  const [d] = UUID.test(id)
    ? await db.select({ paperlessId: document.paperlessId, remplacePar: document.remplacePar }).from(document).where(eq(document.id, id))
    : [];
  if (!d || d.remplacePar) return NextResponse.json({ erreur: "Document introuvable." }, { status: 404, headers: ENTETES_JSON });

  const indisponible = () =>
    NextResponse.json({ erreur: "Le document n'est pas disponible pour le moment. Réessayez plus tard." }, { status: 503, headers: ENTETES_JSON });
  try {
    const client = await obtenirClientPaperless();
    if (!client) return indisponible();
    const original = await client.telechargerOriginal(d.paperlessId, requete.signal);
    return new Response(original.contenu, {
      headers: {
        "Content-Type": original.type,
        "Content-Disposition": "inline",
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    console.error("[documents] fichier indisponible");
    return indisponible();
  }
}
