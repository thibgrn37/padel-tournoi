// Écran de diffusion (TV / vidéoprojecteur) : pages qui défilent automatiquement.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { arbres, type Arbre as ArbreT } from '../engine/arbres';
import { classementPoule } from '../engine/poules';
import { classementFinal, estExempt, nomPaireId, resoudre } from '../engine/tournoi';
import type { Affichage, CouleursAffichage, Poule, Tournoi } from '../engine/types';
import { Arbre } from './Arbre';
import { heure, dateCourte } from './commun';

/** Couleurs officielles de la charte BØ Sports Social Club. */
export const BO = { beige: '#f0e6c2', vert: '#00291b', kaki: '#636e4e', orange: '#8e402e', bordeaux: '#390114' } as const;

/** Thèmes d'affichage tirés de la charte (contrastes vérifiés : texte ≥ 4,5:1, objets ≥ 3:1 ou liseré beige). */
export const CHARTE: Record<'vert' | 'beige' | 'bordeaux', CouleursAffichage> = {
  // Fond vert foncé, texte beige ; matchs en cases bordeaux avec liseré beige (objet foncé sur fond foncé).
  vert: { fond: BO.vert, texte: BO.beige, accent: BO.beige, carte: BO.bordeaux, gagnant: BO.beige, traits: BO.beige },
  // Fond beige façon « programme des tournois » : texte bordeaux, titres kaki, vainqueurs vert foncé.
  beige: { fond: BO.beige, texte: BO.bordeaux, accent: BO.kaki, carte: BO.beige, gagnant: BO.vert, traits: BO.bordeaux },
  // Fond bordeaux (ambiance club-house), cases vert foncé avec liseré beige.
  bordeaux: { fond: BO.bordeaux, texte: BO.beige, accent: BO.beige, carte: BO.vert, gagnant: BO.beige, traits: BO.beige },
};

export const AFFICHAGE_DEFAUT: Affichage = {
  titre: '',
  sousTitre: '',
  couleurs: CHARTE.vert,
  rotationSecondes: 15,
  decor: true,
  pages: { programme: true, poules: true, tableaux: true, classement: true },
};

export const affichageDe = (t: Tournoi): Affichage => ({
  ...AFFICHAGE_DEFAUT, ...t.affichage,
  couleurs: { ...AFFICHAGE_DEFAUT.couleurs, ...t.affichage?.couleurs },
  pages: { ...AFFICHAGE_DEFAUT.pages, ...t.affichage?.pages },
});

export type Page =
  | { k: 'programme'; titre: string }
  | { k: 'poules'; titre: string; poules: Poule[] }
  | { k: 'arbres'; titre: string; arbres: ArbreT[] }
  | { k: 'classement'; titre: string };

const morceaux = <T,>(l: T[], n: number) => Array.from({ length: Math.ceil(l.length / n) }, (_, i) => l.slice(i * n, i * n + n));

export function construirePages(t: Tournoi, a: Affichage): Page[] {
  const pages: Page[] = [];
  const restants = t.matchs.filter((m) => !m.resultat && m.debut && !estExempt(t, m));
  if (a.pages.programme && restants.length) pages.push({ k: 'programme', titre: 'Prochains matchs' });
  if (a.pages.poules && t.poules.length) {
    const ch = morceaux(t.poules, t.poules.length <= 6 ? 6 : 4);
    ch.forEach((p, i) => pages.push({ k: 'poules', titre: ch.length > 1 ? `Poules (${i + 1}/${ch.length})` : 'Poules', poules: p }));
  }
  if (a.pages.tableaux) {
    const tous = arbres(t);
    for (const tab of t.tableaux) {
      const l = tous.filter((x) => x.racine.match.groupeId === tab.id);
      const grands = l.filter((x) => x.principal || x.profondeur >= 3);
      const petits = l.filter((x) => !grands.includes(x));
      grands.forEach((g) => pages.push({ k: 'arbres', titre: g.titre, arbres: [g] }));
      morceaux(petits, 4).forEach((p) => pages.push({ k: 'arbres', titre: tab.principal ? 'Matchs de classement' : `Classement — places ${tab.rangDebut} et suivantes`, arbres: p }));
    }
  }
  if (a.pages.classement && classementFinal(t).lignes.length) pages.push({ k: 'classement', titre: 'Classement' });
  return pages;
}

