// High scores. Three back ends, tried in this order:
//  1. A Cloudflare Worker (see worker/), when index.html sets window.TILT_SCORES_URL. Stores every run.
//  2. The claude.ai artifact database, when the game runs as a published artifact
//     (artifact pages can't call other hosts, so the Worker can't be reached from there).
//     One document per player: their best score plus their recent runs.
//  3. This browser only (localStorage), so the table still works offline.
const LOCAL_KEY = 'tiltrace-scores';
const clean = (s) => String(s || '').replace(/[^\p{L}\p{N} ._\-!']/gu, '').trim().slice(0, 14) || 'Driver';

function localAll() { try { return JSON.parse(localStorage.getItem(LOCAL_KEY)) || []; } catch { return []; } }
function localSave(list) { try { localStorage.setItem(LOCAL_KEY, JSON.stringify(list.slice(0, 50))); } catch {} }

let backend = null; // resolved once
async function getBackend() {
  if (backend) return backend;
  const url = typeof window !== 'undefined' && window.TILT_SCORES_URL;
  if (url) return (backend = { kind: 'worker', url: url.replace(/\/$/, '') });
  const c = typeof window !== 'undefined' && window.claude;
  if (c && c.use) {
    try {
      const timeout = new Promise((r) => setTimeout(() => r(null), 8000));
      const [db, user] = await Promise.race([Promise.all([c.use('db'), c.use('user')]), timeout.then(() => [null, null])]);
      if (db && user) return (backend = { kind: 'db', db, user });
    } catch {}
  }
  return (backend = { kind: 'local' });
}

export async function topScores(n = 10) {
  const b = await getBackend();
  try {
    if (b.kind === 'worker') {
      const r = await fetch(`${b.url}/scores?limit=${n}`); if (!r.ok) throw new Error(r.status);
      return (await r.json()).map((s) => ({ name: clean(s.name), score: +s.score || 0, car: String(s.car || '').slice(0, 40) }));
    }
    if (b.kind === 'db') {
      const snap = await b.db.collection('scores').orderBy('best', 'desc').limit(n).get();
      return snap.docs.map((d) => { const v = d.data(); return { name: clean(v.name), score: +v.best || 0, car: String(v.car || '').slice(0, 40) }; });
    }
  } catch (e) { console.warn('scores: falling back to this device', e); }
  return localAll().sort((a, b2) => b2.score - a.score).slice(0, n);
}

export async function submitScore(entry) {
  const e = { name: clean(entry.name), score: Math.round(entry.score) || 0, cp: entry.cp | 0, dist: entry.dist | 0, car: String(entry.car || '').slice(0, 40), t: Date.now() };
  const list = localAll(); list.push(e); list.sort((a, b2) => b2.score - a.score); localSave(list); // always keep a copy here too
  const b = await getBackend();
  try {
    if (b.kind === 'worker') {
      const r = await fetch(`${b.url}/scores`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(e) });
      if (!r.ok) throw new Error(r.status); return 'online';
    }
    if (b.kind === 'db') {
      const id = await b.user.id(); if (!id) throw new Error('no user id');
      const ref = b.db.doc(`scores/${id}`); const snap = await ref.get();
      const old = snap.exists ? snap.data() : null;
      const runs = [...((old && old.runs) || []), { score: e.score, cp: e.cp, dist: e.dist, car: e.car, t: e.t }].slice(-50);
      const better = !old || e.score > (old.best || 0);
      await ref.set({ name: e.name, best: better ? e.score : old.best, car: better ? e.car : old.car || e.car, runs, updated: e.t });
      return 'online';
    }
  } catch (err) { console.warn('scores: saved on this device only', err); return 'local'; }
  return 'local';
}

export async function backendKind() { return (await getBackend()).kind; }
