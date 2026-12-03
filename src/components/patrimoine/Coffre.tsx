"use client";

/**
 * Sauvegarde automatique chiffrée : le hook et ses trois affichages
 * (code à noter, restauration sur un nouvel appareil, ligne d'état).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import {
  EVENEMENT,
  chiffrer,
  contenuLocal,
  dechiffrer,
  ecrireCode,
  ecrireSync,
  empreinte,
  genererCode,
  lireCode,
  lireSync,
  normaliserCode,
  restaurer,
  type CodeLocal,
  type Enveloppe,
} from "@/lib/patrimoine-coffre";

type Etat = "inconnu" | "indispo" | "attente" | "actif" | "local";
const URL_COFFRE = "/api/patrimoine/coffre";
/** Choix du membre : rien n'est envoyé à l'Exit Club, même chiffré. */
const CLE_LOCAL = "ec_patrimoine_sans_sauvegarde_v1";
/** Dernier rappel « le code est-il bien rangé ? », une fois par mois. */
const CLE_RAPPEL = "ec_patrimoine_rappel_code_v1";
const lireLS = (k: string) => {
  try {
    return window.localStorage.getItem(k);
  } catch {
    return null;
  }
};
const ecrireLS = (k: string, v: string | null) => {
  try {
    if (v === null) window.localStorage.removeItem(k);
    else window.localStorage.setItem(k, v);
  } catch {
    /* stockage indisponible */
  }
};

export function useCoffre() {
  const [etat, setEtat] = useState<Etat>("inconnu");
  const [distante, setDistante] = useState<Enveloppe | null>(null);
  const [code, setCode] = useState<CodeLocal | null>(null);
  const [aJour, setAJour] = useState(false);
  const etatRef = useRef<Etat>("inconnu");
  const minuteur = useRef<number | undefined>(undefined);

  const poser = (e: Etat) => {
    etatRef.current = e;
    setEtat(e);
  };

  const envoyer = useCallback(async () => {
    if (etatRef.current !== "actif") return;
    const texte = contenuLocal();
    if (!texte) return;
    let c = lireCode();
    if (!c) {
      c = { code: genererCode(), note: false };
      ecrireCode(c);
      setCode(c);
    }
    const h = await empreinte(texte + c.code);
    if (h === lireSync()) return setAJour(true);
    setAJour(false);
    const r = await fetch(URL_COFFRE, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(await chiffrer(texte, c.code)),
    });
    if (r.ok) {
      ecrireSync(h);
      setAJour(true);
    }
  }, []);

  const planifier = useCallback(() => {
    window.clearTimeout(minuteur.current);
    minuteur.current = window.setTimeout(() => void envoyer().catch(() => {}), 1200);
  }, [envoyer]);

  useEffect(() => {
    let fini = false;
    (async () => {
      if (lireLS(CLE_LOCAL) === "1") return poser("local");
      try {
        const r = await fetch(URL_COFFRE, { cache: "no-store" });
        if (!r.ok) return poser("indispo");
        const { enveloppe } = (await r.json()) as { enveloppe: Enveloppe | null };
        if (fini) return;
        const c = lireCode();
        setCode(c);
        setDistante(enveloppe);
        // Un code local : cet appareil sauvegarde déjà. Sinon, s'il existe une
        // sauvegarde, on propose d'abord de la retrouver avant d'écrire dessus.
        if (!c && enveloppe) return poser("attente");
        poser("actif");
        planifier();
      } catch {
        poser("indispo");
      }
    })();
    window.addEventListener(EVENEMENT, planifier);
    return () => {
      fini = true;
      window.removeEventListener(EVENEMENT, planifier);
      window.clearTimeout(minuteur.current);
    };
  }, [planifier]);

  /** Rend un message d'erreur, ou recharge la page avec le patrimoine retrouvé. */
  const retrouver = async (saisie: string): Promise<string | null> => {
    const c = normaliserCode(saisie);
    if (!c || !distante) return "Ce code ne correspond pas.";
    const texte = await dechiffrer(distante, c);
    if (!texte || !restaurer(texte)) return "Ce code ne correspond pas.";
    ecrireCode({ code: c, note: true });
    ecrireSync(await empreinte(texte + c));
    window.location.reload();
    return null;
  };

  const repartir = () => {
    const c = { code: genererCode(), note: false };
    ecrireCode(c);
    ecrireSync(null);
    setCode(c);
    poser("actif");
    planifier();
  };

  const noter = () => {
    const c = lireCode();
    if (!c) return;
    const n = { ...c, note: true };
    ecrireCode(n);
    setCode(n);
  };

  const effacer = async () => {
    window.clearTimeout(minuteur.current);
    ecrireCode(null);
    ecrireSync(null);
    setCode(null);
    setDistante(null);
    try {
      await fetch(URL_COFFRE, { method: "DELETE" });
    } catch {
      /* hors ligne : la sauvegarde sera remplacée à la prochaine */
    }
  };

  /** Rien chez l'Exit Club : la sauvegarde distante est effacée, plus rien n'est envoyé. */
  const garderIci = async () => {
    ecrireLS(CLE_LOCAL, "1");
    await effacer();
    poser("local");
  };
  /** Reprendre la sauvegarde chiffrée (un nouveau code est créé au premier envoi). */
  const sauvegarder = () => {
    ecrireLS(CLE_LOCAL, null);
    poser("actif");
    planifier();
  };

  return { etat, code, aJour, retrouver, repartir, noter, effacer, garderIci, sauvegarder };
}

