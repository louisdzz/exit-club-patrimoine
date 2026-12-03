/**
 * Mon patrimoine : ce que les membres choisissent de partager sur un fonds
 * (serveur seulement).
 *
 * Le membre envoie, fonds par fonds et seulement s'il le décide : le nom du
 * fonds, son année, et deux chiffres « pour 100 € versés ». Jamais un montant
 * en euros. Les autres membres ne voient qu'une médiane, à partir de 3 membres.
 *
 * La lecture ne demande aucun nom de fonds au navigateur : le serveur rend
 * des empreintes, et le navigateur compare avec les siennes.
 */

import { createHash } from "node:crypto";
import { sql } from "@/lib/db";
import { cleFonds, type Partage } from "@/lib/patrimoine";

export const SEUIL = 3;
const MAX_PAR_MEMBRE = 80;

let pret: Promise<void> | null = null;
function schema(): Promise<void> {
  if (!pret) {
    pret = (async () => {
      await sql`
        CREATE TABLE IF NOT EXISTS patrimoine_fonds (
          account_id uuid NOT NULL,
          cle        text NOT NULL,
          nom        text NOT NULL,
          annee      integer,
          rendu      real NOT NULL,
          total      real NOT NULL,
          updated_at timestamptz NOT NULL DEFAULT now(),
          PRIMARY KEY (account_id, cle)
        )`;
    })().catch((e) => {
      pret = null;
      throw e;
    });
  }
  return pret;
}

export const empreinte = (cle: string) => createHash("sha256").update(cle).digest("hex").slice(0, 24);

const mediane = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return Math.round(s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2);
};

export type Depot = { nom: string; annee: number | null; rendu: number; total: number };

/** Vérifie ce que le navigateur envoie. Rend le dépôt, ou une phrase d'erreur. */
export function valider(o: Record<string, unknown>, anneeCourante: number): Depot | string {
  const nom = typeof o.nom === "string" ? o.nom.trim().slice(0, 140) : "";
  if (nom.length < 2 || !cleFonds(nom)) return "Nom de fonds manquant.";
  const annee = o.annee === null || o.annee === undefined ? null : Number(o.annee);
  if (annee !== null && (!Number.isInteger(annee) || annee < 1990 || annee > anneeCourante + 1)) return "Année invalide.";
  const rendu = Number(o.rendu);
  const total = Number(o.total);
  if (!Number.isFinite(rendu) || !Number.isFinite(total) || rendu < 0 || total < rendu || total > 10000) return "Chiffres invalides.";
  return { nom, annee, rendu: Math.round(rendu), total: Math.round(total) };
}

export async function partager(accountId: string, d: Depot): Promise<"ok" | "plein"> {
  await schema();
  const cle = cleFonds(d.nom);
  const [{ n }] = await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM patrimoine_fonds WHERE account_id = ${accountId} AND cle <> ${cle}`;
  if (n >= MAX_PAR_MEMBRE) return "plein";
  await sql`
    INSERT INTO patrimoine_fonds (account_id, cle, nom, annee, rendu, total)
    VALUES (${accountId}, ${cle}, ${d.nom}, ${d.annee}, ${d.rendu}, ${d.total})
    ON CONFLICT (account_id, cle)
    DO UPDATE SET nom = EXCLUDED.nom, annee = EXCLUDED.annee, rendu = EXCLUDED.rendu, total = EXCLUDED.total, updated_at = now()`;
  return "ok";
}

export async function retirer(accountId: string, nom: string): Promise<void> {
  await schema();
  await sql`DELETE FROM patrimoine_fonds WHERE account_id = ${accountId} AND cle = ${cleFonds(nom)}`;
}

/** Tout ce qu'un membre a le droit de voir : des comptes, et des médianes à partir de 3 membres. */
export async function lire(accountId: string): Promise<Partage> {
  await schema();
  type Rang = { account_id: string; cle: string; annee: number | null; rendu: number; total: number };
  const rows: Rang[] = await sql<Rang[]>`
    SELECT account_id, cle, annee, rendu, total FROM patrimoine_fonds LIMIT 50000`;
  const parFonds = new Map<string, Rang[]>();
  const parAnnee = new Map<number, Rang[]>();
  for (const r of rows) {
    parFonds.set(r.cle, [...(parFonds.get(r.cle) ?? []), r]);
    if (r.annee) parAnnee.set(r.annee, [...(parAnnee.get(r.annee) ?? []), r]);
  }
  const fonds: Partage["fonds"] = {};
  for (const [cle, ls] of parFonds) {
    const membres = new Set(ls.map((l) => l.account_id)).size;
    fonds[empreinte(cle)] = membres >= SEUIL ? { membres, rendu: mediane(ls.map((l) => l.rendu)), total: mediane(ls.map((l) => l.total)) } : { membres };
  }
  const annees: Partage["annees"] = {};
  for (const [annee, ls] of parAnnee) {
    const membres = new Set(ls.map((l) => l.account_id)).size;
    const distincts = new Set(ls.map((l) => l.cle)).size;
    if (membres >= SEUIL && distincts >= SEUIL) annees[String(annee)] = { fonds: distincts, rendu: mediane(ls.map((l) => l.rendu)), total: mediane(ls.map((l) => l.total)) };
  }
  return { fonds, annees, moi: rows.filter((r) => r.account_id === accountId).map((r) => empreinte(r.cle)) };
}
