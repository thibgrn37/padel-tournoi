import { Fragment, useState } from 'react';
import { avanceConvocation, contactsPaire, etatEnvoi, lienMail, lienWhatsApp, listeConvocations, marquerEnvoyees, sujetConvocation, texteConvocation } from '../engine/convocation';
import { changerAttributionTerrains, controlesPlanning, type Convocation, creneauxJour, debutEnMinutes, decalerMatchs, duree, estLance, planifier, terrainsAuFil } from '../engine/planning';
import { DEF_FORMATS, FORMATS } from '../engine/regles';
import { estExempt, nomPaireId, resoudre } from '../engine/tournoi';
import type { FormatCode, Match, ReglagesConvocation, Tournoi } from '../engine/types';
import { ChoixTerrain, dateCourte, heure, PastilleBalles, Problemes, texteScore } from './commun';
import { avertir, confirmer, ouvrirLien } from './stockage';

type Maj = (f: (t: Tournoi) => Tournoi) => void;

const finTexte = (t: Tournoi, m: Match) => {
  const fin = debutEnMinutes(m.debut!) + duree(t, m);
  return `${String(Math.floor((fin % 1440) / 60)).padStart(2, '0')}:${String(fin % 60).padStart(2, '0')}`;
};

export function OngletPlanning({ t, maj }: { t: Tournoi; maj: Maj }) {
  const [edition, setEdition] = useState<Match | null>(null);
  const [message, setMessage] = useState('');
  const [glisse, setGlisse] = useState<string | null>(null);
  const [retard, setRetard] = useState(false);
  const [convoc, setConvoc] = useState(false);
  const [survol, setSurvol] = useState<string | null>(null);
  const auFil = terrainsAuFil(t);
  /** Attribue (ou retire) le terrain d'un match : en attribution au fil du tournoi, c'est le lancement du match. */
  const attribuerTerrain = (id: string, terrainId: string | undefined) =>
    maj((x) => ({ ...x, matchs: x.matchs.map((y) => (y.id === id ? { ...y, terrainId } : y)) }));
  /**
   * Dépose le match glissé sur un créneau : échange avec le match qui s'y trouve, s'il y en a un.
   * Terrains au fil du tournoi : seul l'horaire change (`occupantId` = match déposé dessus).
   */
  const deposer = (debut: string, terrainId: string | undefined, occupantId?: string) => {
    const id = glisse;
    setGlisse(null);
    setSurvol(null);
    if (!id) return;
    maj((x) => {
      const m = x.matchs.find((y) => y.id === id);
      if (!m) return x;
      if (terrainId === undefined) {
        const occ = occupantId ? x.matchs.find((y) => y.id === occupantId && y.id !== id) : undefined;
        if ((m.debut === debut && !occ) || occ?.resultat || (occ && estLance(x, occ))) return x;
        return {
          ...x,
          matchs: x.matchs.map((y) => {
            if (y.id === id) return { ...y, debut, verrouille: true };
            if (occ && y.id === occ.id) return { ...y, debut: m.debut, verrouille: !!m.debut };
            return y;
          }),
        };
      }
      if (m.debut === debut && m.terrainId === terrainId) return x;
      const occupant = x.matchs.find((y) => y.id !== id && y.debut === debut && y.terrainId === terrainId);
      if (occupant?.resultat) return x;
      return {
        ...x,
        matchs: x.matchs.map((y) => {
          if (y.id === id) return { ...y, debut, terrainId, verrouille: true };
          if (occupant && y.id === occupant.id) return { ...y, debut: m.debut, terrainId: m.terrainId, verrouille: !!m.debut };
          return y;
        }),
      };
    });
    setMessage('Match déplacé et verrouillé 🔒. Vérifie les alertes de repos ci-dessus.');
  };
  /** `cle` distingue les cases d'un même créneau quand les terrains ne sont pas attribués. */
  const cible = (debut: string, cle: string, occupe?: Match) => ({
    onDragOver: (e: React.DragEvent) => { if (glisse && !occupe?.resultat && !(occupe && estLance(t, occupe))) { e.preventDefault(); setSurvol(`${debut}|${cle}`); } },
    onDragLeave: () => setSurvol((s) => (s === `${debut}|${cle}` ? null : s)),
    onDrop: (e: React.DragEvent) => { e.preventDefault(); if (auFil) deposer(debut, undefined, occupe?.id); else deposer(debut, cle); },
  });
  const source = (m: Match) => ({
    draggable: !m.resultat && !estLance(t, m),
    onDragStart: (e: React.DragEvent) => { e.dataTransfer.setData('text/plain', m.id); e.dataTransfer.effectAllowed = 'move'; setGlisse(m.id); },
    onDragEnd: () => { setGlisse(null); setSurvol(null); },
  });
  const classeSurvol = (debut: string, terrainId: string) => (survol === `${debut}|${terrainId}` ? ' cible' : '');
  const aJouer = t.matchs.filter((m) => !estExempt(t, m) && !m.resultat?.auto);
  const planifies = aJouer.filter((m) => m.debut);
  const nonPlanifies = aJouer.filter((m) => !m.debut);

  const calculer = async () => {
    if (planifies.some((m) => !m.resultat && !m.verrouille) && !(await confirmer('Recalculer le planning ? Les matchs joués et les matchs verrouillés 🔒 gardent leur horaire.'))) return;
    const r = planifier(t);
    maj(() => r.tournoi);
    setMessage(r.nonPlanifies.length ? `${r.nonPlanifies.length} match(s) n'ont pas pu être placés : ajoute une journée, des terrains ou élargis les horaires.` : 'Planning calculé.');
  };

  const jours = [...new Set(planifies.map((m) => m.debut!.slice(0, 10)))].sort();
  return (
    <div>
      <div className="barre">
        <button onClick={calculer} disabled={!t.matchs.length}>{planifies.length ? 'Recalculer le planning' : 'Calculer le planning'}</button>
        <button className="secondaire" onClick={() => setRetard(true)} disabled={!planifies.some((m) => !m.resultat)}>⏱ Retard…</button>
        <button className={convoc ? '' : 'secondaire'} onClick={() => setConvoc((x) => !x)} disabled={!planifies.length}>{convoc ? 'Retour au planning' : '✉️ Convocations'}</button>
        <label className="case" title="Au fil du tournoi : le planning fixe les horaires et le nombre de matchs par créneau, le terrain se choisit au lancement de chaque match.">
          <input type="checkbox" checked={auFil} onChange={async (e) => {
            const v = e.target.checked;
            if (v && planifies.some((m) => !m.resultat && m.terrainId) && !(await confirmer('Attribuer les terrains au fil du tournoi ? Les matchs non joués gardent leur horaire mais perdent leur terrain.'))) return;
            maj((x) => changerAttributionTerrains(x, v ? 'AU_FIL' : 'PLANNING'));
            setMessage(v ? 'Terrains attribués au fil du tournoi : choisis le terrain au lancement de chaque match.' : 'Le prochain calcul du planning attribuera aussi un terrain à chaque match.');
          }} /> Terrains attribués au fil du tournoi
        </label>
        <span className="muted">{planifies.length} match(s) programmé(s){nonPlanifies.length ? `, ${nonPlanifies.length} non programmé(s)` : ''}. Glisse un match sur un autre créneau pour le déplacer (sur un match : ils s'échangent), ou clique dessus pour choisir l'heure exacte.{auFil ? ' Choisis le terrain au lancement du match.' : ''}</span>
      </div>
      {message && <p className="info">{message}</p>}
      {retard && <Retard t={t} onFermer={() => setRetard(false)} onValider={(date, min, depuis) => {
        maj((x) => decalerMatchs(x, date, min, depuis));
        setRetard(false);
        setMessage(`Matchs du ${dateCourte(date + 'T12:00')} à partir de ${depuis} décalés de ${min > 0 ? '+' : ''}${min} min. Vérifie les alertes ci-dessous (fin de journée, pauses).`);
      }} />}
      {convoc ? <Convocations t={t} maj={maj} /> : <>
      <Problemes liste={controlesPlanning(t)} okTexte={planifies.length ? 'Temps de repos, nombre de matchs par jour et terrains respectés' : undefined} />
      {jours.map((j) => {
        const ms = planifies.filter((m) => m.debut!.startsWith(j)).sort((a, b) => a.debut!.localeCompare(b.debut!) || (a.terrainId ?? '').localeCompare(b.terrainId ?? '') || a.ordre - b.ordre);
        const heures = creneauxJour(t, j, ms.map((m) => m.debut!));
        // terrains au fil du tournoi : autant de cases par créneau que de terrains (plus si le créneau déborde)
        const nCases = Math.max(1, t.terrains.length, ...heures.map((h) => ms.filter((x) => x.debut === h).length));
        const caseMatch = (m: Match, h: string, cle: string) => {
          const a = resoudre(t, m.a), b = resoudre(t, m.b);
          const lance = estLance(t, m);
          return (
            <td key={cle} className={`case-match ${m.resultat ? 'joue' : ''}${glisse === m.id ? ' glisse' : ''}${classeSurvol(h, cle)}`} onClick={() => setEdition(m)} {...source(m)} {...cible(h, cle, m)}>
              <div className="muted">{m.verrouille ? '🔒 ' : ''}{lance ? '▶ ' : ''}{m.libelle} · {m.format} · fin {finTexte(t, m)} <PastilleBalles t={t} m={m} /></div>
              <div>{a ? nomPaireId(t, a) : '…'}</div>
              <div>{b ? nomPaireId(t, b) : '…'}</div>
              {m.resultat && <div className="score">{texteScore(m.resultat)}{auFil && m.terrainId ? <span className="muted"> · {t.terrains.find((c) => c.id === m.terrainId)?.nom}</span> : null}</div>}
              {auFil && !m.resultat && <ChoixTerrain t={t} m={m} onChoix={(id) => attribuerTerrain(m.id, id)} />}
            </td>
          );
        };
        return (
          <section key={j} className="carte">
            <h2>{new Date(j + 'T12:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })}</h2>
            <table className="tableau-simple planning">
              <thead><tr><th>Heure</th>{auFil
                ? <th colSpan={nCases}>Matchs du créneau ({t.terrains.length} terrain{t.terrains.length > 1 ? 's' : ''}, attribués au lancement)</th>
                : t.terrains.map((c) => <th key={c.id}>{c.nom}</th>)}</tr></thead>
              <tbody>
                {heures.map((h) => {
                  const duCreneau = ms.filter((x) => x.debut === h);
                  return (
                    <tr key={h}>
                      <td className="heure">{heure(h)}{!duCreneau.length && <div className="case-creneau-libre">libre</div>}</td>
                      {auFil
                        ? Array.from({ length: nCases }, (_, i) => {
                          const m = duCreneau[i];
                          const cle = `c${i}`;
                          if (!m) return <td key={cle} className={`case-vide${classeSurvol(h, cle)}`} {...cible(h, cle)}></td>;
                          return caseMatch(m, h, cle);
                        })
                        : t.terrains.map((c) => {
                          const m = duCreneau.find((x) => x.terrainId === c.id);
                          if (!m) return <td key={c.id} className={`case-vide${classeSurvol(h, c.id)}`} {...cible(h, c.id)}></td>;
                          return caseMatch(m, h, c.id);
                        })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>
        );
      })}
      {nonPlanifies.length > 0 && planifies.length > 0 && (
        <section className="carte">
          <h3>Matchs non programmés</h3>
          <ul>{nonPlanifies.map((m) => <li key={m.id} {...source(m)} className="glissable"><button className="lien" onClick={() => setEdition(m)}>{m.libelle}</button></li>)}</ul>
        </section>
      )}
      </>}
      {edition && <EditionMatch t={t} m={edition} onFermer={() => setEdition(null)} onValider={(m) => { maj((x) => ({ ...x, matchs: x.matchs.map((y) => (y.id === m.id ? m : y)) })); setEdition(null); }} />}
    </div>
  );
}

function EditionMatch({ t, m, onValider, onFermer }: { t: Tournoi; m: Match; onValider: (m: Match) => void; onFermer: () => void }) {
  const [date, setDate] = useState(m.debut?.slice(0, 10) ?? t.journees[0]?.date ?? '');
  const [h, setH] = useState(m.debut?.slice(11, 16) ?? '09:00');
  const auFil = terrainsAuFil(t);
  const [terrainId, setTerrainId] = useState<string | undefined>(m.terrainId ?? (auFil ? undefined : t.terrains[0]?.id));
  const [format, setFormat] = useState<FormatCode>(m.format);
  const [verrouille, setVerrouille] = useState(m.verrouille ?? true);
  return (
    <div className="modale-fond" onClick={onFermer}>
      <div className="modale" onClick={(e) => e.stopPropagation()}>
        <h3>{m.libelle}</h3>
        <div className="ligne">
          <label>Jour
            <select value={date} onChange={(e) => setDate(e.target.value)}>
              {t.journees.map((j) => <option key={j.date} value={j.date}>{j.date}</option>)}
            </select>
          </label>
          <label>Heure<input type="time" value={h} onChange={(e) => setH(e.target.value)} /></label>
          <label>Terrain
            <select value={terrainId ?? ''} onChange={(e) => setTerrainId(e.target.value || undefined)}>
              {auFil && <option value="">À définir (au lancement)</option>}
              {t.terrains.map((c) => {
                const o = auFil ? t.matchs.find((x) => x.id !== m.id && x.terrainId === c.id && estLance(t, x)) : undefined;
                return <option key={c.id} value={c.id}>{c.nom}{o ? ` (occupé : ${o.libelle})` : ''}</option>;
              })}
            </select>
          </label>
        </div>
        <label>Format
          <select value={format} onChange={(e) => setFormat(e.target.value as FormatCode)} disabled={!!m.resultat}>
            {FORMATS.map((f) => <option key={f} value={f}>{f} — {DEF_FORMATS[f].libelle}</option>)}
          </select>
        </label>
        <label className="case"><input type="checkbox" checked={verrouille} onChange={(e) => setVerrouille(e.target.checked)} /> Verrouiller (le recalcul du planning ne le déplace pas)</label>
        <div className="actions">
          {m.debut && !m.resultat && <button className="secondaire" onClick={() => onValider({ ...m, debut: undefined, terrainId: undefined, verrouille: false })}>Retirer du planning</button>}
          <button className="secondaire" onClick={onFermer}>Annuler</button>
          <button onClick={() => onValider({ ...m, debut: `${date}T${h}`, terrainId, format, verrouille })}>Enregistrer</button>
        </div>
        {auFil && <p className="aide">Choisir un terrain lance le match : le recalcul du planning ne le déplace plus.</p>}
      </div>
    </div>
  );
}

function Retard({ t, onValider, onFermer }: { t: Tournoi; onValider: (date: string, minutes: number, depuis: string) => void; onFermer: () => void }) {
  const jours = [...new Set(t.matchs.filter((m) => !m.resultat && m.debut).map((m) => m.debut!.slice(0, 10)))].sort();
  const auj = new Date();
  const aujTexte = `${auj.getFullYear()}-${String(auj.getMonth() + 1).padStart(2, '0')}-${String(auj.getDate()).padStart(2, '0')}`;
  const [date, setDate] = useState(jours.includes(aujTexte) ? aujTexte : jours[0] ?? '');
  const [depuis, setDepuis] = useState(jours.includes(aujTexte) ? `${String(auj.getHours()).padStart(2, '0')}:${String(auj.getMinutes()).padStart(2, '0')}` : '00:00');
  const [minutes, setMinutes] = useState(30);
  const n = t.matchs.filter((m) => !m.resultat && m.debut?.startsWith(date) && m.debut.slice(11, 16) >= depuis).length;
  return (
    <div className="modale-fond" onClick={onFermer}>
      <div className="modale" onClick={(e) => e.stopPropagation()}>
        <h3>Retard sur le planning</h3>
        <div className="ligne">
          <label>Jour
            <select value={date} onChange={(e) => setDate(e.target.value)}>
              {jours.map((j) => <option key={j} value={j}>{dateCourte(j + 'T12:00')}</option>)}
            </select>
          </label>
          <label>Matchs prévus à partir de<input type="time" value={depuis} onChange={(e) => setDepuis(e.target.value)} /></label>
        </div>
        <div className="ligne">
          {[10, 15, 20, 30, 45, 60].map((x) => <button key={x} className={minutes === x ? '' : 'secondaire'} onClick={() => setMinutes(x)}>+{x} min</button>)}
          <label>Autre<input type="number" step={5} value={minutes} onChange={(e) => setMinutes(+e.target.value)} style={{ width: 80 }} /></label>
        </div>
        <p className="aide">{n} match(s) non joué(s) seront décalés de {minutes} min (une valeur négative les avance). Les matchs déjà joués ne bougent pas.</p>
        <div className="actions">
          <button className="secondaire" onClick={onFermer}>Annuler</button>
          <button onClick={() => onValider(date, minutes, depuis)} disabled={!n || !minutes}>Décaler</button>
        </div>
      </div>
    </div>
  );
}

function Convocations({ t, maj }: { t: Tournoi; maj: Maj }) {
  const [copie, setCopie] = useState('');
  const [ouvert, setOuvert] = useState<string | null>(null);
  const avance = avanceConvocation(t);
  const liste = listeConvocations(t);
  const terrain = (id?: string) => t.terrains.find((x) => x.id === id)?.nom ?? '';
  const texte = (c: Convocation) => texteConvocation(t, c);
  const sujet = sujetConvocation(t);
  const setReglage = (v: Partial<ReglagesConvocation>) => maj((x) => ({ ...x, convocation: { avance: avanceConvocation(x), ...x.convocation, ...v } }));
  const marquer = (cs: Convocation[]) => maj((x) => marquerEnvoyees(x, cs));
  const basculer = (c: Convocation) => {
    if (etatEnvoi(t, c) === 'OK') maj((x) => {
      const envoyees = { ...(x.convocation?.envoyees ?? {}) };
      delete envoyees[c.paireId];
      return { ...x, convocation: { avance: avanceConvocation(x), ...x.convocation, envoyees } };
    });
    else marquer([c]);
  };
  const copier = async (s: string, cle: string, cs: Convocation[]) => {
    try { await navigator.clipboard.writeText(s); setCopie(cle); setTimeout(() => setCopie(''), 1500); } catch { setOuvert(cs[0]?.paireId ?? null); return; }
    marquer(cs);
  };
  const ouvrir = async (url: string, cs: Convocation[]) => {
    try { await ouvrirLien(url); marquer(cs); } catch (e) { avertir(`Impossible d'ouvrir le lien : ${(e as Error).message ?? e}`); }
  };
  const programmees = liste.filter((c) => c.heure);
  const avecMail = programmees.filter((c) => contactsPaire(t, c.paireId).emails.length);
  const emailsGroupe = [...new Set(avecMail.flatMap((c) => contactsPaire(t, c.paireId).emails))];
  const sansContact = liste.filter((c) => { const k = contactsPaire(t, c.paireId); return !k.emails.length && !k.joueurs.some((j) => j.whatsapp); }).length;
  const transmises = liste.filter((c) => etatEnvoi(t, c) === 'OK').length;
  const aRenvoyer = liste.filter((c) => etatEnvoi(t, c) === 'MODIFIEE').length;
  const tout = liste.map(texte).join('\n\n— — —\n\n');
  const mailGroupe = () => ouvrir(lienMail([], sujet, `Bonjour à tous,\n\nVoici les convocations du tournoi. Retrouvez votre paire ci-dessous.\n\n${avecMail.map(texte).join('\n\n— — —\n\n')}`, emailsGroupe), avecMail);
  return (
    <section className="carte">
      <h2>Convocations</h2>
      <div className="barre">
        <span>Convoquer <input type="number" min={0} step={5} value={avance} onChange={(e) => setReglage({ avance: Math.max(0, +e.target.value) })} style={{ width: 70, display: 'inline-block' }} /> min avant le match</span>
        <button onClick={() => copier(tout, 'tout', liste)}>{copie === 'tout' ? '✓ Copié' : 'Tout copier'}</button>
        <button className="secondaire" disabled={!emailsGroupe.length} onClick={mailGroupe}
          title="Un seul e-mail avec toutes les convocations, destinataires en copie cachée">✉️ Mail groupé ({emailsGroupe.length} adresse{emailsGroupe.length > 1 ? 's' : ''})</button>
        <button className="secondaire" onClick={() => window.print()}>Imprimer</button>
      </div>
      <label>Texte ajouté à la fin de chaque convocation
        <textarea rows={2} style={{ width: '100%', font: 'inherit' }} value={t.convocation?.message ?? ''}
          placeholder="Ex. : Merci de confirmer en répondant à ce message. Balles fournies, prévoir 15 min d'échauffement."
          onChange={(e) => setReglage({ message: e.target.value || undefined })} />
      </label>
      <p className="aide">
        Chaque paire est convoquée à son prochain match programmé{terrainsAuFil(t) ? ' ; le terrain est attribué sur place' : ''}.
        Les boutons WhatsApp et e-mail ouvrent le message déjà rédigé, il ne reste qu'à l'envoyer.
        {' '}<b>{transmises}/{liste.length}</b> transmise{transmises > 1 ? 's' : ''}
        {aRenvoyer ? <>, <b>{aRenvoyer}</b> à renvoyer (horaire modifié)</> : null}.
        {sansContact ? <> {sansContact} paire{sansContact > 1 ? 's' : ''} sans téléphone ni e-mail : à compléter dans l'onglet Inscrits (ou bouton WhatsApp pour choisir le contact).</> : null}
      </p>
      <table className="tableau-simple convocations">
        <thead><tr><th>Paire</th><th>Convocation</th><th>Match</th><th>Terrain</th><th>Adversaire</th><th>Envoyer</th><th>Suivi</th></tr></thead>
        <tbody>
          {liste.map((c) => {
            const k = contactsPaire(t, c.paireId);
            const msg = texte(c);
            const tels = k.joueurs.filter((j) => j.whatsapp);
            const etat = etatEnvoi(t, c);
            return (
              <Fragment key={c.paireId}>
                <tr>
                  <td>{nomPaireId(t, c.paireId)}</td>
                  <td><b>{c.heure ? `${dateCourte(c.heure)} ${heure(c.heure)}` : '—'}</b></td>
                  <td>{c.match ? <>{heure(c.match.debut)} <span className="muted">· {c.match.libelle}</span></> : <span className="muted">à venir</span>}</td>
                  <td>{c.match ? terrain(c.match.terrainId) || <span className="muted">sur place</span> : ''}</td>
                  <td>{c.adversaire ? (c.adversaire === 'BYE' ? 'exempt' : nomPaireId(t, c.adversaire)) : c.match ? <span className="muted">à déterminer</span> : ''}</td>
                  <td className="actions-ligne">
                    {tels.length
                      ? tels.map((j) => <button key={j.whatsapp} className="lien" title={j.joueur.tel} onClick={() => ouvrir(lienWhatsApp(j.whatsapp, msg), [c])}>WhatsApp {j.joueur.prenom || j.joueur.nom}</button>)
                      : <button className="lien" title="Aucun numéro : WhatsApp demandera à qui l'envoyer" onClick={() => ouvrir(lienWhatsApp(null, msg), [c])}>WhatsApp</button>}
                    <button className="lien" title={k.emails.join(', ') || 'Aucune adresse : à saisir dans la messagerie'} onClick={() => ouvrir(lienMail(k.emails, sujet, msg), [c])}>E-mail</button>
                    <button className="lien" onClick={() => copier(msg, c.paireId, [c])}>{copie === c.paireId ? '✓ Copié' : 'Copier'}</button>
                    <button className="lien" onClick={() => setOuvert(ouvert === c.paireId ? null : c.paireId)}>{ouvert === c.paireId ? 'Masquer' : 'Voir'}</button>
                  </td>
                  <td style={{ whiteSpace: 'nowrap' }} title="Cochée automatiquement à l'envoi">
                    <input type="checkbox" id={`env-${c.paireId}`} checked={etat === 'OK'} onChange={() => basculer(c)} style={{ verticalAlign: 'middle' }} />
                    {' '}<span className={etat === 'MODIFIEE' ? '' : 'muted'} onClick={() => basculer(c)} style={{ cursor: 'pointer' }}>{etat === 'OK' ? 'envoyée' : etat === 'MODIFIEE' ? '⚠ horaire modifié' : 'à envoyer'}</span>
                  </td>
                </tr>
                {ouvert === c.paireId && (
                  <tr><td colSpan={7}><textarea readOnly rows={msg.split('\n').length + 1} style={{ width: '100%', font: 'inherit' }} value={msg} onFocus={(e) => e.target.select()} /></td></tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}
