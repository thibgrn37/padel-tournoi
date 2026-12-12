// Programmation automatique des matchs sur les terrains et les créneaux disponibles.
import { controleMatchsParJour, reposApres, reposTournoi, REPOS_ENTRE_JOURNEES } from './regles';
import { estExempt, nomPaireId, predecesseurs, resoudre } from './tournoi';
import type { Match, Tournoi } from './types';

export const versMinutes = (date: string, heure: string) => {
  const [y, m, d] = date.split('-').map(Number);
  const [h, mi] = heure.split(':').map(Number);
  return Date.UTC(y, m - 1, d) / 60000 + h * 60 + mi;
};
export const debutEnMinutes = (debut: string) => versMinutes(debut.slice(0, 10), debut.slice(11, 16));
export const versTexte = (min: number) => {
  const d = new Date(min * 60000);
  return d.toISOString().slice(0, 16);
};
const jour = (min: number) => Math.floor(min / 1440);

interface Intervalle { debut: number; fin: number }

export interface ResultatPlanning {
  tournoi: Tournoi;
  nonPlanifies: Match[];
}

export function duree(t: Tournoi, m: Match) {
  return t.reglages.dureeFormat[m.format];
}

/** Repos après un format dans ce tournoi (temps officiel, ou valeur modifiée par le juge-arbitre). */
export const repos = (t: Tournoi, f: Match['format']) => reposTournoi(t.reglages, f);

/** Les terrains s'attribuent-ils au lancement des matchs (et non au calcul du planning) ? */
export const terrainsAuFil = (t: Tournoi) => t.reglages.attributionTerrains === 'AU_FIL';

/**
 * Change le mode d'attribution des terrains. Passer « au fil du tournoi » retire le terrain des matchs
 * non joués (aucun n'est encore lancé) ; l'horaire reste.
 */
export function changerAttributionTerrains(t: Tournoi, mode: 'AU_FIL' | 'PLANNING'): Tournoi {
  const reglages = { ...t.reglages, attributionTerrains: mode };
  if (mode === 'PLANNING') return { ...t, reglages };
  return { ...t, reglages, matchs: t.matchs.map((m) => (m.resultat || !m.terrainId ? m : { ...m, terrainId: undefined })) };
}

/** En attribution au fil de l'eau : un match non joué qui a un terrain est lancé (en cours). */
export const estLance = (t: Tournoi, m: Match) => terrainsAuFil(t) && !m.resultat && !!m.terrainId && !!m.debut;

/**
 * Planifie tous les matchs sans résultat et non verrouillés. Les matchs joués ou verrouillés
 * restent à leur place. Respecte : créneaux des journées, pauses, temps de repos après chaque
 * format, 12 h entre deux journées, aucun match après minuit.
 */
