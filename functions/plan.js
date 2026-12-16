'use strict';
/* Logique pure des rappels (testable sans Firebase). Reproduit vacWho() de l'appli. */
const PARTS = ['M', 'AM'];
const pad = n => String(n).padStart(2, '0');
const toKey = d => d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate());
const fromKey = k => { const [y, m, d] = k.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
const addDays = (k, n) => { const d = fromKey(k); d.setUTCDate(d.getUTCDate() + n); return toKey(d); };
const dowOf = k => (fromKey(k).getUTCDay() + 6) % 7; /* 0 = lundi … 5 = samedi */
const minutes = hm => { const m = /^(\d{1,2}):(\d{2})$/.exec(hm || ''); return m ? Number(m[1]) * 60 + Number(m[2]) : 20 * 60; };

/* data = {trame, overrides:{date:{poste_part:{w,t,x}}}, swaps:[...]} */
function whoAt(data, postId, k, part) {
  const dow = dowOf(k); if (dow > 5) return [];
  const c = data.trame && data.trame.cases && data.trame.cases[postId + '_' + dow + '_' + part] || null;
  const ov = data.overrides && data.overrides[k] && data.overrides[k][postId + '_' + part] || null;
  if (!c && !(ov && ((ov.w && ov.w.length) || ov.x))) return [];
  const who = ov ? (ov.w || []).slice() : (Array.isArray(c.who) ? c.who.slice() : []);
  (data.swaps || []).filter(x => x.status === 'conclu' && (!ov || (x.updatedAt || 0) > (ov.t || 0)))
    .sort((a, b) => (a.updatedAt || 0) - (b.updatedAt || 0)).forEach(x => {
      if (x.poste === postId && x.date === k && x.part === part) { const i = who.indexOf(x.from); if (i >= 0) who.splice(i, 1); if (!who.includes(x.to)) who.push(x.to); }
      if (x.poste2 === postId && x.date2 === k && x.part2 === part) { const i = who.indexOf(x.to); if (i >= 0) who.splice(i, 1); if (!who.includes(x.from)) who.push(x.from); }
    });
  return who;
}
/* postes de la journée pour id (hors astreinte du samedi) */
function postsOf(data, id, k) {
  const out = [];
  ((data.trame && data.trame.postes) || []).forEach(p => {
    if (p.samedi) return;
    PARTS.forEach(part => { if (whoAt(data, p.id, k, part).includes(id)) out.push({label: p.label, part}); });
  });
  return out;
}
function onAstreinte(data, id, k) {
  if (dowOf(k) !== 5) return false;
  return ((data.trame && data.trame.postes) || []).some(p => p.samedi && whoAt(data, p.id, k, 'M').includes(id));
}
const DAYS = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const frDate = k => { const d = fromKey(k); return DAYS[dowOf(k)] + ' ' + d.getUTCDate() + ' ' + MONTHS[d.getUTCMonth()]; };

/* rappels à envoyer maintenant à un utilisateur ; now = {date:'YYYY-MM-DD', hm:'HH:MM'} (heure de Paris) */
function dueFor(data, id, user, now) {
  const out = [], sent = user.sent || {};
  const nm = minutes(now.hm), um = minutes(user.hour);
  if (!(nm >= um && nm < um + 120)) return out;
  const add = (key, title, body) => { if (!sent[key]) out.push({key, title, body}); };
  if (user.veille !== false) {
    const t = addDays(now.date, 1);
    if (dowOf(t) <= 4) {
      const ps = postsOf(data, id, t);
      if (ps.length) {
        const txt = ps.map(p => p.label + (p.part === 'M' ? ' (matin)' : ' (après-midi)')).join(', ');
        add('veille:' + t, 'Demain : vous êtes posté(e)', frDate(t) + ' : ' + txt);
      }
    }
  }
  const sat7 = addDays(now.date, 7), sat1 = addDays(now.date, 1);
  if (user.ast7 !== false && onAstreinte(data, id, sat7)) add('ast7:' + sat7, 'Astreinte dans 1 semaine', 'Vous êtes d’astreinte ' + frDate(sat7) + '.');
  if (user.ast1 !== false && onAstreinte(data, id, sat1)) add('ast1:' + sat1, 'Astreinte demain', 'Vous êtes d’astreinte ' + frDate(sat1) + '.');
  return out;
}
/* ---- cours / annonces et présentations (meta/annonces.items ; présentateur = medecins/<id>.pres['<idAnnonce>_<AAAAMMJJ>']) ---- */
const annOnDay = (x, k) => { if (!x || !x.d) return false; if (x.d === k) return true; const n = Number(x.r) || 0; if (!n || k < x.d || (x.e && k > x.e)) return false; const df = Math.round((fromKey(k) - fromKey(x.d)) / 86400000); return df % (7 * n) === 0; };
const annTime = x => x.a ? (x.b ? x.a.replace(':', 'h') + ' – ' + x.b.replace(':', 'h') : 'dès ' + x.a.replace(':', 'h')) : 'toute la journée';
/* la veille, à l'heure de rappel de la personne : cours/réunions du lendemain (pour son groupe) et présentations dont elle est présentatrice */
function annDue(items, doc, id, user, now) {
  const out = [], sent = user.sent || {};
  const nm = minutes(now.hm), um = minutes(user.hour);
  if (user.cours === false || !(nm >= um && nm < um + 120)) return out;
  const t = addDays(now.date, 1), isInt = !!(doc && doc.role === 'Interne');
  Object.keys(items || {}).forEach(aid => {
    const x = items[aid]; if (!x || !x.t || !annOnDay(x, t)) return;
    if (x.g && (x.g === 'int') !== isInt) return;
    const mine = !!(doc && doc.pres && doc.pres[aid + '_' + t.replace(/-/g, '')]);
    const key = (mine ? 'pres:' : 'ann:') + aid + ':' + t;
    if (sent[key]) return;
    out.push({key, title: mine ? 'Demain : vous présentez' : 'Demain : ' + x.t, body: (mine ? x.t + '\n' : '') + frDate(t) + ' · ' + annTime(x)});
  });
  return out;
}
/* rappels personnels (medecins/<id>.rap) : le jour J, à l'heure choisie (7h30 sans heure) */
function rapDue(doc, user, now) {
  const out = [], sent = user.sent || {}, nm = minutes(now.hm), rap = (doc && doc.rap) || {};
  Object.keys(rap).forEach(rid => {
    const x = rap[rid]; if (!x || !x.t || !annOnDay(x, now.date)) return;
    const at = minutes(x.a || '07:30'); if (!(nm >= at && nm < at + 120)) return;
    const key = 'rap:' + rid + ':' + now.date; if (sent[key]) return;
    out.push({key, title: '🔔 Rappel', body: x.t + (x.a ? ' · ' + x.a.replace(':', 'h') : '')});
  });
  return out;
}
/* back-up (meta/backups) : le jour J vers 7h30 */
function bkDue(items, data, id, user, now) {
  const out = [], sent = user.sent || {}, nm = minutes(now.hm), at = minutes('07:30');
  if (!(nm >= at && nm < at + 120)) return out;
  Object.keys(items || {}).forEach(bid => {
    const x = items[bid]; if (!x || x.w !== id || x.d !== now.date) return;
    const key = 'bk:' + bid; if (sent[key]) return;
    const p = ((data.trame && data.trame.postes) || []).find(q => q.id === x.p);
    out.push({key, title: '🛟 Vous êtes en back-up aujourd’hui', body: (p ? p.label : x.p) + (x.pt === 'AM' ? ' (après-midi)' : ' (matin)') + (x.by ? ' · demandé par ' + x.by : '')});
  });
  return out;
}
/* dates dont les ajustements sont nécessaires pour un jour donné */
const neededDates = today => [addDays(today, 1), addDays(today, 7)];
/* ---- changements de planning : photographie des 14 prochains jours, comparée à la précédente ---- */
const CHG_DAYS = 14;
const chgDates = today => Array.from({length: CHG_DAYS}, (_, i) => addDays(today, i));
function slotKeys(data, id, k) {
  if (dowOf(k) > 5) return [];
  const out = postsOf(data, id, k).map(p => k + '|' + p.label + '|' + p.part);
  if (onAstreinte(data, id, k)) out.push(k + '|Astreinte|M');
  return out.sort();
}
function snapshotFor(data, id, today) { return [].concat(...chgDates(today).map(k => slotKeys(data, id, k))); }
const fmtSlot = key => { const [k, label, part] = key.split('|'); return frDate(k) + ' : ' + label + (label === 'Astreinte' ? '' : part === 'M' ? ' (matin)' : ' (après-midi)'); };
/* prev = photographie précédente (tableau) ou undefined ; cur = photographie actuelle. Seuls les jours encore à venir comptent. */
function changeMessage(prev, cur, today) {
  if (!Array.isArray(prev)) return null;
  const keep = x => x.split('|')[0] >= today;
  const P = new Set(prev.filter(keep)), C = new Set(cur.filter(keep));
  const added = [...C].filter(x => !P.has(x)), removed = [...P].filter(x => !C.has(x));
  if (!added.length && !removed.length) return null;
  const lines = added.slice(0, 3).map(x => '+ ' + fmtSlot(x)).concat(removed.slice(0, 3).map(x => '− ' + fmtSlot(x)));
  const more = added.length + removed.length - lines.length;
  return {title: '⚠️ Modification de votre planning', body: lines.join('\n') + (more > 0 ? '\n… et ' + more + ' autre' + (more > 1 ? 's' : '') : '')};
}
module.exports = {rapDue, bkDue, annDue, annOnDay, whoAt, postsOf, onAstreinte, dueFor, neededDates, addDays, dowOf, frDate, chgDates, slotKeys, snapshotFor, changeMessage};
