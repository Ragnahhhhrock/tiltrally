# Tilt Rally

A tiny rally game with a tilt-shift miniature look. Pick a classic-style toy rally car, slide it through switchback hairpins, gravel and ice, follow the pace-note arrows, and get onto the global high score table.

**Play:** https://tiltrally.com · Part of [30 Products 30 Days](https://30products30days.com/)

![Home screen](docs/screenshots/home-and-picker.png)

## Controls

- Phone: hold ◀ ▶ to steer, both to brake, HANDBRAKE to swing the tail round hairpins. Tilt steering where the phone allows it.
- Keyboard: ← → or A / D steer, Space brakes, ↑ / W / N fires nitro, Esc or P pauses.
- Nitro: earned for a long drift, big air off a jump, a clean section between checkpoints (no wall or off-road), and every 5,000 points. At most one per stage (between checkpoints), one at a time: the button shows when it's ready and hides after you use it. Rivals follow the same once-per-stage limit.

## Project layout

| Path | What |
| --- | --- |
| `public/` | The static site Cloudflare Pages serves: `index.html`, built `game.js`, icons, manifest, OG image, sitemap, robots, 404, privacy, `_headers` |
| `src/` | Game source (three.js): `main.js` world, cars, physics, HUD; `audio.js` synthesised engine and anti-lag; `scores.js` high-score client |
| `functions/api/scores.js` | Pages Function: `GET/POST /api/scores`, stored in D1 |
| `db/schema.sql` | D1 schema (already applied to `tiltrally-scores`) |
| `wrangler.toml` | Pages config with the D1 binding |
| `design-system/` | The tilt-shift design system: tokens, brand book, component previews |

## Build and run

```sh
npm install
npm run build              # bundles src/ into public/game.js
npx wrangler pages dev public   # local site with the API and a local D1
```

## Deploy

Cloudflare Pages, connected to this repo: build command `npm run build`, output directory `public`. The D1 database `tiltrally-scores` is bound as `DB` through `wrangler.toml`. Custom domain: `tiltrally.com`.

Scores: on tiltrally.com (and `*.pages.dev` previews) the game posts to `/api/scores`. In the claude.ai preview it uses that page's own storage instead.

Testing helpers: `?lv=3` starts on the Mountain Pass, `?showroom` lines up every car.