export function planifier(t: Tournoi): ResultatPlanning {
  const fenetres: Intervalle[] = t.journees
    .map((j) => ({ debut: versMinutes(j.date, j.debut), fin: Math.min(versMinutes(j.date, j.fin), versMinutes(j.date, '00:00') + 1440) }))
    .filter((f) => f.fin > f.debut)
    .sort((a, b) => a.debut - b.debut);
  const pauses: Intervalle[] = t.pauses.map((p) => ({ debut: versMinutes(p.date, p.debut), fin: versMinutes(p.date, p.fin) }));
  const auFil = terrainsAuFil(t);
  const occupation = new Map<string, Intervalle[]>(t.terrains.map((c) => [c.id, []]));
  const libre = (id: string, d: number, f: number) => occupation.get(id)!.every((o) => f <= o.debut || d >= o.fin);

  const fixes = new Map<string, Match>();
  const aPlanifier: Match[] = [];
  const places = new Map<string, { debut: number; fin: number; terrainId: string }>();
  // matchs qui ne bougent pas : joués, verrouillés, ou déjà lancés sur un terrain
  const estFixe = (m: Match) => !!m.debut && (!!m.resultat || !!m.verrouille || (auFil && !!m.terrainId));
  const fixesOrdonnes = t.matchs.filter((m) => !estExempt(t, m) && !m.resultat?.auto && estFixe(m))
    // ceux qui ont déjà un terrain d'abord, pour que les autres prennent un terrain resté libre
    .sort((a, b) => Number(!!b.terrainId && occupation.has(b.terrainId)) - Number(!!a.terrainId && occupation.has(a.terrainId)));
  for (const m of fixesOrdonnes) {
    if (!t.terrains.length) break;
    const d = debutEnMinutes(m.debut!);
    const f = d + duree(t, m);
    // sans terrain attribué, le match occupe quand même un terrain (le premier libre à cet horaire)
    const tid = m.terrainId && occupation.has(m.terrainId) ? m.terrainId : (t.terrains.find((c) => libre(c.id, d, f)) ?? t.terrains[0]).id;
    fixes.set(m.id, m);
    occupation.get(tid)!.push({ debut: d, fin: f });
    places.set(m.id, { debut: d, fin: f, terrainId: tid });
  }
  for (const m of t.matchs) if (!estExempt(t, m) && !m.resultat?.auto && !fixes.has(m.id)) aPlanifier.push(m);
  const preds = new Map(aPlanifier.map((m) => [m.id, predecesseurs(t, m)]));
  const paires = (m: Match) => [resoudre(t, m.a), resoudre(t, m.b)].filter((x): x is string => !!x && x !== 'BYE');
  const matchsDePaire = new Map<string, Match[]>();
  for (const m of t.matchs) for (const p of paires(m)) matchsDePaire.set(p, [...(matchsDePaire.get(p) ?? []), m]);

  // Contrainte « après un match » : repos selon le format + 12 h si changement de journée
  const apres = (s: number, finPrec: number, formatPrec: Match['format']) => {
    let x = Math.max(s, finPrec + repos(t, formatPrec));
    if (jour(x) !== jour(finPrec) && x < finPrec + REPOS_ENTRE_JOURNEES) x = finPrec + REPOS_ENTRE_JOURNEES;
    return x;
  };

  const plusTot = (m: Match, terrainId: string, plancher = 0): number | null => {
    const d = duree(t, m);
    let s = Math.max(fenetres[0]?.debut ?? 0, plancher);
    for (const p of preds.get(m.id)!) {
      const pl = places.get(p.id);
      if (!pl) return null;
      s = apres(s, pl.fin, p.format);
    }
    const autres = paires(m).flatMap((p) => matchsDePaire.get(p) ?? []).filter((x) => x.id !== m.id);
    for (let iter = 0; iter < 500; iter++) {
      const avant = s;
      // fenêtre de jeu
      const f = fenetres.find((w) => s + d <= w.fin && w.fin > s);
      if (!f) return null;
      if (s < f.debut) s = f.debut;
      if (s + d > f.fin) continue;
      for (const pz of pauses) if (s < pz.fin && s + d > pz.debut) s = pz.fin;
      for (const o of occupation.get(terrainId)!) if (s < o.fin && s + d > o.debut) s = o.fin;
      // matchs déjà placés des mêmes paires
      for (const x of autres) {
        const pl = places.get(x.id);
        if (!pl) continue;
        const avantX = s + d + repos(t, m.format) <= pl.debut && (jour(s) === jour(pl.debut) || s + d + REPOS_ENTRE_JOURNEES <= pl.debut);
        if (!avantX) s = apres(s, pl.fin, x.format);
      }
      if (s === avant) return s;
    }
    return null;
  };

  const restants = new Set(aPlanifier.map((m) => m.id));
  const parId = new Map(aPlanifier.map((m) => [m.id, m]));
  const vague = vagues(t);
  const bloques: Match[] = [];
  while (restants.size) {
    // demi-finales puis finale du tableau principal en dernier
    const v = Math.min(...[...restants].map((id) => vague.get(id) ?? 0));
    const plancher = Math.max(0, ...t.matchs.filter((x) => (vague.get(x.id) ?? 0) < v && places.has(x.id)).map((x) => places.get(x.id)!.debut));
    let meilleur: { m: Match; s: number; terrainId: string } | null = null;
    for (const id of restants) {
      const m = parId.get(id)!;
      if ((vague.get(id) ?? 0) !== v) continue;
      for (const c of t.terrains) {
        const s = plusTot(m, c.id, plancher);
        if (s === null) continue;
        if (!meilleur || s < meilleur.s || (s === meilleur.s && m.ordre < meilleur.m.ordre)) meilleur = { m, s, terrainId: c.id };
      }
    }
    if (!meilleur) {
      // vague impossible à placer : on la laisse de côté pour ne pas bloquer la suite
      for (const id of [...restants]) if ((vague.get(id) ?? 0) === v) { restants.delete(id); bloques.push(parId.get(id)!); }
      continue;
    }
    const { m, s, terrainId } = meilleur;
    places.set(m.id, { debut: s, fin: s + duree(t, m), terrainId });
    occupation.get(terrainId)!.push({ debut: s, fin: s + duree(t, m) });
    restants.delete(m.id);
  }
  const matchs = t.matchs.map((m) => {
    if (fixes.has(m.id)) return m;
    const pl = places.get(m.id);
    if (!pl) return { ...m, debut: undefined, terrainId: undefined };
    return { ...m, debut: versTexte(pl.debut), terrainId: auFil ? undefined : pl.terrainId };
  });
  return { tournoi: { ...t, matchs }, nonPlanifies: [...bloques, ...[...restants].map((id) => parId.get(id)!)] };
}