export type Coffre = ReturnType<typeof useCoffre>;

async function copier(t: string) {
  try {
    await navigator.clipboard.writeText(t);
    return true;
  } catch {
    return false;
  }
}

/** Le code à noter, tant que le membre n'a pas dit l'avoir noté. */
export function CarteCode({ coffre }: { coffre: Coffre }) {
  const [copie, setCopie] = useState(false);
  if (coffre.etat !== "actif" || !coffre.code || coffre.code.note) return null;
  return (
    <section className="ec-card mb-8 border-ink/20 p-5 sm:p-6" aria-labelledby="pat-code-titre">
      <p className="text-[12px] font-medium uppercase tracking-[0.14em] text-muted">Sauvegarde automatique</p>
      <h2 id="pat-code-titre" className="mt-1 text-[19px] font-medium">Le code de récupération</h2>
      <p className="mt-1 max-w-2xl text-[14.5px] leading-relaxed text-muted">
        Tout est chiffré sur cet appareil avant d'être sauvegardé. L'Exit Club n'a pas ce code et ne peut rien lire. Il sert à tout retrouver sur un autre téléphone, ou si le navigateur est vidé.
      </p>
      <p className="ec-num mt-4 select-all font-mono text-[clamp(18px,3.4vw,26px)] tracking-[0.08em]">{coffre.code.code}</p>
      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" className="ec-btn-ghost" onClick={async () => setCopie(await copier(coffre.code!.code))}>
          {copie ? "Copié" : "Copier le code"}
        </button>
        <button type="button" className="ec-btn-primary" onClick={coffre.noter}>
          C'est noté
        </button>
      </div>
      <p className="mt-3 text-[13px] text-muted">À ranger dans son gestionnaire de mots de passe. Perdu, personne ne peut rouvrir la sauvegarde, l'Exit Club non plus : il faut alors recoller le bloc de son IA.</p>
    </section>
  );
}

/** Nouvel appareil : une sauvegarde existe, on la retrouve avec le code. */
export function CarteRestauration({ coffre }: { coffre: Coffre }) {
  const [saisie, setSaisie] = useState("");
  const [erreur, setErreur] = useState("");
  const [encours, setEncours] = useState(false);
  if (coffre.etat !== "attente") return null;
  return (
    <section className="ec-card mb-10 p-5 sm:p-6" aria-labelledby="pat-retrouver-titre">
      <h2 id="pat-retrouver-titre" className="text-[19px] font-medium">Une sauvegarde existe pour ce compte</h2>
      <p className="mt-1 text-[14.5px] text-muted">Taper le code de récupération pour tout retrouver.</p>
      <form
        className="mt-4 grid max-w-xl gap-2 sm:flex"
        onSubmit={async (e) => {
          e.preventDefault();
          setEncours(true);
          setErreur((await coffre.retrouver(saisie)) ?? "");
          setEncours(false);
        }}
      >
        <input
          className="ec-input w-full min-w-0 flex-1 font-mono uppercase tracking-[0.06em]"
          value={saisie}
          onChange={(e) => setSaisie(e.target.value)}
          placeholder="XXXX-XXXX-XXXX-XXXX-XXXX"
          aria-label="Code de récupération"
          autoComplete="off"
          spellCheck={false}
        />
        <button type="submit" className="ec-btn-primary" disabled={encours || !saisie.trim()}>
          {encours ? "Ouverture…" : "Retrouver mon patrimoine"}
        </button>
      </form>
      {erreur && <p className="mt-2 text-[13.5px] text-[color:var(--pat-erreur)]" role="alert">{erreur}</p>}
      <button
        type="button"
        className="mt-4 text-[13px] font-medium text-muted underline underline-offset-2"
        onClick={() => {
          if (window.confirm("Repartir de zéro remplace l'ancienne sauvegarde. Continuer ?")) coffre.repartir();
        }}
      >
        Code perdu : repartir de zéro
      </button>
    </section>
  );
}

