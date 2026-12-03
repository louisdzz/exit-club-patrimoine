import { NextResponse } from "next/server";
import { getAnnuaireAccess } from "@/lib/annuaire-access";
import { isThrottled, recordFailure } from "@/lib/db";
import { lire, partager, retirer, valider } from "@/lib/patrimoine-fonds";

export const runtime = "nodejs";

const json = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });

async function membre() {
  const access = await getAnnuaireAccess();
  return access.session && (access.kind === "member" || access.kind === "admin") ? access.session : null;
}

/** Ce que les membres ont partagé : des comptes et des médianes. Le navigateur n'envoie aucun nom de fonds. */
export async function GET() {
  try {
    const session = await membre();
    if (!session) return json({ error: "Réservé aux membres actifs de l'Exit Club." }, 403);
    return json(await lire(session.sub));
  } catch {
    return json({ error: "Service momentanément indisponible." }, 503);
  }
}

/** Partager ou retirer un fonds. Rien ne part sans un clic du membre sur ce fonds. */
export async function POST(req: Request) {
  if (req.headers.get("origin") !== new URL(req.url).origin) return json({ error: "Origine refusée." }, 403);
  const text = await req.text();
  if (text.length > 2000) return json({ error: "Requête trop longue." }, 413);
  try {
    const session = await membre();
    if (!session) return json({ error: "Réservé aux membres actifs de l'Exit Club." }, 403);
    const bucket = `patfonds:${session.sub}`;
    if (await isThrottled(bucket, 120)) return json({ error: "Trop de changements, réessayer plus tard." }, 429);
    await recordFailure(bucket);
    let data: Record<string, unknown>;
    try {
      data = JSON.parse(text);
    } catch {
      return json({ error: "Requête invalide." }, 400);
    }
    if (data.action === "retirer") {
      if (typeof data.nom !== "string") return json({ error: "Nom de fonds manquant." }, 400);
      await retirer(session.sub, data.nom);
    } else if (data.action === "partager") {
      const depot = valider(data, new Date().getFullYear());
      if (typeof depot === "string") return json({ error: depot }, 400);
      if ((await partager(session.sub, depot)) === "plein") return json({ error: "Trop de fonds partagés." }, 400);
    } else {
      return json({ error: "Action inconnue." }, 400);
    }
    return json(await lire(session.sub));
  } catch {
    return json({ error: "Service momentanément indisponible. Rien n'a été enregistré." }, 503);
  }
}
