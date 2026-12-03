/**
 * Mon patrimoine : sauvegarde automatique chiffrée (navigateur seulement).
 *
 * Le patrimoine est chiffré dans le navigateur avec un code de récupération
 * que seul le membre connaît, puis envoyé au serveur. Le serveur ne garde
 * qu'une enveloppe illisible : ni l'Exit Club ni personne ne peut la lire
 * sans le code. Le code ne quitte jamais l'appareil.
 *
 * Chiffrement : AES-GCM 256 bits, clé dérivée du code par PBKDF2-SHA-256
 * (210 000 tours, sel aléatoire). Code : 20 caractères, soit 100 bits de hasard.
 */

import { CLE_PROFIL, CLE_STOCKAGE } from "@/lib/patrimoine";

export const CLE_CODE = "ec_patrimoine_code_v1";
export const CLE_SYNC = "ec_patrimoine_sync_v1";
export const EVENEMENT = "ec-patrimoine-change";

const ALPHABET = "23456789ABCDEFGHJKMNPQRSTVWXYZ"; // ni 0/O, ni 1/I/L, ni U
const TOURS = 210_000;

export type Enveloppe = { v: 1; sel: string; iv: string; data: string };
export type CodeLocal = { code: string; note: boolean };
type Contenu = { v: 1; stock: string | null; profil: string | null; transmission?: string | null; protection?: string | null; bilan?: string | null };
const CLE_TRANSMISSION = "ec_patrimoine_transmission_v1";
const CLE_PROTECTION = "ec_patrimoine_protection_v1";
const CLE_BILAN = "ec_patrimoine_bilan_v1";

const b64 = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b)));
const deB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export function genererCode(): string {
  // Tirage sans biais : on écarte les octets au-delà du dernier multiple de 30.
  const limite = 256 - (256 % ALPHABET.length);
  let brut = "";
  while (brut.length < 20)
    for (const o of crypto.getRandomValues(new Uint8Array(32))) if (o < limite && brut.length < 20) brut += ALPHABET[o % ALPHABET.length];
  return brut.match(/.{4}/g)!.join("-");
}

/** Accepte le code tapé avec ou sans tirets, espaces ou minuscules. */
export function normaliserCode(s: string): string | null {
  const c = s.toUpperCase().replace(/[^0-9A-Z]/g, "");
  if (c.length !== 20 || [...c].some((x) => !ALPHABET.includes(x))) return null;
  return c.match(/.{4}/g)!.join("-");
}

async function cle(code: string, sel: Uint8Array) {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(code.replace(/-/g, "")), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: sel as BufferSource, iterations: TOURS, hash: "SHA-256" },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

export async function chiffrer(texte: string, code: string): Promise<Enveloppe> {
  const sel = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await cle(code, sel), new TextEncoder().encode(texte));
  return { v: 1, sel: b64(sel), iv: b64(iv), data: b64(data) };
}

/** Rend le texte, ou null si le code ne correspond pas. */
export async function dechiffrer(e: Enveloppe, code: string): Promise<string | null> {
  try {
    const clair = await crypto.subtle.decrypt({ name: "AES-GCM", iv: deB64(e.iv) }, await cle(code, deB64(e.sel)), deB64(e.data));
    return new TextDecoder().decode(clair);
  } catch {
    return null;
  }
}

export async function empreinte(texte: string): Promise<string> {
  return b64(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(texte)));
}

const lire = (k: string) => {
  try {
    return window.localStorage.getItem(k);
  } catch {
    return null;
  }
};
const ecrire = (k: string, v: string | null) => {
  try {
    if (v === null) window.localStorage.removeItem(k);
    else window.localStorage.setItem(k, v);
  } catch {
    /* stockage indisponible */
  }
};

/** Ce qui est sauvegardé : le patrimoine et le brouillon de départ, tels quels. */
export function contenuLocal(): string | null {
  const stock = lire(CLE_STOCKAGE);
  const profil = lire(CLE_PROFIL);
  if (!stock && !profil) return null;
  const c: Contenu = { v: 1, stock, profil, transmission: lire(CLE_TRANSMISSION), protection: lire(CLE_PROTECTION), bilan: lire(CLE_BILAN) };
  return JSON.stringify(c);
}

export function restaurer(texte: string): boolean {
  try {
    const c = JSON.parse(texte) as Contenu;
    if (c?.v !== 1) return false;
    ecrire(CLE_STOCKAGE, c.stock);
    ecrire(CLE_PROFIL, c.profil);
    if (c.transmission !== undefined) ecrire(CLE_TRANSMISSION, c.transmission);
    if (c.protection !== undefined) ecrire(CLE_PROTECTION, c.protection);
    if (c.bilan !== undefined) ecrire(CLE_BILAN, c.bilan);
    return true;
  } catch {
    return false;
  }
}

export function lireCode(): CodeLocal | null {
  try {
    const c = JSON.parse(lire(CLE_CODE) ?? "null") as CodeLocal | null;
    return c && typeof c.code === "string" ? c : null;
  } catch {
    return null;
  }
}
export const ecrireCode = (c: CodeLocal | null) => ecrire(CLE_CODE, c ? JSON.stringify(c) : null);
export const lireSync = () => lire(CLE_SYNC);
export const ecrireSync = (v: string | null) => ecrire(CLE_SYNC, v);

/** À appeler après chaque écriture du patrimoine : déclenche la sauvegarde. */
export const signalerChangement = () => {
  try {
    window.dispatchEvent(new Event(EVENEMENT));
  } catch {
    /* rendu serveur */
  }
};
