/**
 * Mon patrimoine : sauvegarde chiffrée du membre.
 *
 * Le serveur reçoit et rend une enveloppe chiffrée dans le navigateur. Il ne
 * détient pas le code : il ne peut ni la lire, ni la déchiffrer. Un membre ne
 * lit et n'écrit que la sienne.
 */
import { NextResponse } from "next/server";
import { getAnnuaireAccess } from "@/lib/annuaire-access";
import { isThrottled, recordFailure, sql } from "@/lib/db";

export const runtime = "nodejs";

const MAX = 1_500_000;
const B64 = /^[A-Za-z0-9+/]+={0,2}$/;

const json = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });

let pret: Promise<void> | null = null;
function schema(): Promise<void> {
  if (!pret) {
    pret = (async () => {
      await sql`
        CREATE TABLE IF NOT EXISTS patrimoine_coffre (
          account_id uuid PRIMARY KEY,
          enveloppe  text NOT NULL,
          updated_at timestamptz NOT NULL DEFAULT now()
        )`;
    })().catch((e) => {
      pret = null;
      throw e;
    });
  }
  return pret;
}

async function membre() {
  const access = await getAnnuaireAccess();
  return access.session && (access.kind === "member" || access.kind === "admin") ? access.session : null;
}

function valide(o: unknown): string | null {
  if (!o || typeof o !== "object") return null;
  const e = o as Record<string, unknown>;
  if (e.v !== 1) return null;
  for (const k of ["sel", "iv", "data"]) if (typeof e[k] !== "string" || !B64.test(e[k] as string)) return null;
  return JSON.stringify({ v: 1, sel: e.sel, iv: e.iv, data: e.data });
}

export async function GET() {
  try {
    const s = await membre();
    if (!s) return json({ error: "Réservé aux membres actifs de l'Exit Club." }, 403);
    await schema();
    const [r] = await sql<{ enveloppe: string; updated_at: string }[]>`
      SELECT enveloppe, updated_at FROM patrimoine_coffre WHERE account_id = ${s.sub}`;
    return json(r ? { enveloppe: JSON.parse(r.enveloppe), date: r.updated_at } : { enveloppe: null });
  } catch {
    return json({ error: "Service momentanément indisponible." }, 503);
  }
}

export async function PUT(req: Request) {
  if (req.headers.get("origin") !== new URL(req.url).origin) return json({ error: "Origine refusée." }, 403);
  const text = await req.text();
  if (text.length > MAX) return json({ error: "Sauvegarde trop lourde." }, 413);
  try {
    const s = await membre();
    if (!s) return json({ error: "Réservé aux membres actifs de l'Exit Club." }, 403);
    const bucket = `patcoffre:${s.sub}`;
    if (await isThrottled(bucket, 240)) return json({ error: "Trop de sauvegardes, réessayer plus tard." }, 429);
    await recordFailure(bucket);
    let o: unknown;
    try {
      o = JSON.parse(text);
    } catch {
      return json({ error: "Requête invalide." }, 400);
    }
    const env = valide(o);
    if (!env) return json({ error: "Enveloppe invalide." }, 400);
    await schema();
    await sql`
      INSERT INTO patrimoine_coffre (account_id, enveloppe) VALUES (${s.sub}, ${env})
      ON CONFLICT (account_id) DO UPDATE SET enveloppe = EXCLUDED.enveloppe, updated_at = now()`;
    return json({ ok: true });
  } catch {
    return json({ error: "Service momentanément indisponible." }, 503);
  }
}

export async function DELETE(req: Request) {
  if (req.headers.get("origin") !== new URL(req.url).origin) return json({ error: "Origine refusée." }, 403);
  try {
    const s = await membre();
    if (!s) return json({ error: "Réservé aux membres actifs de l'Exit Club." }, 403);
    await schema();
    await sql`DELETE FROM patrimoine_coffre WHERE account_id = ${s.sub}`;
    return json({ ok: true });
  } catch {
    return json({ error: "Service momentanément indisponible." }, 503);
  }
}
