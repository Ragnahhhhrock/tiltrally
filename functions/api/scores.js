// Tilt Rally high scores: Cloudflare Pages Function backed by D1 (binding DB).
// GET  /api/scores?limit=10  -> best scores first
// POST /api/scores {name, score, cp, dist, car} -> stores every run
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const clean = (s) => String(s || '').replace(/[^\p{L}\p{N} ._\-!']/gu, '').trim().slice(0, 14) || 'Driver';

export async function onRequestGet({ request, env }) {
  const url = new URL(request.url);
  const limit = Math.min(Math.max(parseInt(url.searchParams.get('limit'), 10) || 10, 1), 100);
  const { results } = await env.DB.prepare('SELECT name, score, car, cp, dist, created FROM scores ORDER BY score DESC, created ASC LIMIT ?').bind(limit).all();
  return json(results);
}

export async function onRequestPost({ request, env }) {
  let b; try { b = await request.json(); } catch { return json({ error: 'bad json' }, 400); }
  const score = Math.round(+b.score), cp = Math.max(0, b.cp | 0), dist = Math.max(0, b.dist | 0);
  // score is checkpoints * 1000 + metres driven, so it has to add up
  if (!Number.isFinite(score) || score <= 0 || score > 2_000_000 || score !== cp * 1000 + dist) return json({ error: 'invalid score' }, 400);
  const ip = request.headers.get('cf-connecting-ip') || '';
  const recent = await env.DB.prepare("SELECT COUNT(*) AS n FROM scores WHERE ip = ? AND created > datetime('now', '-1 minute')").bind(ip).first();
  if (recent && recent.n >= 6) return json({ error: 'slow down' }, 429);
  await env.DB.prepare('INSERT INTO scores (name, score, cp, dist, car, ip) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(clean(b.name), score, cp, dist, String(b.car || '').slice(0, 40), ip).run();
  const rank = await env.DB.prepare('SELECT COUNT(*) + 1 AS r FROM scores WHERE score > ?').bind(score).first();
  return json({ ok: true, rank: rank ? rank.r : null }, 201);
}
