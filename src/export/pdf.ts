// Export PDF du tournoi, imprimable et à compléter à la main : infos générales, inscrits,
// poules, tableaux (arbres), planning, convocations, feuilles de match, classement final.
// Ce qui est déjà connu (noms, horaires, résultats saisis) est imprimé ; le reste est laissé en blanc.
import { jsPDF } from 'jspdf';
import { autoTable, type CellHookData, type RowInput } from 'jspdf-autotable';
import { arbres, provenance, type Noeud } from '../engine/arbres';
import { ballesNeuves, regleBalles } from '../engine/balles';
import { convocations, creneauxJour, terrainsAuFil } from '../engine/planning';
import { classementPoule } from '../engine/poules';
import { DEF_FORMATS, POINTS_POULE, reposApres, reposTournoi } from '../engine/regles';
import { chapeaux, numeroTS, positionsTetesDeSerie } from '../engine/tableau';
import { estExempt, nomPaireId, paireParId, poids, resoudre, selection } from '../engine/tournoi';
import type { FormatCode, Match, Paire, Ref, Resultat, Tableau, Tournoi } from '../engine/types';

import { OPTIONS_PDF_DEFAUT, type OptionsPdf } from './options';
import serifItalique from './polices/InstrumentSerif-Italic.ttf?inline';
export { OPTIONS_PDF_DEFAUT, type OptionsPdf };

const MARGE = 12;
const GRIS = 120;
const LIGNE_VIDE = '';

type RVB = [number, number, number];
const rvb = (h: string): RVB => { const n = parseInt(h.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; };
/** Couleurs de la charte BØ, ou noir et gris si la charte est désactivée. */
interface Couleurs { titre: RVB; accroche: RVB; sousTitre: RVB; filet: RVB; enteteFond: RVB; enteteTexte: RVB; libelleFond: RVB }
const CHARTE: Couleurs = {
  titre: rvb('#00291b'), accroche: rvb('#636e4e'), sousTitre: rvb('#390114'), filet: rvb('#636e4e'),
  enteteFond: rvb('#f0e6c2'), enteteTexte: rvb('#00291b'), libelleFond: [248, 243, 225], // beige éclairci
};
const NOIR: Couleurs = {
  titre: [0, 0, 0], accroche: [70, 70, 70], sousTitre: [0, 0, 0], filet: [0, 0, 0],
  enteteFond: [225, 229, 235], enteteTexte: [0, 0, 0], libelleFond: [242, 244, 247],
};

// Les polices standard du PDF ne couvrent que le jeu Windows-1252 : on remplace le reste.
const CP1252 = new Set('€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ');
const txt = (s: string) =>
  s.replace(/[→⇒]/g, '->').replace(/[≤]/g, '<=').replace(/[≥]/g, '>=').replace(/ | /g, ' ')
    .split('').filter((c) => c.charCodeAt(0) < 256 || CP1252.has(c)).join('').trim();

const DISCIPLINES = { DM: 'Messieurs', DD: 'Dames', DX: 'Mixte' } as const;
const PUBLICS = { SENIORS: 'Seniors', PLUS45: '+45 ans', PLUS55: '+55 ans', JEUNES: 'Jeunes' } as const;
const heure = (d?: string) => (d ? d.slice(11, 16) : '');
const jourLong = (d: string) => new Date(d.slice(0, 10) + 'T12:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const jourCourt = (d?: string) => (d ? new Date(d.slice(0, 10) + 'T12:00').toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' }) : '');
const nomTerrain = (t: Tournoi, id?: string) => t.terrains.find((x) => x.id === id)?.nom ?? '';
const nbSets = (f: FormatCode) => DEF_FORMATS[f].setsGagnants * 2 - 1;
const joueur = (j: Paire['j1']) => `${(j.nom || '').toUpperCase()} ${j.prenom || ''}`.trim();
const libelleCourt = (m: Match) => m.libelle.replace(/^.* · /, '');

function texteScore(r?: Resultat) {
  if (!r) return '';
  if (r.auto) return 'WO (paire sortie)';
  const s = r.sets.map(([a, b]) => `${a}-${b}`).join(' ');
  return r.issue === 'WO' ? 'WO' : r.issue === 'ABANDON' ? `${s} ab.` : r.issue === 'DISQUALIFICATION' ? `${s} disq.` : s;
}

function libelleFormule(t: Tournoi) {
  const f = t.formule;
  if (f.type === 'TMC') return 'Tableau à matchs de classement (TMC)';
  if (f.type === 'QUALIF_TF') return `Qualifications en ${f.nbPoules} poule(s) + tableau final (${f.entreesDirectes ?? 0} entrée(s) directe(s), ${f.qualifiesParPoule} qualifiée(s) par poule)`;
  return `${f.nbPoules} poule(s) + tableau final (${f.qualifiesParPoule} qualifiée(s) par poule)`;
}

/** Numéro de tête de série « théorique » de chaque emplacement d'un tableau pas encore tiré. */
function chapeauDeLigne(tab: Tableau, idx: number): string {
  const pos = positionsTetesDeSerie(tab.taille);
  const s = pos.indexOf(idx) + 1;
  if (s === 1) return 'TS1 (n° 1)';
  if (s === 2) return 'TS2 (n° 2)';
  const ch = chapeaux(tab.taille).find((c) => c.includes(s));
  return ch ? `chapeau ${ch[0]}-${ch[ch.length - 1]}` : '';
}

/** Ce qu'on écrit pour une équipe pas encore connue. */
function attente(t: Tournoi, ref: Ref): string {
  if (ref.k === 'slot') {
    const tab = t.tableaux.find((x) => x.id === ref.tableauId);
    return tab ? `Tirage : ${chapeauDeLigne(tab, ref.idx)}` : 'Qualifié';
  }
  return provenance(t, ref);
}

const statutPaire = (p?: Paire) => (p?.luckyLoser ? 'LL' : p?.wildCard ? `WC${p.wildCard === 'TF' ? ' TF' : ' Q'}` : '');

/** Nom d'une équipe d'un match (avec TS / WC / LL), ou null si pas encore connue. */
function equipe(t: Tournoi, m: Match, cote: 'A' | 'B'): string | null {
  const id = resoudre(t, cote === 'A' ? m.a : m.b);
  if (!id) return null;
  if (id === 'BYE') return 'Exempt';
  if (m.resultat?.auto && m.resultat.vainqueur !== cote) return 'Forfait';
  const tab = t.tableaux.find((x) => x.id === m.groupeId);
  const ts = tab ? numeroTS(tab, id, t.ordrePaires) : undefined;
  const st = statutPaire(paireParId(t, id));
  return `${ts ? `TS${ts} ` : ''}${st ? `${st} ` : ''}${nomPaireId(t, id)}`;
}
const equipeOuAttente = (t: Tournoi, m: Match, cote: 'A' | 'B') => equipe(t, m, cote) ?? `(${attente(t, cote === 'A' ? m.a : m.b)})`;

