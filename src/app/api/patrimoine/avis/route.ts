/**
 * Mon patrimoine : la note des membres sur leurs établissements.
 *
 * Une note de 1 à 5 étoiles par membre et par établissement, donnée d'un clic.
 * GET rend la synthèse de tous les établissements (jamais une note seule :
 * la moyenne n'apparaît qu'à partir de 3 membres) et les notes du membre
 * connecté. Le serveur ne reçoit que ce que le membre choisit de noter : son
 * patrimoine, lui, reste chiffré dans son navigateur.
 */
import { NextResponse } from "next/server";
import { getAnnuaireAccess } from "@/lib/annuaire-access";
import { isThrottled, recordFailure, sql } from "@/lib/db";
import { BOITE_ALERTES, sendEmail } from "@/lib/email";

export const runtime = "nodejs";

const SEUIL = 3;
const CLE = /^[a-z0-9][a-z0-9:-]{1,129}$/;

const json = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });

let pret: Promise<void> | null = null;
function schema(): Promise<void> {
  if (!pret) {
    pret = (async () => {
      await sql`
        CREATE TABLE IF NOT EXISTS patrimoine_avis (
          account_id    uuid NOT NULL,
          etablissement text NOT NULL,
          etoiles       smallint NOT NULL CHECK (etoiles BETWEEN 1 AND 5),
          updated_at    timestamptz NOT NULL DEFAULT now(),
          PRIMARY KEY (account_id, etablissement)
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

export async function GET() {
  try {
    const s = await membre();
    if (!s) return json({ error: "Réservé aux membres." }, 403);
    await schema();
    const tous = await sql<{ etablissement: string; n: number; moyenne: number; maj: string }[]>`
      SELECT etablissement, count(*)::int AS n, avg(etoiles)::float AS moyenne, max(updated_at)::text AS maj
      FROM patrimoine_avis GROUP BY etablissement`;
    const miens = await sql<{ etablissement: string; etoiles: number }[]>`
      SELECT etablissement, etoiles FROM patrimoine_avis WHERE account_id = ${s.sub}`;
    const syntheses: Record<string, { n: number; moyenne: number | null; maj: string }> = {};
    for (const r of tous) syntheses[r.etablissement] = { n: r.n, moyenne: r.n >= SEUIL ? Math.round(r.moyenne * 10) / 10 : null, maj: r.maj };
    return json({ seuil: SEUIL, syntheses, miens: Object.fromEntries(miens.map((r) => [r.etablissement, r.etoiles])) });
  } catch {
    return json({ error: "Service momentanément indisponible." }, 503);
  }
}

export async function POST(req: Request) {
  if (req.headers.get("origin") !== new URL(req.url).origin) return json({ error: "Origine refusée." }, 403);
  const text = await req.text();
  if (text.length > 500) return json({ error: "Requête trop longue." }, 413);
  try {
    const s = await membre();
    if (!s) return json({ error: "Réservé aux membres." }, 403);
    const seau = `patavis:${s.sub}`;
    if (await isThrottled(seau, 120)) return json({ error: "Trop de notes d'un coup, réessayer plus tard." }, 429);
    await recordFailure(seau);
    let b: { etablissement?: unknown; etoiles?: unknown };
    try {
      b = JSON.parse(text);
    } catch {
      return json({ error: "Requête invalide." }, 400);
    }
    const cle = String(b.etablissement ?? "");
    const etoiles = Number(b.etoiles);
    if (!CLE.test(cle) || !Number.isInteger(etoiles) || etoiles < 1 || etoiles > 5) return json({ error: "Note invalide." }, 400);
    await schema();
    await sql`
      INSERT INTO patrimoine_avis (account_id, etablissement, etoiles)
      VALUES (${s.sub}, ${cle}, ${etoiles})
      ON CONFLICT (account_id, etablissement) DO UPDATE SET etoiles = EXCLUDED.etoiles, updated_at = now()`;
    // Alerte à Louis, sans l'identité du membre : la note reste anonyme.
    await sendEmail({
      to: BOITE_ALERTES,
      subject: `⭐ [Notes] ${cle} : ${etoiles} étoile${etoiles > 1 ? "s" : ""}`,
      html: `<p style="font-family:Helvetica,Arial,sans-serif">Note anonyme déposée dans l'app : <b>${cle}</b>, ${etoiles} sur 5.</p>`,
    }).catch(() => false);
    return json({ ok: true });
  } catch {
    return json({ error: "Service momentanément indisponible. Rien n'a été enregistré." }, 503);
  }
}

/** Le membre efface toutes ses étoiles. */
export async function DELETE(req: Request) {
  if (req.headers.get("origin") !== new URL(req.url).origin) return json({ error: "Origine refusée." }, 403);
  try {
    const s = await membre();
    if (!s) return json({ error: "Réservé aux membres." }, 403);
    await schema();
    const rows = await sql`DELETE FROM patrimoine_avis WHERE account_id = ${s.sub} RETURNING etablissement`;
    return json({ ok: true, supprimees: rows.length });
  } catch {
    return json({ error: "Service momentanément indisponible." }, 503);
  }
}
