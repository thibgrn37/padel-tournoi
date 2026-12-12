// Textes et liens de convocation (WhatsApp, e-mail) pour chaque paire.
import { convocations, type Convocation } from './planning';
import { nomPaireId, paireParId } from './tournoi';
import type { Joueur, Tournoi } from './types';

export const AVANCE_DEFAUT = 30;

export const avanceConvocation = (t: Tournoi) => t.convocation?.avance ?? AVANCE_DEFAUT;

/** Convocations triées par heure (les paires sans match programmé à la fin). */
export function listeConvocations(t: Tournoi): Convocation[] {
  return convocations(t, avanceConvocation(t)).sort((a, b) => (a.heure ?? '9999').localeCompare(b.heure ?? '9999'));
}

const hhmm = (d: string) => d.slice(11, 16).replace(':', 'h');
const jourLong = (d: string) =>
  new Date(d.slice(0, 10) + 'T12:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });

/** Message de convocation d'une paire, prêt à envoyer. */
export function texteConvocation(t: Tournoi, c: Convocation): string {
  const nom = nomPaireId(t, c.paireId);
  const entete = `🎾 ${t.nom}${t.lieu ? ` — ${t.lieu}` : ''}`;
  const fin = t.convocation?.message?.trim();
  if (!c.match || !c.heure) return [entete, `${nom} : votre horaire n'est pas encore connu (il dépend des résultats précédents). Nous vous tiendrons informés.`, fin].filter(Boolean).join('\n\n');
  const terrain = t.terrains.find((x) => x.id === c.match!.terrainId)?.nom;
  const adv = c.adversaire && c.adversaire !== 'BYE' ? nomPaireId(t, c.adversaire) : null;
  const lignes = [
    entete,
    `Bonjour ${nom},`,
    `Vous êtes convoqués le ${jourLong(c.heure)} à ${hhmm(c.heure)}.`,
    `Match à ${hhmm(c.match.debut!)} (${c.match.libelle})${adv ? ` contre ${adv}` : ''}.`,
    terrain ? `Terrain : ${terrain}.` : 'Le terrain vous sera attribué sur place.',
  ];
  return [lignes[0], lignes.slice(1).join('\n'), fin].filter(Boolean).join('\n\n');
}

export const sujetConvocation = (t: Tournoi) => `Convocation — ${t.nom}`;

/**
 * Numéro au format international sans « + » pour wa.me. Les numéros français à 10 chiffres
 * (06…, 07…) reçoivent l'indicatif 33. null si le numéro est inutilisable.
 */
export function numeroWhatsApp(tel?: string): string | null {
  if (!tel) return null;
  const s = tel.trim();
  let d = s.replace(/[^\d]/g, '');
  if (s.startsWith('+')) { /* déjà international */ } else if (d.startsWith('00')) d = d.slice(2);
  else if (d.length === 10 && d.startsWith('0')) d = '33' + d.slice(1);
  else if (d.length === 9 && /^[67]/.test(d)) d = '33' + d;
  return d.length >= 8 && d.length <= 15 ? d : null;
}

/** Lien WhatsApp avec le texte pré-rempli ; sans numéro, WhatsApp demande à qui l'envoyer. */
export function lienWhatsApp(tel: string | null | undefined, texte: string): string {
  const n = numeroWhatsApp(tel ?? undefined);
  return `https://wa.me/${n ?? ''}?text=${encodeURIComponent(texte)}`;
}

const emailValide = (e?: string) => !!e && /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(e.trim());

/** Lien mailto pré-rempli. `cci` : destinataires en copie cachée (envoi groupé). */
export function lienMail(a: string[], sujet: string, corps: string, cci: string[] = []): string {
  const q = [`subject=${encodeURIComponent(sujet)}`, `body=${encodeURIComponent(corps.replace(/\n/g, '\r\n'))}`];
  if (cci.length) q.unshift(`bcc=${cci.map(encodeURIComponent).join(',')}`);
  return `mailto:${a.map(encodeURIComponent).join(',')}?${q.join('&')}`;
}

export interface Contacts { joueurs: { joueur: Joueur; whatsapp: string | null }[]; emails: string[] }

/** Téléphones et adresses e-mail utilisables d'une paire. */
export function contactsPaire(t: Tournoi, paireId: string): Contacts {
  const p = paireParId(t, paireId);
  const js = p ? [p.j1, p.j2] : [];
  return {
    joueurs: js.map((joueur) => ({ joueur, whatsapp: numeroWhatsApp(joueur.tel) })),
    emails: js.map((j) => j.email?.trim() ?? '').filter(emailValide),
  };
}

/** État de transmission : jamais envoyée, envoyée, ou envoyée avec un horaire qui a changé depuis. */
export function etatEnvoi(t: Tournoi, c: Convocation): 'NON' | 'OK' | 'MODIFIEE' {
  const e = t.convocation?.envoyees?.[c.paireId];
  if (!e) return 'NON';
  return e === (c.heure ?? 'A_VENIR') ? 'OK' : 'MODIFIEE';
}

export function marquerEnvoyees(t: Tournoi, cs: Convocation[]): Tournoi {
  const envoyees = { ...(t.convocation?.envoyees ?? {}) };
  for (const c of cs) envoyees[c.paireId] = c.heure ?? 'A_VENIR';
  return { ...t, convocation: { avance: avanceConvocation(t), ...t.convocation, envoyees } };
}
