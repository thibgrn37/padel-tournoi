import { describe, expect, it } from 'vitest';
import { mkdirSync, writeFileSync as ecrire } from 'node:fs';

// PDF_DEMO=1 npx vitest run src/export : écrit les PDF de démonstration dans /tmp/pdf
const writeFileSync = (f: string, d: Uint8Array) => { expect(d.length).toBeGreaterThan(1000); if (process.env.PDF_DEMO) ecrire(f, d); };
import { exporterPdf, OPTIONS_PDF_DEFAUT } from './pdf';
import { planifier } from '../engine/planning';
import { genererFormule, nouveauTournoi, saisirResultat, resoudre } from '../engine/tournoi';
import type { Paire, Tournoi } from '../engine/types';

const NOMS = ['Martin', 'Bernard', 'Dubois', 'Thomas', 'Robert', 'Richard', 'Petit', 'Durand', 'Leroy', 'Moreau', 'Simon', 'Laurent', 'Lefèvre', 'Michel', 'Garcia', 'David', 'Bertrand', 'Roux', 'Vincent', 'Fournier', 'Morel', 'Girard', 'André', 'Lefebvre', 'Mercier', 'Dupont', 'Lambert', 'Bonnet', 'François', 'Martinez'];
const PRENOMS = ['Lucas', 'Hugo', 'Théo', 'Léo', 'Jules', 'Noé', 'Louis', 'Arthur', 'Gabriel', 'Raphaël'];

function tournoi(n: number, type: Tournoi['formule']['type'], nbPoules = 4, directs = 0): Tournoi {
  const t = nouveauTournoi();
  t.nom = 'Open de Noël';
  t.lieu = 'Padel Club Test';
  t.categorie = 'P100';
  t.journees = [{ date: '2026-12-19', debut: '08:30', fin: '23:00' }, { date: '2026-12-20', debut: '09:00', fin: '19:00' }];
  t.terrains = [1, 2, 3, 4].map((i) => ({ id: `t${i}`, nom: `Terrain ${i}` }));
  t.pauses = [{ date: '2026-12-19', debut: '12:30', fin: '13:30', libelle: 'Déjeuner' }];
  const j = (i: number, k: number) => ({ nom: NOMS[(i * 2 + k) % NOMS.length] + (i >= 15 ? '-' + i : ''), prenom: PRENOMS[(i + k) % PRENOMS.length], sexe: 'H' as const, classement: 2000 + i * 150 + k * 40, licence: String(1000000 + i * 10 + k), club: k ? 'TC Ville' : 'Padel Club Test' });
  t.paires = Array.from({ length: n }, (_, i): Paire => ({ id: `p${i + 1}`, j1: j(i, 0), j2: j(i, 1), ordreInscription: i + 1 }));
  t.paires[n - 1].wildCard = type === 'QUALIF_TF' ? 'Q' : undefined;
  t.formule = { ...t.formule, type, nbPoules, qualifiesParPoule: 2, entreesDirectes: directs, formats: { poules: 'C2', tableau: 'B2', finale: 'B2', classement: 'C2' } };
  return planifier(genererFormule(t, 7)).tournoi;
}

describe('export PDF', () => {
  if (process.env.PDF_DEMO) mkdirSync('/tmp/pdf', { recursive: true });
  it('poules + tableau, avec quelques résultats', () => {
    let t = tournoi(16, 'POULES_TABLEAU');
    const m = t.matchs.find((x) => x.phase === 'POULE')!;
    t = saisirResultat(t, m.id, { sets: [[4, 2], [2, 4], [10, 7]], vainqueur: 'A', issue: 'NORMAL' });
    const pdf = exporterPdf(t, { ...OPTIONS_PDF_DEFAUT, tirages: true });
    writeFileSync('/tmp/pdf/poules.pdf', pdf);
    expect(new TextDecoder().decode(pdf.slice(0, 5))).toBe('%PDF-');
    expect(resoudre(t, m.a)).toBeTruthy();
  });
  it('sans la charte (tout en noir)', () => { writeFileSync('/tmp/pdf/noir.pdf', exporterPdf(tournoi(16, 'POULES_TABLEAU'), { ...OPTIONS_PDF_DEFAUT, charte: false })); });
  it('TMC 24 paires', () => { writeFileSync('/tmp/pdf/tmc.pdf', exporterPdf(tournoi(24, 'TMC'))); });
  it('TMC 40 paires (arbre découpé)', () => { writeFileSync('/tmp/pdf/tmc40.pdf', exporterPdf(tournoi(40, 'TMC'))); });
  it('qualifs + tableau final', () => { writeFileSync('/tmp/pdf/qualif.pdf', exporterPdf(tournoi(20, 'QUALIF_TF', 3, 6))); });
});