/**
 * Ordre de programmation : 0 = tous les autres matchs, 1 = demi-finales du tableau principal,
 * 2 = matchs qui en dépendent (3e place…), 3 = finale. Une vague ne commence pas avant
 * le dernier début de la vague précédente : les demies et la finale sont les derniers matchs.
 */
export function vagues(t: Tournoi): Map<string, number> {
  const res = new Map<string, number>();
  const principal = new Set(t.tableaux.filter((x) => x.principal).map((x) => x.id));
  const demis = new Set(t.matchs.filter((m) => principal.has(m.groupeId) && m.phase === 'TABLEAU' && m.tailleTour === 4).map((m) => m.id));
  if (!demis.size) return res;
  const dependDesDemis = (m: Match, vus = new Set<string>()): boolean =>
    [m.a, m.b].some((r) => {
      if (r.k !== 'gagnant' && r.k !== 'perdant') return false;
      if (demis.has(r.matchId)) return true;
      if (vus.has(r.matchId)) return false;
      vus.add(r.matchId);
      const src = t.matchs.find((x) => x.id === r.matchId);
      return !!src && dependDesDemis(src, vus);
    });
  for (const m of t.matchs) {
    if (demis.has(m.id)) res.set(m.id, 1);
    else if (principal.has(m.groupeId) && m.phase === 'TABLEAU' && m.tailleTour === 2) res.set(m.id, 3);
    else if (dependDesDemis(m)) res.set(m.id, 2);
  }
  return res;
}

export interface Probleme { niveau: 'erreur' | 'alerte'; message: string }

/** Vérifie la programmation actuelle (paires connues uniquement). */
export function controlesPlanning(t: Tournoi): Probleme[] {
  const pb: Probleme[] = [];
  const ms = t.matchs.filter((m) => m.debut && !estExempt(t, m));
  // chevauchement sur un terrain
  const parTerrain = new Map<string, Match[]>();
  ms.filter((m) => m.terrainId).forEach((m) => parTerrain.set(m.terrainId!, [...(parTerrain.get(m.terrainId!) ?? []), m]));
  // plus de matchs en même temps que de terrains (terrains attribués ou non)
  const signales = new Set<string>();
  for (const m of ms) {
    const s = debutEnMinutes(m.debut!);
    const enCours = ms.filter((x) => { const d = debutEnMinutes(x.debut!); return d <= s && s < d + duree(t, x); });
    if (enCours.length > t.terrains.length && !signales.has(m.debut!)) {
      signales.add(m.debut!);
      pb.push({ niveau: 'erreur', message: `${m.debut!.slice(11, 16)} le ${m.debut!.slice(8, 10)}/${m.debut!.slice(5, 7)} : ${enCours.length} matchs en même temps pour ${t.terrains.length} terrain(s)` });
    }
  }
  for (const [tid, l] of parTerrain) {
    l.sort((a, b) => debutEnMinutes(a.debut!) - debutEnMinutes(b.debut!));
    for (let i = 1; i < l.length; i++) {
      if (debutEnMinutes(l[i].debut!) < debutEnMinutes(l[i - 1].debut!) + duree(t, l[i - 1]))
        pb.push({ niveau: 'erreur', message: `${t.terrains.find((x) => x.id === tid)?.nom} : « ${l[i - 1].libelle} » et « ${l[i].libelle} » se chevauchent` });
    }
  }
  for (const m of ms) {
    const s = debutEnMinutes(m.debut!);
    if (jour(s + duree(t, m) - 1) !== jour(s)) pb.push({ niveau: 'erreur', message: `« ${m.libelle} » se termine après minuit` });
  }
  // repos et matchs par jour, par paire
  const parPaire = new Map<string, Match[]>();
  for (const m of ms) for (const r of [m.a, m.b]) {
    const id = resoudre(t, r);
    if (id && id !== 'BYE') parPaire.set(id, [...(parPaire.get(id) ?? []), m]);
  }
  for (const [id, l] of parPaire) {
    const nom = nomPaireId(t, id);
    l.sort((a, b) => debutEnMinutes(a.debut!) - debutEnMinutes(b.debut!));
    for (let i = 1; i < l.length; i++) {
      const finPrec = debutEnMinutes(l[i - 1].debut!) + duree(t, l[i - 1]);
      const s = debutEnMinutes(l[i].debut!);
      const memeJour = jour(s) === jour(finPrec);
      const mini = memeJour ? repos(t, l[i - 1].format) : REPOS_ENTRE_JOURNEES;
      const officiel = memeJour ? reposApres(l[i - 1].format) : REPOS_ENTRE_JOURNEES;
      if (s - finPrec < mini)
        pb.push({ niveau: 'alerte', message: `${nom} : repos insuffisant avant « ${l[i].libelle} » (${Math.max(0, s - finPrec)} min au lieu de ${mini} min ; possible avec l'accord écrit des 4 joueurs et du juge-arbitre)` });
      else if (s - finPrec < officiel)
        pb.push({ niveau: 'alerte', message: `${nom} : ${s - finPrec} min de repos avant « ${l[i].libelle} », moins que le temps officiel de ${officiel} min (temps de repos modifié)` });
    }
    const parJour = new Map<number, Match[]>();
    l.forEach((m) => { const j = jour(debutEnMinutes(m.debut!)); parJour.set(j, [...(parJour.get(j) ?? []), m]); });
    for (const lj of parJour.values())
      controleMatchsParJour(lj.map((m) => m.format)).forEach((x) => pb.push({ niveau: 'erreur', message: `${nom} : ${x}` }));
  }
  return pb;
}

