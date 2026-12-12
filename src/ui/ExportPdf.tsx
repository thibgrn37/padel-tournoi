// Fenêtre d'export PDF : choix des parties à imprimer.
import { useState } from 'react';
import type { Tournoi } from '../engine/types';
import { OPTIONS_PDF_DEFAUT, type OptionsPdf } from '../export/options';
import { avertir, enregistrerBinaire, nomFichier } from './stockage';

const PARTIES: [keyof Omit<OptionsPdf, 'avanceConvocation' | 'charte'>, string, string][] = [
  ['infos', 'Informations générales', 'dates, terrains, formule, formats, balles, cases juge-arbitre'],
  ['inscrits', 'Paires inscrites', 'ordre officiel, classements, poids, statut, case « présente »'],
  ['poules', 'Poules', 'grille de résultats et liste des matchs de chaque poule'],
  ['tableaux', 'Tableaux', 'arbres à compléter, avec la méthode de tirage si le tableau n\'est pas encore tiré'],
  ['planning', 'Planning', 'ordre de passage par jour et grille horaire par terrain'],
  ['convocations', 'Convocations', 'heure de convocation de chaque paire, cases « prévenue » et « arrivée »'],
  ['feuilles', 'Feuilles de match', 'une feuille par match restant (4 par page, à découper)'],
  ['classement', 'Classement final', 'places à remplir'],
  ['tirages', 'Journal des tirages', 'détail des tirages au sort effectués'],
];

export function ExportPdf({ t, onFermer }: { t: Tournoi; onFermer: () => void }) {
  const [o, setO] = useState<OptionsPdf>({ ...OPTIONS_PDF_DEFAUT, avanceConvocation: t.convocation?.avance ?? OPTIONS_PDF_DEFAUT.avanceConvocation });
  const [encours, setEncours] = useState(false);
  const creer = async () => {
    setEncours(true);
    try {
      const { exporterPdf } = await import('../export/pdf');
      const octets = exporterPdf(t, o);
      await enregistrerBinaire(octets, `${nomFichier(t)}.pdf`, 'pdf', 'application/pdf');
      onFermer();
    } catch (e) {
      await avertir(`Impossible de créer le PDF : ${(e as Error).message}`);
    } finally {
      setEncours(false);
    }
  };
  return (
    <div className="modale-fond" onClick={onFermer}>
      <div className="modale" onClick={(e) => e.stopPropagation()}>
        <h3>Exporter le tournoi en PDF</h3>
        <p className="muted">Document imprimable à compléter à la main : ce qui est déjà connu (paires, horaires, résultats) est imprimé, le reste est laissé en blanc.</p>
        {!t.matchs.length && <p className="erreur-texte">Le tirage n'est pas encore fait : seuls les informations générales et les inscrits seront exportés.</p>}
        {PARTIES.map(([cle, nom, aide]) => (
          <label key={cle} className="case">
            <input type="checkbox" checked={o[cle]} onChange={(e) => setO({ ...o, [cle]: e.target.checked })} />
            <span><b>{nom}</b> <span className="muted">— {aide}</span></span>
          </label>
        ))}
        <label className="case" style={{ marginTop: 8 }}>
          <input type="checkbox" checked={o.charte} onChange={(e) => setO({ ...o, charte: e.target.checked })} />
          <span><b>Charte graphique BØ</b> <span className="muted">— titres et en-têtes aux couleurs du club, logo de l'onglet Visualisation (décocher pour une impression tout en noir)</span></span>
        </label>
        {o.convocations && (
          <label>Convocation (minutes avant le match)
            <input type="number" min={0} step={5} value={o.avanceConvocation} onChange={(e) => setO({ ...o, avanceConvocation: Math.max(0, +e.target.value) })} style={{ width: 90 }} />
          </label>
        )}
        <div className="actions">
          <button className="secondaire" onClick={onFermer}>Annuler</button>
          <button disabled={encours || !Object.entries(o).some(([k, v]) => k !== 'avanceConvocation' && k !== 'charte' && v)} onClick={creer}>{encours ? 'Création…' : 'Créer le PDF'}</button>
        </div>
      </div>
    </div>
  );
}