/** Qui voit quoi, la sauvegarde et le code : dit clairement, sous l'en-tête du tableau. */
export function QuiVoitQuoi({ coffre }: { coffre: Coffre }) {
  const [voir, setVoir] = useState(false);
  const [copie, setCopie] = useState(false);
  const [rappelVu, setRappelVu] = useState(true);
  useEffect(() => {
    const d = Number(lireLS(CLE_RAPPEL) ?? 0);
    setRappelVu(Date.now() - d < 30 * 86_400_000);
  }, []);
  if (coffre.etat === "inconnu") return null;
  const local = coffre.etat === "local";
  const rappel = !local && coffre.etat === "actif" && coffre.code?.note && !rappelVu;
  const ITEMS = [
    { t: "Sur cet appareil", d: "Tout le patrimoine, comme un fichier sur son ordinateur. Personne d'autre n'y a accès." },
    local
      ? { t: "Chez l'Exit Club", d: "Rien. Aucune copie, même chiffrée, ne quitte cet appareil." }
      : { t: "Chez l'Exit Club", d: "Une copie sous cadenas (chiffrement AES 256 bits). Sans le code, elle est illisible : l'Exit Club ne peut pas l'ouvrir." },
    { t: "Les relevés et documents", d: "Jamais chez nous. Ils restent dans son IA (Claude, ChatGPT)." },
    { t: "Visible par l'Exit Club", d: "Les étoiles données aux établissements et les fonds partagés volontairement. Jamais un montant." },
  ];
  return (
    <section className="pat-qui mt-6" aria-labelledby="pat-qui-titre">
      <h2 id="pat-qui-titre" className="text-[13px] font-medium uppercase tracking-[0.14em] text-muted">
        Qui voit quoi
      </h2>
      <dl className="pat-qui-grille">
        {ITEMS.map((x) => (
          <div key={x.t}>
            <dt>{x.t}</dt>
            <dd>{x.d}</dd>
          </div>
        ))}
      </dl>
      {rappel && coffre.code && (
        <div className="pat-qui-rappel" role="status">
          <p className="text-[14px] font-medium">Le code est-il bien rangé ?</p>
          <p className="mt-0.5 text-[13px] text-muted">Sans lui, un téléphone changé ou un navigateur vidé ne permet plus de rouvrir la sauvegarde.</p>
          <p className="ec-num mt-2 select-all font-mono text-[16px] tracking-[0.08em]">{coffre.code.code}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" className="ec-btn-ghost" onClick={async () => setCopie(await copier(coffre.code!.code))}>
              {copie ? "Copié" : "Copier le code"}
            </button>
            <button type="button" className="ec-btn-primary" onClick={() => { ecrireLS(CLE_RAPPEL, String(Date.now())); setRappelVu(true); }}>
              Oui, il est rangé
            </button>
          </div>
        </div>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-[13px] text-muted">
        {coffre.etat === "actif" && coffre.code && (
          <span>
            Sauvegarde chiffrée {coffre.aJour ? "à jour" : "en cours"}. Code à garder précieusement : perdu, personne ne peut rouvrir la sauvegarde.{" "}
            <button type="button" className="font-medium text-ink underline underline-offset-2" onClick={() => setVoir((v) => !v)}>
              {voir ? coffre.code.code : "Voir le code"}
            </button>
          </span>
        )}
        {local && <span>Rien n'est sauvegardé chez l'Exit Club. Navigateur vidé ou téléphone changé : recoller le bloc de son IA.</span>}
        {coffre.etat === "indispo" && <span>Sauvegarde indisponible pour le moment : tout reste sur cet appareil.</span>}
        <a href="/code/patrimoine" target="_blank" rel="noopener" className="font-medium text-ink underline underline-offset-2">
          Le code de cette page est public : vérifiable par tous
        </a>
        {(coffre.etat === "actif" || coffre.etat === "local") && (
          <button
            type="button"
            className="font-medium text-ink underline underline-offset-2"
            onClick={() => {
              if (local) return coffre.sauvegarder();
              if (window.confirm("La copie chiffrée est effacée de l'Exit Club et plus rien n'y sera envoyé. Continuer ?")) void coffre.garderIci();
            }}
          >
            {local ? "Activer la sauvegarde chiffrée" : "Ne rien sauvegarder chez l'Exit Club"}
          </button>
        )}
      </div>
    </section>
  );
}

/** Une ligne discrète : la sauvegarde tourne, et le code reste consultable. */
export function LigneCoffre({ coffre }: { coffre: Coffre }) {
  const [voir, setVoir] = useState(false);
  if (coffre.etat !== "actif" || !coffre.code) return null;
  return (
    <p className="mt-3 text-[13px] text-muted">
      Sauvegarde chiffrée {coffre.aJour ? "à jour" : "en cours"}, illisible sans le code.{" "}
      <button type="button" className="font-medium underline underline-offset-2" onClick={() => setVoir((v) => !v)}>
        {voir ? coffre.code.code : "Voir le code"}
      </button>
    </p>
  );
}