/**
 * Retard : décale de `minutes` les matchs non joués programmés ce jour-là à partir de `aPartirDe` (HH:mm).
 * Les matchs verrouillés sont décalés aussi (le retard concerne tout le monde).
 */
export function decalerMatchs(t: Tournoi, date: string, minutes: number, aPartirDe = '00:00'): Tournoi {
  const seuil = versMinutes(date, aPartirDe);
  return {
    ...t,
    matchs: t.matchs.map((m) => {
      if (m.resultat || !m.debut || !m.debut.startsWith(date) || debutEnMinutes(m.debut) < seuil) return m;
      return { ...m, debut: versTexte(debutEnMinutes(m.debut) + minutes) };
    }),
  };
}

export interface Convocation {
  paireId: string;
  /** Prochain match programmé et non joué de la paire. */
  match?: Match;
  /** Heure de convocation (AAAA-MM-JJTHH:mm) = début du match moins l'avance demandée. */
  heure?: string;
  adversaire?: string | null;
}

/** Convocation de chaque paire engagée à son prochain match programmé. */
export function convocations(t: Tournoi, avanceMinutes: number): Convocation[] {
  const ids = (t.ordrePaires ?? t.paires.filter((p) => !p.forfait).map((p) => p.id));
  const aVenir = t.matchs
    .filter((m) => !m.resultat && m.debut && !estExempt(t, m))
    .sort((a, b) => a.debut!.localeCompare(b.debut!));
  return ids.map((id) => {
    for (const m of aVenir) {
      const a = resoudre(t, m.a), b = resoudre(t, m.b);
      if (a !== id && b !== id) continue;
      return { paireId: id, match: m, heure: versTexte(debutEnMinutes(m.debut!) - avanceMinutes), adversaire: a === id ? b : a };
    }
    return { paireId: id };
  });
}

/**
 * Créneaux à afficher pour une journée : les horaires des matchs, plus les créneaux vides de la même
 * cadence (ex. 18:00, 18:30, [19:00], 19:30) et un créneau libre après le dernier match, pour pouvoir
 * y déplacer des matchs. La cadence est l'écart le plus fréquent entre deux horaires consécutifs.
 * Les créneaux qui tombent pendant une pause ou hors des horaires de la journée ne sont pas ajoutés.
 */
export function creneauxJour(t: Tournoi, date: string, debuts: string[]): string[] {
  const mins = [...new Set(debuts.filter((d) => d.startsWith(date)).map(debutEnMinutes))].sort((a, b) => a - b);
  if (!mins.length) return [];
  const ecarts = new Map<number, number>();
  for (let i = 1; i < mins.length; i++) ecarts.set(mins[i] - mins[i - 1], (ecarts.get(mins[i] - mins[i - 1]) ?? 0) + 1);
  // écart le plus fréquent ; à égalité, le plus petit
  const pas = [...ecarts].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0];
  const res = new Set(mins);
  if (pas && pas >= 5) {
    const jn = t.journees.find((j) => j.date === date);
    const finJour = jn ? Math.min(versMinutes(date, jn.fin), versMinutes(date, '00:00') + 1440) : Infinity;
    const pauses = t.pauses.filter((p) => p.date === date).map((p) => ({ debut: versMinutes(date, p.debut), fin: versMinutes(date, p.fin) }));
    const ajoutable = (x: number) => x < finJour && !pauses.some((p) => x >= p.debut && x < p.fin);
    const der = mins[mins.length - 1];
    for (let i = 1; i < mins.length; i++) {
      // on comble les trous de la cadence entre deux horaires (au plus 12 créneaux par trou)
      for (let x = mins[i - 1] + pas, n = 0; x < mins[i] && n < 12; x += pas, n++) if (mins[i] - x >= Math.max(5, pas / 2) && ajoutable(x)) res.add(x);
    }
    if (ajoutable(der + pas)) res.add(der + pas);
  }
  return [...res].sort((a, b) => a - b).map(versTexte);
}