// ---------------------------------------------------------------------------------------------
// Outils de mise en page

class Doc {
  d: jsPDF;
  premiere = true;
  c: Couleurs;
  /** Police des accroches : Instrument Serif italique (charte) ou Helvetica oblique. */
  serif: [string, string];
  constructor(public t: Tournoi, public charte = true) {
    this.d = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait' });
    this.c = charte ? CHARTE : NOIR;
    this.serif = ['helvetica', 'oblique'];
    if (charte) {
      try {
        this.d.addFileToVFS('InstrumentSerif-Italic.ttf', serifItalique.slice(serifItalique.indexOf(',') + 1));
        this.d.addFont('InstrumentSerif-Italic.ttf', 'InstrumentSerif', 'italic');
        this.serif = ['InstrumentSerif', 'italic'];
      } catch { /* police indisponible : on garde Helvetica */ }
    }
    this.d.setFont('helvetica', 'normal');
    this.d.setProperties({ title: txt(t.nom), subject: 'Tournoi de padel', creator: 'Padel Tournoi' });
  }
  get L() { return this.d.internal.pageSize.getWidth(); }
  get H() { return this.d.internal.pageSize.getHeight(); }
  page(orientation: 'portrait' | 'landscape' = 'portrait') {
    if (this.premiere) {
      this.premiere = false;
      if (orientation === 'landscape') { this.d.addPage('a4', 'landscape'); this.d.deletePage(1); }
    } else this.d.addPage('a4', orientation);
    return MARGE + 4;
  }
  titre(s: string, y: number, sous?: string) {
    this.d.setFont('helvetica', 'bold').setFontSize(15).setTextColor(...this.c.titre);
    this.d.text(txt(this.charte ? s.toUpperCase() : s), MARGE, y + 4);
    let yy = y + 7;
    if (sous) {
      this.d.setFont('helvetica', 'normal').setFontSize(9).setTextColor(GRIS);
      const l = this.d.splitTextToSize(txt(sous), this.L - 2 * MARGE);
      this.d.text(l, MARGE, yy + 3);
      yy += 4 * l.length;
    }
    this.d.setDrawColor(...this.c.filet).setLineWidth(0.4).line(MARGE, yy + 1, this.L - MARGE, yy + 1);
    this.d.setTextColor(0).setDrawColor(0);
    return yy + 6;
  }
  sousTitre(s: string, y: number) {
    if (y > this.H - 30) y = this.page();
    this.d.setFont('helvetica', 'bold').setFontSize(11).setTextColor(...this.c.sousTitre).text(txt(s), MARGE, y + 3);
    this.d.setFont('helvetica', 'normal').setTextColor(0);
    return y + 6;
  }
  paragraphe(s: string, y: number, taille = 8.5, couleur = 0) {
    this.d.setFont('helvetica', 'normal').setFontSize(taille).setTextColor(couleur);
    const l = this.d.splitTextToSize(txt(s), this.L - 2 * MARGE);
    if (y + l.length * taille * 0.42 > this.H - 15) y = this.page();
    this.d.text(l, MARGE, y + 3);
    this.d.setTextColor(0);
    return y + l.length * taille * 0.42 + 2;
  }
  tableau(y: number, head: string[], body: RowInput[], opts: Partial<Parameters<typeof autoTable>[1]> = {}) {
    autoTable(this.d, {
      startY: y,
      head: [head.map(txt)],
      body: body.map((r) => (Array.isArray(r) ? r.map((c) => (typeof c === 'string' ? txt(c) : c)) : r)),
      theme: 'grid',
      margin: { left: MARGE, right: MARGE, bottom: 14 },
      styles: { font: 'helvetica', fontSize: 8, cellPadding: 1.4, lineColor: 150, lineWidth: 0.15, textColor: 0, valign: 'middle' },
      headStyles: { fillColor: this.c.enteteFond, textColor: this.c.enteteTexte, fontStyle: 'bold' },
      ...opts,
    });
    return ((this.d as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY) + 6;
  }
  /** Petite case à cocher dessinée (la police standard n'a pas de ☐). */
  case(x: number, y: number, c = 2.6) {
    this.d.setDrawColor(0).setLineWidth(0.25).rect(x, y - c + 0.3, c, c);
  }
  /** Texte tronqué pour tenir dans une largeur. */
  ajuste(s: string, largeur: number) {
    let x = txt(s);
    if (this.d.getTextWidth(x) <= largeur) return x;
    while (x.length > 1 && this.d.getTextWidth(x + '…') > largeur) x = x.slice(0, -1);
    return x + '…';
  }
  pieds() {
    const n = this.d.getNumberOfPages();
    const t = this.t;
    for (let i = 1; i <= n; i++) {
      this.d.setPage(i);
      this.d.setFont('helvetica', 'normal').setFontSize(7).setTextColor(GRIS);
      this.d.text(txt(`${t.nom}${t.lieu ? ` — ${t.lieu}` : ''} · ${t.categorie} ${DISCIPLINES[t.discipline]}`), MARGE, this.H - 6);
      this.d.text(`Page ${i} / ${n}`, this.L - MARGE, this.H - 6, { align: 'right' });
    }
    this.d.setTextColor(0);
  }
}

// ---------------------------------------------------------------------------------------------
// Sections

function sectionInfos(doc: Doc) {
  const t = doc.t;
  const d = doc.d;
  let y = doc.page();
  // Ordre de la charte : logo, titre, puis accroche en serif italique.
  const logo = doc.charte ? t.affichage?.logo : undefined;
  let decal = 0;
  if (logo) {
    try {
      const p = d.getImageProperties(logo);
      const h = 18, w = Math.min(70, (p.width / p.height) * h);
      d.addImage(logo, MARGE, y, w, (w / p.width) * p.height);
      decal = (w / p.width) * p.height + 4;
    } catch { /* image illisible : on l'ignore */ }
  }
  y += decal;
  d.setFont('helvetica', 'bold').setFontSize(22).setTextColor(...doc.c.titre).text(txt(doc.charte ? t.nom.toUpperCase() : t.nom), MARGE, y + 8);
  d.setFont(...doc.serif).setFontSize(doc.charte ? 15 : 12).setTextColor(...doc.c.accroche);
  d.text(txt(`${t.categorie} · ${DISCIPLINES[t.discipline]} · ${PUBLICS[t.public]}${t.lieu ? ` · ${t.lieu}` : ''}`), MARGE, y + 15.5);
  d.setFont('helvetica', 'normal').setTextColor(0);
  y += 22;
  const f = t.formule;
  const ordre = t.ordrePaires ?? selection(t).retenues.map((p) => p.id);
  const formats = (['poules', 'tableau', 'finale', 'classement'] as const)
    .filter((k) => k !== 'poules' || f.type !== 'TMC')
    .map((k) => `${{ poules: f.type === 'QUALIF_TF' ? 'Qualifications' : 'Poules', tableau: 'Tableau', finale: 'Finale', classement: 'Classement' }[k]} : ${f.formats[k]} — ${DEF_FORMATS[f.formats[k]].libelle} (repos ${reposTournoi(t.reglages, f.formats[k])} min après${reposTournoi(t.reglages, f.formats[k]) !== reposApres(f.formats[k]) ? `, officiel ${reposApres(f.formats[k])} min` : ''})`);
  const lignes: [string, string][] = [
    ['Dates et horaires', t.journees.map((j) => `${jourLong(j.date)} : ${j.debut} – ${j.fin}`).join('\n') || '—'],
    ['Pauses', t.pauses.map((p) => `${jourCourt(p.date)} ${p.debut} – ${p.fin}${p.libelle ? ` (${p.libelle})` : ''}`).join('\n') || 'Aucune'],
    ['Terrains', `${t.terrains.length} : ${t.terrains.map((x) => x.nom).join(', ')}`],
    ['Paires engagées', `${ordre.length}${t.reglages.nbMaxPaires ? ` (maximum ${t.reglages.nbMaxPaires})` : ''}`],
    ['Formule', libelleFormule(t)],
    ['Formats de jeu', formats.join('\n')],
    ['Points en poule', `Victoire ${POINTS_POULE.victoire} pts · défaite ${POINTS_POULE.defaite} pt · disqualification ${POINTS_POULE.disqualification} pt · WO ${POINTS_POULE.wo} pts.\nÉgalité : différence de sets, puis de jeux (tous les matchs de la poule), puis mêmes critères sur les seuls matchs entre paires à égalité, puis tirage au sort. Un super jeu décisif compte pour 1 jeu.`],
    ['Balles', regleBalles(t).texte.join('\n')],
  ];
  y = doc.tableau(y, ['', ''], lignes, {
    showHead: false,
    columnStyles: { 0: { fontStyle: 'bold', cellWidth: 38, fillColor: doc.c.libelleFond, textColor: doc.c.enteteTexte } },
    styles: { font: 'helvetica', fontSize: 9, cellPadding: 2, lineColor: 150, lineWidth: 0.15, textColor: 0 },
  });
  y = doc.sousTitre('À compléter', y);
  d.setFont('helvetica', 'normal').setFontSize(9.5);
  const ligne = (lib: string, yy: number) => {
    d.text(txt(lib), MARGE, yy);
    d.setDrawColor(160).setLineWidth(0.2).line(MARGE + d.getTextWidth(txt(lib)) + 2, yy + 0.5, doc.L - MARGE, yy + 0.5);
  };
  ['Juge-arbitre :', 'Téléphone du juge-arbitre :', 'Responsable sur place :', 'Téléphone :'].forEach((l, i) => ligne(l, y + 4 + i * 8));
  y += 4 * 8 + 4;
  d.text('Notes :', MARGE, y + 2);
  for (let i = 0; i < 5; i++) d.setDrawColor(190).line(MARGE, y + 9 + i * 8, doc.L - MARGE, y + 9 + i * 8);
  y += 52;
  y = doc.sousTitre('Mode d\'emploi de ce document', y);
  y = doc.paragraphe(
    'Ce document reprend le tournoi tel qu\'il est paramétré dans l\'application. Les noms, horaires et résultats déjà connus sont imprimés ; '
    + 'tout le reste est laissé en blanc pour être complété à la main : scores dans les cases (un set par case, super jeu décisif dans la dernière case), '
    + 'nom du vainqueur reporté dans le tour suivant. Entre parenthèses, en gris : la provenance d\'une paire pas encore connue '
    + '(ex. « Vainqueur 1/4 (2) »). TS = tête de série, WC = wild card, LL = lucky loser.', y);
  doc.paragraphe(`Document édité le ${new Date().toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })} à ${new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}.`, y, 8, GRIS);
}

function sectionInscrits(doc: Doc) {
  const t = doc.t;
  let y = doc.titre('Paires inscrites', doc.page(), t.ordrePaires
    ? 'Dans l\'ordre officiel fixé au tirage (du poids le plus faible au plus fort).'
    : 'Le tirage n\'a pas encore été fait : ordre de sélection actuel.');
  const { retenues, attente } = selection(t);
  const ordre = t.ordrePaires ?? retenues.map((p) => p.id);
  const pouleDe = new Map<string, string>();
  t.poules.forEach((p) => p.paires.forEach((id, i) => pouleDe.set(id, `${p.nom} (${i + 1})`)));
  const principal = t.tableaux.find((x) => x.principal);
  const directs = new Set(t.tableaux.flatMap((x) => (x.origine.type === 'POULES' ? x.origine.directs ?? [] : [])));
  const ligneJoueur = (j: Paire['j1']) => `${joueur(j)}${j.licence ? `\nLic. ${j.licence}` : ''}${j.classement ? ` · ${j.classement}e` : ' · NC'}`;
  const clubs = (p: Paire) => [...new Set([p.j1.club, p.j2.club].filter(Boolean))].join(' / ');
  const corps = ordre.map((id, i) => {
    const p = paireParId(t, id)!;
    const ts = principal ? numeroTS(principal, id, t.ordrePaires) : undefined;
    const statut = [ts ? `TS${ts}` : '', statutPaire(p), p.forfait ? 'Forfait' : ''].filter(Boolean).join(' ');
    const affect = directs.has(id) ? 'Entrée directe' : pouleDe.get(id) ?? (t.formule.type === 'TMC' && principal ? 'Tableau' : '');
    return [String(i + 1), ligneJoueur(p.j1), ligneJoueur(p.j2), String(poids(t, p)), clubs(p), statut, affect, LIGNE_VIDE];
  });
  y = doc.tableau(y, ['N°', 'Joueur 1', 'Joueur 2', 'Poids', 'Club', 'Statut', 'Poule / tableau', 'Présente'], corps, {
    columnStyles: { 0: { cellWidth: 8, halign: 'center' }, 3: { halign: 'right' }, 7: { cellWidth: 15 } },
    didDrawCell: (c: CellHookData) => {
      if (c.section === 'body' && c.column.index === 7) doc.case(c.cell.x + c.cell.width / 2 - 1.5, c.cell.y + c.cell.height / 2 + 1.5, 3);
    },
  });
  if (attente.length) {
    y = doc.sousTitre('Liste d\'attente', y);
    y = doc.tableau(y, ['Rang', 'Joueur 1', 'Joueur 2', 'Poids'], attente.map((p, i) => [String(i + 1), ligneJoueur(p.j1), ligneJoueur(p.j2), String(poids(t, p))]));
  }
  const forfaits = t.paires.filter((p) => p.forfait && !ordre.includes(p.id));
  if (forfaits.length) {
    y = doc.sousTitre('Forfaits', y);
    doc.tableau(y, ['Joueur 1', 'Joueur 2'], forfaits.map((p) => [ligneJoueur(p.j1), ligneJoueur(p.j2)]));
  }
}

function sectionPoules(doc: Doc) {
  const t = doc.t;
  if (!t.poules.length) return;
  const qualif = t.formule.type === 'QUALIF_TF';
  let y = doc.titre(qualif ? 'Qualifications (poules)' : 'Poules', doc.page(),
    `Format ${t.formule.formats.poules} : ${DEF_FORMATS[t.formule.formats.poules].libelle}. ${t.formule.qualifiesParPoule} qualifiée(s) par poule. `
    + `Points : victoire ${POINTS_POULE.victoire}, défaite ${POINTS_POULE.defaite}, disqualification ${POINTS_POULE.disqualification}, WO ${POINTS_POULE.wo}. `
    + 'Dans la grille, le score se lit du point de vue de la paire de la ligne.');
  for (const p of t.poules) {
    const ms = t.matchs.filter((m) => m.groupeId === p.id);
    const n = p.paires.length;
    const cl = ms.some((m) => m.resultat) ? classementPoule(p, t.matchs, p.departage) : [];
    const rang = new Map(cl.map((l, i) => [l.paireId, l]));
    const complet = ms.every((m) => m.resultat);
    const scoreEntre = (a: string, b: string) => {
      const m = ms.find((x) => resoudre(t, x.a) === a && resoudre(t, x.b) === b) ?? ms.find((x) => resoudre(t, x.a) === b && resoudre(t, x.b) === a);
      if (!m?.resultat) return '';
      const inverse = resoudre(t, m.a) === b;
      const r = m.resultat;
      if (r.issue === 'WO') return (r.vainqueur === 'A') !== inverse ? 'G (WO)' : 'P (WO)';
      return r.sets.map(([x, z]) => (inverse ? `${z}-${x}` : `${x}-${z}`)).join(' ');
    };
    // hauteur nécessaire : grille + liste des matchs
    const besoin = 14 + (n + 1) * 7 + (ms.length + 1) * 6.5;
    if (y + Math.min(besoin, 120) > doc.H - 15) y = doc.page();
    y = doc.sousTitre(p.nom, y);
    const grille = p.paires.map((id, i) => {
      const l = rang.get(id);
      const diff = (a = 0, b = 0) => (l ? `${a - b > 0 ? '+' : ''}${a - b}` : '');
      return [
        String(i + 1), nomPaireId(t, id),
        ...p.paires.map((id2, j) => (i === j ? '' : scoreEntre(id, id2))),
        l ? String(l.points) : '', diff(l?.setsPour, l?.setsContre), diff(l?.jeuxPour, l?.jeuxContre),
        complet && l ? String(cl.indexOf(l) + 1) : '',
      ];
    });
    y = doc.tableau(y, ['#', 'Paire', ...p.paires.map((_, i) => String(i + 1)), 'Pts', 'Sets ±', 'Jeux ±', 'Rang'], grille, {
      styles: { font: 'helvetica', fontSize: 8, cellPadding: 1.6, lineColor: 120, lineWidth: 0.2, textColor: 0, minCellHeight: 8, valign: 'middle' },
      columnStyles: {
        0: { cellWidth: 7, halign: 'center' }, 1: { cellWidth: 'auto' },
        ...Object.fromEntries(p.paires.map((_, i) => [i + 2, { cellWidth: Math.min(22, 84 / n), halign: 'center', fontSize: 7 }])),
        [n + 2]: { cellWidth: 11, halign: 'center' }, [n + 3]: { cellWidth: 13, halign: 'center' }, [n + 4]: { cellWidth: 13, halign: 'center' }, [n + 5]: { cellWidth: 12, halign: 'center' },
      },
      didParseCell: (c: CellHookData) => {
        if (c.section === 'body' && c.column.index === c.row.index + 2) c.cell.styles.fillColor = [90, 90, 90];
      },
    });
    const lignes = [...ms].sort((a, b) => (a.debut ?? 'z').localeCompare(b.debut ?? 'z') || a.ordre - b.ordre).map((m) => [
      m.debut ? `${jourCourt(m.debut)} ${heure(m.debut)}` : '', nomTerrain(t, m.terrainId), equipeOuAttente(t, m, 'A'), equipeOuAttente(t, m, 'B'),
      texteScore(m.resultat), m.resultat ? nomPaireId(t, resoudre(t, { k: 'gagnant', matchId: m.id })) : '',
    ]);
    y = doc.tableau(y - 3, ['Horaire', 'Terrain', 'Paire A', 'Paire B', 'Score', 'Vainqueur'], lignes, {
      styles: { font: 'helvetica', fontSize: 7.5, cellPadding: 1.3, lineColor: 150, lineWidth: 0.15, textColor: 0, minCellHeight: 6.5, valign: 'middle' },
      columnStyles: { 0: { cellWidth: 22 }, 1: { cellWidth: 20 }, 4: { cellWidth: 30 }, 5: { cellWidth: 32 } },
    });
  }
}

// --- Arbres ---------------------------------------------------------------------------------

interface Place { n: Noeud; prof: number; col: number; y: number }

const feuilles = (n: Noeud, max: number, prof = 0): number =>
  prof + 1 >= max || (!n.enfants[0] && !n.enfants[1]) ? 1
    : (n.enfants[0] ? feuilles(n.enfants[0], max, prof + 1) : 1) + (n.enfants[1] ? feuilles(n.enfants[1], max, prof + 1) : 1);

const profondeur = (n: Noeud | null, max: number, p = 0): number =>
  !n || p >= max ? 0 : 1 + Math.max(profondeur(n.enfants[0], max, p + 1), profondeur(n.enfants[1], max, p + 1));

const nomTour = (taille?: number) => (!taille ? '' : taille === 2 ? 'Finale' : taille === 4 ? '1/2 finale' : `1/${taille / 2} de finale`);

/** Dessine un arbre (racine à droite) dans le rectangle donné. `max` limite le nombre de tours affichés. */
function dessinerArbre(doc: Doc, racine: Noeud, x0: number, y0: number, w: number, h: number, max = 99, placeVainqueur?: number, titresTours = false) {
  const t = doc.t;
  const d = doc.d;
  const D = profondeur(racine, max);
  const L = feuilles(racine, max);
  const slotH = h / L;
  const poidsVainqueur = 0.6;
  const colW = w / (D + poidsVainqueur);
  const gap = Math.min(5, colW * 0.12);
  const boxW = colW - gap;
  const bh = Math.min(slotH * 0.82, 17);
  const infoH = Math.min(3.2, bh * 0.2);
  const rowH = (bh - infoH) / 2;
  const places: Place[] = [];
  let feuille = 0;
  const placer = (n: Noeud, prof: number): number => {
    const col = D - 1 - prof;
    let y: number;
    const enfants = prof + 1 < max ? n.enfants : [null, null];
    if (!enfants[0] && !enfants[1]) y = y0 + (feuille++ + 0.5) * slotH;
    else {
      const ys = enfants.map((e) => (e ? placer(e, prof + 1) : y0 + (feuille++ + 0.5) * slotH));
      y = (ys[0] + ys[1]) / 2;
    }
    places.push({ n, prof, col, y });
    return y;
  };
  placer(racine, 0);
  const xCol = (c: number) => x0 + c * colW;
  // titres des tours
  if (titresTours) {
    d.setFont('helvetica', 'bold').setFontSize(7.5).setTextColor(GRIS);
    for (let c = 0; c < D; c++) {
      const p = places.find((x) => x.col === c);
      if (p) d.text(txt(nomTour(p.n.match.tailleTour)), xCol(c) + boxW / 2, y0 - 2, { align: 'center' });
    }
    d.text('Vainqueur', xCol(D) + (colW * poidsVainqueur) / 2, y0 - 2, { align: 'center' });
    d.setTextColor(0);
  }
  const taillePolice = Math.max(5.5, Math.min(8.5, rowH * 2.1));
  for (const p of places) {
    const m = p.n.match;
    const x = xCol(p.col);
    const top = p.y - bh / 2 + infoH;
    const a = resoudre(t, m.a), b = resoudre(t, m.b);
    const exempt = a === 'BYE' || b === 'BYE';
    // liaison vers le match suivant
    const parent = places.find((q) => q.n.enfants.includes(p.n) && q.prof === p.prof - 1);
    d.setDrawColor(60).setLineWidth(0.25);
    if (parent) {
      const xm = x + boxW + gap / 2;
      d.line(x + boxW, p.y, xm, p.y);
      d.line(xm, p.y, xm, parent.y);
      d.line(xm, parent.y, xCol(parent.col), parent.y);
    }
    // ligne d'infos : libellé court, horaire, terrain
    d.setFont('helvetica', 'normal').setFontSize(Math.max(4.8, Math.min(6.5, infoH * 2))).setTextColor(GRIS);
    if (!exempt) {
      const info = [libelleCourt(m).replace(/^.*\(/, '(').replace(/^\((\d+)\)$/, 'm. $1'), m.debut ? `${jourCourt(m.debut)} ${heure(m.debut)}` : '', nomTerrain(t, m.terrainId), m.format].filter(Boolean).join(' · ');
      d.text(doc.ajuste(info, boxW), x + 0.5, top - 0.8);
    }
    d.setTextColor(0);
    const ns = exempt ? 0 : nbSets(m.format);
    const cw = Math.min(4.6, boxW * 0.09);
    const nomW = boxW - ns * cw - 1.5;
    d.setDrawColor(0).setLineWidth(0.3).rect(x, top, boxW, rowH * 2);
    d.setLineWidth(0.15).line(x, top + rowH, x + boxW, top + rowH);
    for (let s = 0; s < ns; s++) d.rect(x + boxW - (ns - s) * cw, top, cw, rowH * 2);
    (['A', 'B'] as const).forEach((cote, i) => {
      const yy = top + i * rowH + rowH / 2 + taillePolice * 0.13;
      const nom = equipe(t, m, cote);
      const gagnant = m.resultat?.vainqueur === cote;
      if (nom) {
        d.setFont('helvetica', gagnant ? 'bold' : 'normal').setFontSize(taillePolice);
        d.text(doc.ajuste(nom, nomW), x + 1, yy);
      } else {
        d.setFont('helvetica', 'italic').setFontSize(Math.max(5, taillePolice - 1.5)).setTextColor(150);
        d.text(doc.ajuste(attente(t, cote === 'A' ? m.a : m.b), nomW), x + 1, yy);
        d.setTextColor(0);
      }
      if (m.resultat && !m.resultat.auto) {
        d.setFont('helvetica', 'normal').setFontSize(taillePolice);
        m.resultat.sets.slice(0, ns).forEach((st, s) => d.text(String(st[i]), x + boxW - (ns - s) * cw + cw / 2, yy, { align: 'center' }));
      }
    });
  }
  // case du vainqueur
  const r = places.find((p) => p.prof === 0)!;
  const xv = xCol(D);
  const wv = colW * poidsVainqueur - 1;
  d.setDrawColor(60).setLineWidth(0.25).line(xCol(D - 1) + boxW, r.y, xv, r.y);
  d.setDrawColor(0).setLineWidth(0.4).rect(xv, r.y - rowH / 2, wv, rowH);
  const g = resoudre(t, { k: 'gagnant', matchId: r.n.match.id });
  if (g && g !== 'BYE' && (r.n.match.resultat || estExempt(t, r.n.match))) {
    d.setFont('helvetica', 'bold').setFontSize(taillePolice).text(doc.ajuste(nomPaireId(t, g), wv - 2), xv + 1, r.y + taillePolice * 0.13);
  }
  if (placeVainqueur) {
    d.setFont('helvetica', 'normal').setFontSize(6).setTextColor(GRIS);
    d.text(`${placeVainqueur === 1 ? '1re' : `${placeVainqueur}e`} place`, xv + 0.5, r.y - rowH / 2 - 0.8);
    if (r.n.match.places) d.text(`Perdant : ${r.n.match.places[1]}e place`, xv + 0.5, r.y + rowH / 2 + 2.5);
    d.setTextColor(0);
  }
}

/** Découpe un grand arbre en pages : max 16 matchs au premier tour par page. */
function pagesArbre(racine: Noeud, titre: string): { n: Noeud; max: number; titre: string; vainqueur: boolean }[] {
  const L = feuilles(racine, 99);
  if (L <= 16) return [{ n: racine, max: 99, titre, vainqueur: true }];
  const res: { n: Noeud; max: number; titre: string; vainqueur: boolean }[] = [];
  const morceau = (n: Noeud | null, suffixe: string) => {
    if (!n) return;
    for (const p of pagesArbre(n, `${titre} — ${suffixe}`)) res.push({ ...p, vainqueur: false });
  };
  morceau(racine.enfants[0], 'partie haute');
  morceau(racine.enfants[1], 'partie basse');
  res.push({ n: racine, max: 4, titre: `${titre} — fin du tableau`, vainqueur: true });
  return res;
}

function aideTirage(t: Tournoi, tab: Tableau): string | null {
  if (!tab.slots.some((s) => s === null) || tab.origine.type !== 'POULES') return null;
  const o = tab.origine;
  return `Tableau tiré au sort à la fin des poules. Classer les entrants : ${o.directs?.length ? `d'abord les ${o.directs.length} entrées directes (par poids), puis ` : ''}`
    + `les qualifiés des poules (${o.rangs.map((r) => (r === 1 ? '1ers' : `${r}es`)).join(', puis ')}), à rang égal par poids (ordre officiel). Ils reçoivent les n° 1, 2, 3…. `
    + 'Le n° 1 (TS1) va en bas du tableau, le n° 2 (TS2) en haut ; chaque chapeau (3-4, 5-8, 9-16…) est tiré au sort sur les lignes marquées du même chapeau. '
    + 'Éviter que deux paires de la même poule se rencontrent au 1er tour (refaire le tirage si besoin). Une paire face à « Exempt » passe directement au tour suivant.';
}

function sectionTableaux(doc: Doc) {
  const t = doc.t;
  if (!t.tableaux.length) return;
  const tous = arbres(t);
  for (const tab of t.tableaux) {
    // arbres sans aucune paire réelle (exempts contre exempts) : inutiles sur papier
    const matchsDe = (n: Noeud): Match[] => [n.match, ...n.enfants.flatMap((e) => (e ? matchsDe(e) : []))];
    const vide = (n: Noeud) => matchsDe(n).every((m) => resoudre(t, m.a) === 'BYE' && resoudre(t, m.b) === 'BYE');
    const l = tous.filter((x) => x.racine.match.groupeId === tab.id && !vide(x.racine));
    const grands = l.filter((x) => x.principal || x.profondeur >= 3);
    const petits = l.filter((x) => !grands.includes(x));
    const aide = aideTirage(t, tab);
    for (const g of grands) {
      pagesArbre(g.racine, g.titre).forEach((p, i) => {
        let y = doc.page('landscape');
        const formats = g.principal ? `Formats : ${t.formule.formats.tableau} (finale ${t.formule.formats.finale})` : `Format : ${t.formule.formats.classement}`;
        y = doc.titre(p.titre, y, [formats + '. Cases de droite : un set par case.', g === grands[0] && i === 0 ? aide : null].filter(Boolean).join(' '));
        dessinerArbre(doc, p.n, MARGE, y + 4, doc.L - 2 * MARGE, doc.H - y - 18, p.max, p.vainqueur ? g.rangDebut : undefined, g.principal);
      });
    }
    // petits arbres (matchs de classement) : plusieurs par page
    let y = doc.H;
    for (const a of petits) {
      const L = feuilles(a.racine, 99);
      const hauteur = L * 21 + 10;
      if (y + hauteur > doc.H - 14) {
        y = doc.page('landscape');
        y = doc.titre(tab.principal ? 'Matchs de classement' : `${tab.nom} — matchs de classement`, y, `Format : ${t.formule.formats.classement}.`);
      }
      doc.d.setFont('helvetica', 'bold').setFontSize(9.5).text(txt(a.titre), MARGE, y + 3);
      const larg = Math.min(doc.L - 2 * MARGE, (a.profondeur + 0.6) * 75);
      dessinerArbre(doc, a.racine, MARGE, y + 6, larg, L * 21, 99, a.rangDebut);
      y += hauteur;
    }
  }
}

// --- Planning --------------------------------------------------------------------------------

const matchsAJouer = (t: Tournoi) => t.matchs.filter((m) => !estExempt(t, m) && !m.resultat?.auto);

function sectionPlanning(doc: Doc) {
  const t = doc.t;
  const ms = matchsAJouer(t);
  const planifies = ms.filter((m) => m.debut).sort((a, b) => a.debut!.localeCompare(b.debut!) || nomTerrain(t, a.terrainId).localeCompare(nomTerrain(t, b.terrainId), 'fr', { numeric: true }));
  const jours = [...new Set(planifies.map((m) => m.debut!.slice(0, 10)))];
  const ligne = (m: Match) => [heure(m.debut), nomTerrain(t, m.terrainId), libelleCourt(m) === m.libelle ? m.libelle : m.libelle.replace(' · ', '\n'), m.format,
    equipeOuAttente(t, m, 'A'), equipeOuAttente(t, m, 'B'), texteScore(m.resultat),
    m.resultat ? nomPaireId(t, resoudre(t, { k: 'gagnant', matchId: m.id })) : ''];
  const opts = {
    styles: { font: 'helvetica' as const, fontSize: 7.5, cellPadding: 1.3, lineColor: 150, lineWidth: 0.15, textColor: 0, minCellHeight: 8, valign: 'middle' as const },
    columnStyles: { 0: { cellWidth: 11, fontStyle: 'bold' as const }, 1: { cellWidth: 17 }, 2: { cellWidth: 27 }, 3: { cellWidth: 9 }, 6: { cellWidth: 24 }, 7: { cellWidth: 28 } },
    didParseCell: (c: CellHookData) => {
      if (c.section === 'body' && (c.column.index === 4 || c.column.index === 5) && String(c.cell.raw).startsWith('(')) { c.cell.styles.textColor = 140; c.cell.styles.fontStyle = 'italic'; }
    },
  };
  const entete = ['Heure', 'Terrain', 'Match', 'Fmt', 'Paire A', 'Paire B', 'Score', 'Vainqueur'];
  if (!jours.length) {
    const y = doc.titre('Planning', doc.page(), 'Aucun match n\'est encore programmé (onglet Planning de l\'application).');
    if (ms.length) doc.tableau(y, entete, [...ms].sort((a, b) => a.ordre - b.ordre).map(ligne), opts);
    return;
  }
  for (const j of jours) {
    let y = doc.titre(`Planning — ${jourLong(j)}`, doc.page(), 'Ordre de passage prévu. Les horaires sont indicatifs : un match peut commencer dès que le terrain et les deux paires sont libres (temps de repos respectés).');
    y = doc.tableau(y, entete, planifies.filter((m) => m.debut!.startsWith(j)).map(ligne), opts);
    // grille horaire : une colonne par terrain
    const lignesJ = planifies.filter((m) => m.debut!.startsWith(j));
    // créneaux vides compris (ex. 19:00 entre 18:30 et 19:30) : on peut y noter un match déplacé
    const heures = creneauxJour(t, j, lignesJ.map((m) => m.debut!)).map((d) => heure(d));
    const terrains = t.terrains.filter((c) => lignesJ.some((m) => m.terrainId === c.id));
    const texteCellule = (m: Match) => `${libelleCourt(m) === m.libelle ? m.libelle : m.libelle.replace(' · ', ' ')}\n${equipeOuAttente(t, m, 'A')}\n${equipeOuAttente(t, m, 'B')}`;
    if (terrainsAuFil(t) && lignesJ.some((m) => !m.terrainId)) {
      // terrains attribués au lancement : une case par terrain disponible, terrain à noter à la main
      const n = Math.max(1, t.terrains.length, ...heures.map((h) => lignesJ.filter((m) => heure(m.debut) === h).length));
      if (n <= 8) {
        y = doc.page();
        y = doc.titre(`Grille horaire — ${jourLong(j)}`, y, 'Terrains attribués au lancement de chaque match : noter le terrain dans la case.');
        const cellule = (h: string, i: number) => {
          const m = lignesJ.filter((x) => heure(x.debut) === h)[i];
          return m ? `${texteCellule(m)}\nTerrain : ${nomTerrain(t, m.terrainId) || '.........'}` : '';
        };
        doc.tableau(y, ['Heure', ...Array.from({ length: n }, (_, i) => `Match ${i + 1}`)], heures.map((h) => [h, ...Array.from({ length: n }, (_, i) => cellule(h, i))]), {
          styles: { font: 'helvetica', fontSize: n > 5 ? 6 : 6.8, cellPadding: 1.2, lineColor: 150, lineWidth: 0.15, textColor: 0, valign: 'top', minCellHeight: 10 },
          columnStyles: { 0: { cellWidth: 12, fontStyle: 'bold' } },
        });
      }
    } else if (terrains.length > 1 && terrains.length <= 8) {
      y = doc.page();
      y = doc.titre(`Grille horaire — ${jourLong(j)}`, y);
      const cellule = (h: string, c: string) => lignesJ.filter((m) => heure(m.debut) === h && m.terrainId === c).map(texteCellule).join('\n\n');
      doc.tableau(y, ['Heure', ...terrains.map((c) => c.nom)], heures.map((h) => [h, ...terrains.map((c) => cellule(h, c.id))]), {
        styles: { font: 'helvetica', fontSize: terrains.length > 5 ? 6 : 6.8, cellPadding: 1.2, lineColor: 150, lineWidth: 0.15, textColor: 0, valign: 'top' },
        columnStyles: { 0: { cellWidth: 12, fontStyle: 'bold' } },
      });
    }
  }
  const nonPlanifies = ms.filter((m) => !m.debut);
  if (nonPlanifies.length) {
    const y = doc.titre('Matchs non programmés', doc.page());
    doc.tableau(y, entete, nonPlanifies.sort((a, b) => a.ordre - b.ordre).map(ligne), opts);
  }
}

function sectionConvocations(doc: Doc, avance: number) {
  const t = doc.t;
  const liste = convocations(t, avance).sort((a, b) => (a.heure ?? '9999').localeCompare(b.heure ?? '9999'));
  if (!liste.length) return;
  const y = doc.titre('Convocations', doc.page(), `Chaque paire est convoquée ${avance} min avant son premier match à venir. Cocher la case quand la paire a été prévenue, puis quand elle est arrivée.`);
  doc.tableau(y, ['Paire', 'Convocation', 'Match', 'Terrain', 'Adversaire', 'Prévenue', 'Arrivée'], liste.map((c) => [
    nomPaireId(t, c.paireId),
    c.heure ? `${jourCourt(c.heure)} ${heure(c.heure)}` : 'à venir',
    c.match ? `${heure(c.match.debut)} · ${libelleCourt(c.match)}` : '',
    c.match ? nomTerrain(t, c.match.terrainId) || 'à définir' : '',
    c.adversaire ? (c.adversaire === 'BYE' ? 'exempt' : nomPaireId(t, c.adversaire)) : c.match ? `(${attente(t, resoudre(t, c.match.a) === c.paireId ? c.match.b : c.match.a)})` : '',
    LIGNE_VIDE, LIGNE_VIDE,
  ]), {
    styles: { font: 'helvetica', fontSize: 8, cellPadding: 1.5, lineColor: 150, lineWidth: 0.15, textColor: 0, minCellHeight: 7, valign: 'middle' },
    columnStyles: { 1: { fontStyle: 'bold', cellWidth: 24 }, 3: { cellWidth: 18 }, 5: { cellWidth: 15 }, 6: { cellWidth: 15 } },
    didDrawCell: (c: CellHookData) => {
      if (c.section === 'body' && c.column.index >= 5) doc.case(c.cell.x + c.cell.width / 2 - 1.5, c.cell.y + c.cell.height / 2 + 1.5, 3);
    },
  });
}

// --- Feuilles de match -----------------------------------------------------------------------

function feuilleMatch(doc: Doc, m: Match, y: number, h: number) {
  const t = doc.t;
  const d = doc.d;
  const x = MARGE, w = doc.L - 2 * MARGE;
  d.setDrawColor(0).setLineWidth(0.4).rect(x, y, w, h);
  d.setFont('helvetica', 'bold').setFontSize(11).text(txt(m.libelle), x + 3, y + 6);
  d.setFont('helvetica', 'normal').setFontSize(8).setTextColor(70);
  d.text(txt(t.nom), x + w - 3, y + 6, { align: 'right' });
  const quand = m.debut ? `${jourLong(m.debut)} à ${heure(m.debut)}` : 'Date et heure : ........................';
  const neuves = ballesNeuves(t, m) ? ' · Balles neuves' : '';
  d.text(txt(`${quand} · Terrain : ${nomTerrain(t, m.terrainId) || '..............'}${neuves}`), x + 3, y + 11);
  d.text(txt(`Format ${m.format} : ${DEF_FORMATS[m.format].libelle}`), x + 3, y + 15);
  d.setTextColor(0);
  // grille des scores
  const ns = nbSets(m.format);
  const gx = x + 3, gy = y + 19, nomW = w - 6 - ns * 18, rh = 9;
  d.setFont('helvetica', 'bold').setFontSize(7.5);
  for (let s = 0; s < ns; s++) {
    const dernier = s === ns - 1 && DEF_FORMATS[m.format].dernierSetSuperJD && ns > 1;
    d.text(dernier ? 'Super JD' : m.format === 'E' ? 'Super JD' : `Set ${s + 1}`, gx + nomW + s * 18 + 9, gy - 1, { align: 'center' });
  }
  (['A', 'B'] as const).forEach((cote, i) => {
    const yy = gy + i * rh;
    d.setLineWidth(0.3).rect(gx, yy, nomW, rh);
    for (let s = 0; s < ns; s++) d.rect(gx + nomW + s * 18, yy, 18, rh);
    const nom = equipe(t, m, cote);
    if (nom) d.setFont('helvetica', 'bold').setFontSize(10).text(doc.ajuste(nom, nomW - 4), gx + 2, yy + 6);
    else {
      d.setFont('helvetica', 'italic').setFontSize(7).setTextColor(150).text(txt(attente(t, cote === 'A' ? m.a : m.b)), gx + 2, yy + 3.5);
      d.setTextColor(0);
    }
    if (m.resultat) {
      d.setFont('helvetica', 'normal').setFontSize(10);
      m.resultat.sets.slice(0, ns).forEach((st, s) => d.text(String(st[i]), gx + nomW + s * 18 + 9, yy + 6, { align: 'center' }));
    }
  });
  let yy = gy + 2 * rh + 6;
  d.setFont('helvetica', 'normal').setFontSize(8.5);
  d.text('Issue :', gx, yy);
  let cx = gx + 12;
  for (const lib of ['Match joué', 'Abandon', 'Forfait (WO)', 'Disqualification']) {
    doc.case(cx, yy, 3);
    d.text(lib, cx + 4.5, yy);
    cx += d.getTextWidth(lib) + 11;
  }
  d.text('Vainqueur :', cx + 4, yy);
  d.setDrawColor(150).setLineWidth(0.2).line(cx + 22, yy + 0.5, x + w - 3, yy + 0.5);
  yy += 8;
  const sw = (w - 6) / 3;
  ['Paire A', 'Paire B', 'Juge-arbitre'].forEach((lib, i) => {
    d.setTextColor(GRIS).setFontSize(7).text(`Signature ${lib}`, gx + i * sw, yy);
    d.setDrawColor(190).line(gx + i * sw, yy + 7, gx + (i + 1) * sw - 6, yy + 7);
  });
  d.setTextColor(0);
}

function sectionFeuilles(doc: Doc) {
  const t = doc.t;
  const ms = matchsAJouer(doc.t).filter((m) => !m.resultat)
    .sort((a, b) => (a.debut ?? '9999').localeCompare(b.debut ?? '9999') || a.ordre - b.ordre);
  if (!ms.length) return;
  const parPage = 4;
  const h = 62;
  ms.forEach((m, i) => {
    if (i % parPage === 0) {
      const y0 = doc.page();
      doc.d.setFont('helvetica', 'bold').setFontSize(9).setTextColor(GRIS).text(txt(`Feuilles de match — ${t.nom}`), MARGE, y0);
      doc.d.setTextColor(0);
    }
    const y = MARGE + 6 + (i % parPage) * (h + 5);
    feuilleMatch(doc, m, y, h);
    // pointillés de découpe
    if (i % parPage < parPage - 1) {
      doc.d.setDrawColor(170).setLineWidth(0.1).setLineDashPattern([1, 1], 0).line(4, y + h + 2.5, doc.L - 4, y + h + 2.5).setLineDashPattern([], 0);
    }
  });
}

function sectionClassement(doc: Doc) {
  const t = doc.t;
  const n = (t.ordrePaires ?? selection(t).retenues).length;
  if (!n) return;
  const y = doc.titre('Classement final', doc.page(), 'Places attribuées par les tableaux (une place distincte par paire).');
  const places = new Map<number, string>();
  for (const m of t.matchs) {
    if (!m.places || !m.resultat) continue;
    const g = resoudre(t, { k: 'gagnant', matchId: m.id }), p = resoudre(t, { k: 'perdant', matchId: m.id });
    if (g && g !== 'BYE') places.set(m.places[0], nomPaireId(t, g));
    if (p && p !== 'BYE') places.set(m.places[1], nomPaireId(t, p));
  }
  doc.tableau(y, ['Place', 'Paire', 'Observations'], Array.from({ length: n }, (_, i) => [String(i + 1), places.get(i + 1) ?? '', '']), {
    styles: { font: 'helvetica', fontSize: 9, cellPadding: 1.5, lineColor: 150, lineWidth: 0.15, textColor: 0, minCellHeight: 7.5, valign: 'middle' },
    columnStyles: { 0: { cellWidth: 14, halign: 'center', fontStyle: 'bold' }, 1: { cellWidth: 95 } },
  });
}

function sectionTirages(doc: Doc) {
  const t = doc.t;
  if (!t.tirages.length) return;
  let y = doc.titre('Journal des tirages au sort', doc.page());
  for (const ti of t.tirages) {
    y = doc.sousTitre(`${ti.libelle} — ${new Date(ti.date).toLocaleString('fr-FR')}`, y);
    for (const l of ti.details) y = doc.paragraphe('• ' + l, y, 7.5);
    y += 2;
  }
}

/** Construit le PDF et renvoie son contenu binaire. */
export function exporterPdf(t: Tournoi, o: OptionsPdf = OPTIONS_PDF_DEFAUT): Uint8Array {
  const doc = new Doc(t, o.charte ?? true);
  if (o.infos) sectionInfos(doc);
  if (o.inscrits) sectionInscrits(doc);
  if (o.poules) sectionPoules(doc);
  if (o.tableaux) sectionTableaux(doc);
  if (o.planning) sectionPlanning(doc);
  if (o.convocations) sectionConvocations(doc, o.avanceConvocation);
  if (o.feuilles) sectionFeuilles(doc);
  if (o.classement) sectionClassement(doc);
  if (o.tirages) sectionTirages(doc);
  if (doc.premiere) doc.paragraphe('Rien à exporter.', doc.page());
  doc.pieds();
  return new Uint8Array(doc.d.output('arraybuffer'));
}
