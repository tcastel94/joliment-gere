// GET /api/sante (public, sans session) : état de la base et du worker, jamais mis en cache.
import { etatSante } from "@/lib/sante";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const { statut, corps } = await etatSante(new Date());
  return Response.json(corps, { status: statut, headers: { "Cache-Control": "no-store" } });
}