/** Met le contenu à l'échelle pour qu'il remplisse l'espace sans déborder. */
function Ajuste({ children, cle }: { children: ReactNode; cle: string }) {
  const cadre = useRef<HTMLDivElement>(null);
  const contenu = useRef<HTMLDivElement>(null);
  const [echelle, setEchelle] = useState(1);
  useLayoutEffect(() => {
    const calc = () => {
      const c = cadre.current, k = contenu.current;
      if (!c || !k) return;
      const s = Math.min(c.clientWidth / k.scrollWidth, c.clientHeight / k.scrollHeight, 2.2);
      setEchelle(Number.isFinite(s) && s > 0 ? s : 1);
    };
    calc();
    const ro = new ResizeObserver(calc);
    if (cadre.current) ro.observe(cadre.current);
    return () => ro.disconnect();
  }, [cle]);
  return (
    <div ref={cadre} className="d-cadre">
      <div ref={contenu} className="d-contenu" style={{ transform: `scale(${echelle})` }}>{children}</div>
    </div>
  );
}

function ContenuPage({ t, p }: { t: Tournoi; p: Page }) {
  if (p.k === 'programme') {
    const ms = t.matchs.filter((m) => !m.resultat && m.debut && !estExempt(t, m)).sort((x, y) => x.debut!.localeCompare(y.debut!)).slice(0, 12);
    return (
      <table className="d-programme">
        <tbody>
          {ms.map((m) => {
            const a = resoudre(t, m.a), b = resoudre(t, m.b);
            return (
              <tr key={m.id}>
                <td className="d-heure">{heure(m.debut)}<div className="d-petit">{dateCourte(m.debut)}</div></td>
                <td className="d-terrain">{t.terrains.find((x) => x.id === m.terrainId)?.nom ?? <span className="d-petit">terrain à définir</span>}</td>
                <td><div className="d-petit">{m.libelle}</div>{a ? nomPaireId(t, a) : 'à déterminer'} <span className="d-contre">contre</span> {b ? nomPaireId(t, b) : 'à déterminer'}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    );
  }
  if (p.k === 'poules') {
    return (
      <div className="d-poules">
        {p.poules.map((po) => (
          <div key={po.id} className="d-poule">
            <h3>{po.nom}</h3>
            <table>
              <thead><tr><th></th><th></th><th>Pts</th><th>Sets</th><th>Jeux</th></tr></thead>
              <tbody>
                {classementPoule(po, t.matchs, po.departage).map((l, i) => (
                  <tr key={l.paireId}>
                    <td className="d-rang">{i + 1}</td>
                    <td>{nomPaireId(t, l.paireId)}</td>
                    <td><b>{l.points}</b></td>
                    <td>{l.setsPour - l.setsContre > 0 ? '+' : ''}{l.setsPour - l.setsContre}</td>
                    <td>{l.jeuxPour - l.jeuxContre > 0 ? '+' : ''}{l.jeuxPour - l.jeuxContre}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
      </div>
    );
  }
  if (p.k === 'arbres') {
    return (
      <div className={p.arbres.length > 1 ? 'd-arbres-multi' : ''}>
        {p.arbres.map((a) => (
          <div key={a.id} className="d-arbre">
            {p.arbres.length > 1 && <h3>{a.titre}</h3>}
            <Arbre t={t} arbre={a} />
          </div>
        ))}
      </div>
    );
  }
  const { lignes } = classementFinal(t);
  const cols = morceaux(lignes, Math.ceil(lignes.length / (lignes.length > 12 ? 2 : 1)));
  return (
    <div className="d-classement">
      {cols.map((c, i) => (
        <table key={i}><tbody>
          {c.map((l) => <tr key={l.paireId}><td className="d-rang">{l.place}</td><td>{nomPaireId(t, l.paireId)}</td></tr>)}
        </tbody></table>
      ))}
    </div>
  );
}

const luminance = (hex: string) => {
  const n = parseInt(hex.replace('#', '').padEnd(6, '0').slice(0, 6), 16);
  const c = [n >> 16, (n >> 8) & 255, n & 255].map((v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};

/** Grandes courbes fines, un ton à côté du fond (motif officiel de la charte). */
function Courbes({ fond, texte }: { fond: string; texte: string }) {
  // Fond clair : un ton plus sombre ; fond très foncé : un soupçon de la couleur du texte pour rester visible.
  const trait = luminance(fond) > 0.3 ? `color-mix(in srgb, ${fond} 88%, black)` : `color-mix(in srgb, ${fond} 90%, ${texte})`;
  const courbes = [
    'M -100 820 C 300 520, 700 980, 1100 640 S 1700 300, 2020 560',
    'M -100 880 C 320 600, 720 1040, 1120 700 S 1720 380, 2020 640',
    'M -100 940 C 340 680, 740 1100, 1140 760 S 1740 460, 2020 720',
    'M -100 120 C 260 380, 620 -40, 1000 260 S 1600 520, 2020 220',
    'M -100 60 C 240 300, 600 -120, 980 180 S 1580 440, 2020 140',
    'M 1300 -60 C 1180 300, 1560 520, 1420 1140',
    'M 1380 -60 C 1260 300, 1640 520, 1500 1140',
  ];
  return (
    <svg className="d-courbes" viewBox="0 0 1920 1080" preserveAspectRatio="xMidYMid slice" aria-hidden>
      {courbes.map((d, i) => <path key={i} d={d} fill="none" stroke={trait} strokeWidth={2.2} />)}
    </svg>
  );
}

export function Diffusion({ t, ecran, pageForcee, onFermer }: {
  t: Tournoi; ecran: boolean; pageForcee?: number; onFermer?: () => void;
}) {
  const a = affichageDe(t);
  const pages = construirePages(t, a);
  const [i, setI] = useState(0);
  const idx = pageForcee ?? (pages.length ? i % pages.length : 0);
  useEffect(() => {
    if (!ecran || pages.length < 2) return;
    const id = setInterval(() => setI((x) => x + 1), Math.max(3, a.rotationSecondes) * 1000);
    return () => clearInterval(id);
  }, [ecran, pages.length, a.rotationSecondes]);
  useEffect(() => {
    if (!ecran) return;
    const touche = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') setI((x) => x + 1);
      if (e.key === 'ArrowLeft') setI((x) => x - 1 + pages.length);
      if (e.key === 'Escape') onFermer?.();
    };
    window.addEventListener('keydown', touche);
    return () => window.removeEventListener('keydown', touche);
  }, [ecran, pages.length, onFermer]);
  const c = a.couleurs;
  const style = {
    '--d-fond': c.fond, '--d-texte': c.texte, '--d-accent': c.accent, '--d-carte': c.carte, '--d-gagnant': c.gagnant, '--d-traits': c.traits,
  } as React.CSSProperties;
  const p = pages[idx];
  return (
    <div className={`diffusion ${ecran ? 'd-ecran' : 'd-apercu'}${a.decor ? ' d-decor' : ''}`} style={style}>
      {a.decor && <Courbes fond={c.fond} texte={c.texte} />}
      {a.decor && <div className="d-barres" aria-hidden><span /><span /></div>}
      <div className="d-entete">
        {a.logo && <img src={a.logo} alt="" className="d-logo" />}
        <div className="d-titres">
          <div className="d-titre">{a.titre || t.nom}</div>
          {(a.sousTitre || t.lieu) && <div className="d-sous-titre">{a.sousTitre || t.lieu}</div>}
        </div>
        <div className="d-page-titre">{p?.titre}</div>
      </div>
      <div className="d-corps">
        {p ? <Ajuste cle={`${idx}-${p.titre}`}><ContenuPage t={t} p={p} /></Ajuste> : <div className="d-vide">Rien à afficher pour l'instant.</div>}
      </div>
      {pages.length > 1 && (
        <div className="d-points">{pages.map((_, k) => <span key={k} className={k === idx ? 'actif' : ''} />)}</div>
      )}
    </div>
  );
}
