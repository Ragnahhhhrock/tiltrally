// Synthesised rally-car audio (Web Audio, no sound files): a per-car engine model with a 5-speed gearbox,
// up/down shifts, turbo whistle and blow-off, anti-lag pops and crackles, tyre squeal and surface noise.
// Each car family is tuned by ear against reference footage of the real thing (nothing is sampled):
//   boxer    flat-four with unequal-length headers: the off-beat "burble" comes from a half-order AM throb
//   evo/delta/cosworth/celica  inline turbo fours at 2x crank order, differing in rasp, whistle and anti-lag
//   maxi     high-revving naturally aspirated 2.0 kit car: no turbo, lots of induction rasp, 8,800 rpm
//   v6       Dino 65-degree V6: 3x crank order with a 1.5x exhaust note, smooth rising howl
const PITCH = 1.3; // overall register: sits the note a touch above true firing order (gruff, not too low, not F1)
const GEARS = [0, 9, 17, 25, 33, 41]; // speed (world units/s) where each gear starts; top is 6th band
export const ENGINES = {
  // oscs: [wave, multiple of crank Hz, detune cents, level]; lump: depth/ratio of a crank-locked throb
  boxer:    { lo: 2400, hi: 7000, idle: 950,  oscs: [['sawtooth', 1, 0, .7], ['square', 2, 6, .5], ['sawtooth', .5, -4, .45]], drive: 3.2, lp: 650,  lpRpm: .14, q: 4, lump: .55, lumpRatio: .5, lumpWave: 'square', turbo: .7, bov: .3, pops: 1, rasp: .15, vol: 1.05 },
  evo:      { lo: 2800, hi: 7400, idle: 1000, oscs: [['sawtooth', 2, 0, .8], ['sawtooth', 2, 11, .5], ['square', 1, 0, .3]], drive: 2.6, lp: 900, lpRpm: .2, q: 3, lump: .12, lumpRatio: 1, lumpWave: 'sine', turbo: 1, bov: .2, pops: 1.4, rasp: .3, vol: 1 },
  celica:   { lo: 2600, hi: 7000, idle: 900,  oscs: [['sawtooth', 2, 0, .8], ['triangle', 4, 0, .3], ['square', 1, 3, .25]], drive: 2, lp: 800,  lpRpm: .17, q: 2.5, lump: .08, lumpRatio: 1, lumpWave: 'sine', turbo: .8, bov: 1, pops: .6, rasp: .2, vol: .95 },
  cosworth: { lo: 2800, hi: 7300, idle: 1050, oscs: [['sawtooth', 2, 0, .8], ['sawtooth', 2, -14, .55], ['square', 1, 0, .35]], drive: 3.4, lp: 1000, lpRpm: .22, q: 3.5, lump: .18, lumpRatio: 1, lumpWave: 'triangle', turbo: 1.2, bov: .1, pops: 1.6, rasp: .45, vol: 1 },
  delta:    { lo: 2500, hi: 6900, idle: 950,  oscs: [['sawtooth', 2, 0, .85], ['square', 1, 4, .45], ['sawtooth', 4, 7, .2]], drive: 3, lp: 700, lpRpm: .16, q: 3.5, lump: .2, lumpRatio: 1, lumpWave: 'sine', turbo: 1.1, bov: .4, pops: 1.2, rasp: .25, vol: 1.05 },
  maxi:     { lo: 4200, hi: 8800, idle: 1300, oscs: [['sawtooth', 2, 0, .75], ['square', 4, 5, .25], ['sawtooth', 1, 0, .2]], drive: 2.8, lp: 1300, lpRpm: .3, q: 2.5, lump: .06, lumpRatio: 1, lumpWave: 'sine', turbo: 0, bov: 0, pops: .35, rasp: .8, vol: .85 },
  v6:       { lo: 3200, hi: 8200, idle: 1000, oscs: [['sawtooth', 3, 0, .75], ['sawtooth', 1.5, 0, .5], ['triangle', 6, 3, .3]], drive: 1.8, lp: 1200, lpRpm: .26, q: 2, lump: .1, lumpRatio: 1.5, lumpWave: 'sine', turbo: 0, bov: 0, pops: .3, rasp: .5, vol: .95 },
};
let ctx = null, master = null, on = true;
const SFX_VOL = 0.42; // engine and effects bus (music has its own path so the engine's compressor doesn't duck it)
let eng = null, noiseBuf = null, squeal = null, rumble = null, intake = null, whistle = null;
let prof = ENGINES.evo, profName = 'evo';
let gear = 1, rpm = 900, shiftT = 0, lastS = 0, popCooldown = 0, boost = 0;
let onPop = null; // callback so the game can show exhaust flames

try { on = localStorage.getItem('tiltrace-sound') !== 'off'; } catch {}
export const soundOn = () => on;
export function setPopListener(fn) { onPop = fn; }

function makeNoise() {
  const b = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate); const d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; return b;
}
function loopNoise(type, freq, q) {
  const src = ctx.createBufferSource(); src.buffer = noiseBuf; src.loop = true;
  const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
  const g = ctx.createGain(); g.gain.value = 0; src.connect(f).connect(g).connect(master); src.start();
  return { f, g };
}
function buildEngine() { // (re)build the oscillator bank for the current profile
  if (!ctx) return;
  if (eng) { const old = eng; old.g.gain.setTargetAtTime(0, ctx.currentTime, 0.02); setTimeout(() => { old.nodes.forEach((n) => { try { n.stop(); } catch {} }); old.g.disconnect(); }, 200); }
  const shaper = ctx.createWaveShaper(); const curve = new Float32Array(1024);
  for (let i = 0; i < 1024; i++) { const x = i / 512 - 1; curve[i] = Math.tanh(x * prof.drive); } shaper.curve = curve;
  const am = ctx.createGain(); am.gain.value = 1 - prof.lump; // crank-locked throb (boxer burble, V6 pulse)
  const lfo = ctx.createOscillator(); lfo.type = prof.lumpWave; const lfoG = ctx.createGain(); lfoG.gain.value = prof.lump;
  lfo.connect(lfoG).connect(am.gain); lfo.start();
  const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1200; lp.Q.value = prof.q;
  const g = ctx.createGain(); g.gain.value = 0;
  const oscs = prof.oscs.map(([type, ratio, det, lvl]) => {
    const o = ctx.createOscillator(); o.type = type; o.detune.value = det;
    const og = ctx.createGain(); og.gain.value = lvl; o.connect(og).connect(shaper); o.start(); return { o, ratio };
  });
  shaper.connect(am).connect(lp).connect(g).connect(master);
  eng = { oscs, lfo, lp, g, nodes: [lfo, ...oscs.map((x) => x.o)] };
}
// pick the engine for the player's car; rev=true gives a quick blip so you hear it in the car picker
export function setEngine(name, rev = false) {
  const p = ENGINES[name] || ENGINES.evo; if (p === prof && eng) { if (rev) revBlip(); return; }
  prof = p; profName = name; rpm = p.idle; buildEngine(); if (rev) revBlip();
}
let blipT = 0;
function revBlip() { if (ctx && on) blipT = 0.9; }
// iOS mutes Web Audio when the ring/silent switch is on unless the page's audio session is "playback".
// Safari 17+ lets us say so directly; older iOS needs a (silent) <audio> element playing to flip the session.
let silentEl = null;
function iosPlayback() {
  try { if (navigator.audioSession) { navigator.audioSession.type = 'playback'; return; } } catch {}
  if (!/iP(hone|ad|od)|Macintosh/.test(navigator.userAgent) || !('ontouchend' in document)) return;
  if (!silentEl) {
    silentEl = document.createElement('audio'); silentEl.src = '/silence.wav'; silentEl.loop = true;
    silentEl.setAttribute('playsinline', ''); silentEl.setAttribute('x-webkit-airplay', 'deny'); silentEl.preload = 'auto';
  }
  if (on && silentEl.paused) silentEl.play().catch(() => {});
}
export function unlock() { // must run from a tap (touchend/click/keydown)
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
    try { ctx = new AC({ latencyHint: 'interactive' }); } catch { ctx = new AC(); }
    master = ctx.createGain(); master.gain.value = on ? SFX_VOL : 0;
    const comp = ctx.createDynamicsCompressor(); master.connect(comp).connect(ctx.destination);
    noiseBuf = makeNoise();
    buildEngine();
    squeal = loopNoise('bandpass', 2600, 9);
    rumble = loopNoise('lowpass', 600, 1);
    intake = loopNoise('bandpass', 1200, 3); // induction roar / rasp
    const w = ctx.createOscillator(); w.type = 'sine'; const wg = ctx.createGain(); wg.gain.value = 0; w.connect(wg).connect(master); w.start();
    whistle = { o: w, g: wg }; // turbo spool whistle
  }
  iosPlayback();
  if (ctx.state !== 'running') {
    ctx.resume().catch(() => {});
    // old WebKit only starts output once a buffer is played inside the gesture
    const b = ctx.createBufferSource(); b.buffer = ctx.createBuffer(1, 1, 22050); b.connect(ctx.destination); b.start(0);
  }
}
export function wake() { if (ctx && ctx.state !== 'running') ctx.resume().catch(() => {}); }
// ---------- race music: a looping two-track playlist ----------
// Decoded into AudioBuffers and played through Web Audio, the same path as the engine. (An <audio> element routed
// through createMediaElementSource stayed silent on iPhone.) One track is held in memory at a time.
const TRACKS = ['/music/track-1.m4a?v=2', '/music/track-2.m4a?v=2']; // loudness-normalised to -14 LUFS
const MUSIC_VOL = 0.6;
let musicGain = null, musicIdx = 0, musicWanted = false, musicOnFlag = true;
let musicBuf = null, musicBufIdx = -1, musicLoading = null, musicSrc = null, musicAt = 0, musicOffset = 0;
try { musicOnFlag = localStorage.getItem('tiltrace-music') !== 'off'; } catch {}
export const musicOn = () => musicOnFlag;
export function setMusic(v) { musicOnFlag = v; try { localStorage.setItem('tiltrace-music', v ? 'on' : 'off'); } catch {} if (ctx) music(musicWanted); }
const musicShould = () => musicWanted && on && musicOnFlag;
function loadTrack(i) {
  if (musicBufIdx === i && musicBuf) return Promise.resolve(musicBuf);
  if (musicLoading && musicLoading.i === i) return musicLoading.p;
  const p = fetch(TRACKS[i]).then((r) => { if (!r.ok) throw new Error('music ' + r.status); return r.arrayBuffer(); })
    .then((ab) => new Promise((res, rej) => ctx.decodeAudioData(ab, res, rej))) // callback form for older Safari
    .then((buf) => { musicBuf = buf; musicBufIdx = i; musicLoading = null; return buf; })
    .catch((e) => { musicLoading = null; console.warn('music load failed', e); return null; });
  musicLoading = { i, p }; return p;
}
function musicStart() {
  if (musicSrc || !musicShould()) return;
  const i = musicIdx;
  loadTrack(i).then((buf) => {
    if (!buf || musicSrc || !musicShould() || musicIdx !== i) return;
    if (musicOffset >= buf.duration) musicOffset = 0;
    const src = ctx.createBufferSource(); src.buffer = buf; src.connect(musicGain);
    src.onended = () => {
      if (musicSrc !== src) return; // stopped on purpose
      musicSrc = null; musicOffset = 0; musicIdx = (musicIdx + 1) % TRACKS.length;
      musicBuf = null; musicBufIdx = -1; // free the finished track before decoding the next
      musicStart();
    };
    musicAt = ctx.currentTime; src.start(0, musicOffset); musicSrc = src;
  });
}
function musicStop() {
  if (!musicSrc) return;
  const src = musicSrc; musicSrc = null;
  musicOffset += ctx.currentTime - musicAt;
  try { src.stop(ctx.currentTime + 0.3); } catch {}
}
// play = true on race start / resume, false on pause / finish / home.
export function music(play) {
  musicWanted = play; if (!ctx) return;
  if (!musicGain) { musicGain = ctx.createGain(); musicGain.gain.value = 0; musicGain.connect(ctx.destination); }
  const t = ctx.currentTime; musicGain.gain.cancelScheduledValues(t);
  if (musicShould()) { musicGain.gain.setTargetAtTime(MUSIC_VOL, t, 0.3); musicStart(); }
  else { musicGain.gain.setTargetAtTime(0, t, 0.08); musicStop(); }
}
export function preloadMusic() { if (ctx && on && musicOnFlag) loadTrack(musicIdx); }
export const audioRunning = () => !!ctx && ctx.state === 'running';
// tab hidden / phone locked: suspend so iOS doesn't leave the context "interrupted"; the next tap resumes it
export function sleep() { if (ctx && ctx.state === 'running') ctx.suspend().catch(() => {}); if (silentEl) silentEl.pause(); }
export function setSound(v) {
  on = v; try { localStorage.setItem('tiltrace-sound', v ? 'on' : 'off'); } catch {}
  if (master) master.gain.setTargetAtTime(v ? SFX_VOL : 0, ctx.currentTime, 0.05);
  if (silentEl) { if (v) silentEl.play().catch(() => {}); else silentEl.pause(); }
  if (musicGain) music(musicWanted); // sound off stops the music; back on picks it up if racing
}
function burst(time, { freq = 900, q = 1.2, dur = 0.05, vol = 0.6, type = 'bandpass' } = {}) {
  const src = ctx.createBufferSource(); src.buffer = noiseBuf;
  const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
  const g = ctx.createGain(); g.gain.setValueAtTime(vol, time); g.gain.exponentialRampToValueAtTime(0.001, time + dur);
  src.connect(f).connect(g).connect(master); src.start(time, Math.random() * 1.5, dur + 0.02);
}
function antiLag(n) { // a volley of bangs and crackles from the exhaust
  if (!ctx || popCooldown > 0) return; popCooldown = 0.25;
  n = Math.round(n * prof.pops); if (n < 1) return;
  let t = ctx.currentTime;
  for (let k = 0; k < n; k++) {
    t += 0.03 + Math.random() * 0.09;
    const big = Math.random() < 0.45;
    burst(t, big ? { freq: 180 + Math.random() * 120, q: 0.8, dur: 0.09, vol: 1.1, type: 'lowpass' } : { freq: 1400 + Math.random() * 1800, q: 2, dur: 0.025, vol: 0.5 });
    if (onPop) setTimeout(onPop, (t - ctx.currentTime) * 1000, big);
  }
}
function blowOff() { if (ctx && prof.bov && boost > 0.4) burst(ctx.currentTime + 0.01, { freq: 2800, q: 1.4, dur: 0.22 * prof.bov + 0.05, vol: 0.35 * prof.bov * boost }); }
function shiftClick() { if (ctx) burst(ctx.currentTime, { freq: 3200, q: 4, dur: 0.03, vol: 0.25 }); }

// called every frame while racing; s = speed, throttle 0..1, braking bool, slip 0..1, surface name
export function update(dt, { s, throttle, braking, slip, surface, active }) {
  if (!ctx || !eng) return;
  const t = ctx.currentTime; popCooldown -= dt; shiftT -= dt;
  if (!active) {
    squeal.g.gain.setTargetAtTime(0, t, 0.05); rumble.g.gain.setTargetAtTime(0, t, 0.1);
    if (blipT > 0) { // car-picker rev: stab the throttle, let it fall back, crackle on the overrun
      blipT -= dt; const up = blipT > 0.6;
      rpm += ((up ? prof.hi * 0.85 : prof.idle) - rpm) * Math.min(1, dt * (up ? 18 : 5));
      engineVoice(t, dt, rpm, up ? 1 : 0, 0.7);
      if (!up && blipT < 0.55 && blipT + dt >= 0.55) { blowOff(); antiLag(3); }
    } else { eng.g.gain.setTargetAtTime(0, t, 0.1); intake.g.gain.setTargetAtTime(0, t, 0.1); whistle.g.gain.setTargetAtTime(0, t, 0.1); rpm = prof.idle; boost = 0; }
    return;
  }
  // gearbox
  let g = 1; while (g < GEARS.length - 1 && s >= GEARS[g]) g++;
  if (g > gear) { gear = g; shiftT = 0.12; shiftClick(); blowOff(); if (Math.random() < 0.7) antiLag(2 + (Math.random() * 3 | 0)); }
  else if (g < gear) { gear = g; shiftT = -0.1; shiftClick(); antiLag(3 + (Math.random() * 4 | 0)); } // blip and crackle on downshifts
  const lo = GEARS[gear - 1], hi = GEARS[gear] || 50;
  let target = prof.lo + clamp01((s - lo) / (hi - lo)) * (prof.hi - prof.lo); // each engine's own rev band through each gear
  if (s < 1) target = prof.idle + throttle * 500;
  if (shiftT > 0) target *= 0.72;            // revs drop as the next gear bites
  if (shiftT < 0 && shiftT > -0.1) target *= 1.18; // throttle blip on the way down
  rpm += (target - rpm) * Math.min(1, dt * 14);
  engineVoice(t, dt, rpm, shiftT > 0 ? 0.2 : throttle, 1);
  // lifting off at high revs: random crackles (anti-lag)
  const lifting = braking || s < lastS - 0.4;
  if (lifting && boost > 0.5 && Math.random() < dt * 2) blowOff();
  if (lifting && rpm > prof.lo + (prof.hi - prof.lo) * 0.35 && Math.random() < dt * 5) antiLag(2 + (Math.random() * 3 | 0));
  lastS = s;
  // tyres: squeal when braking hard or sliding on tarmac; crunch on gravel; hiss on ice
  const squealAmt = surface === 'tarmac' ? clamp01((braking ? 0.6 : 0) + slip * 2.5) * clamp01(s / 15) : 0;
  squeal.g.gain.setTargetAtTime(squealAmt * 0.22, t, 0.05);
  squeal.f.frequency.setTargetAtTime(2200 + Math.sin(t * 13) * 300, t, 0.05);
  const loose = surface === 'gravel' ? 0.35 : surface === 'ice' ? 0.18 : 0.04;
  rumble.f.frequency.setTargetAtTime(surface === 'ice' ? 3500 : surface === 'gravel' ? 900 : 300, t, 0.1);
  rumble.g.gain.setTargetAtTime(loose * clamp01(s / 30) * (1 + slip * 2), t, 0.1);
}
function engineVoice(t, dt, rpm, throttle, level) {
  const crank = rpm / 60 * PITCH;
  for (const { o, ratio } of eng.oscs) o.frequency.setTargetAtTime(crank * ratio, t, 0.02);
  eng.lfo.frequency.setTargetAtTime(crank * prof.lumpRatio, t, 0.02);
  eng.lp.frequency.setTargetAtTime(prof.lp + throttle * 1800 + rpm * prof.lpRpm, t, 0.05);
  eng.g.gain.setTargetAtTime((0.12 + throttle * 0.16) * prof.vol * level, t, 0.05);
  // induction: band of noise that tracks the firing frequency, louder on throttle
  intake.f.frequency.setTargetAtTime(Math.min(6000, crank * 8), t, 0.05);
  intake.g.gain.setTargetAtTime(prof.rasp * throttle * clamp01(rpm / prof.hi) * 0.09 * level, t, 0.05);
  // turbo: boost builds with revs and throttle (with lag), whistle rises with it
  const want = prof.turbo ? throttle * clamp01((rpm - prof.lo * 0.8) / (prof.hi - prof.lo * 0.8)) : 0;
  boost += (want - boost) * Math.min(1, dt * (want > boost ? 2.5 : 8));
  whistle.o.frequency.setTargetAtTime(1800 + boost * 4200, t, 0.05);
  whistle.g.gain.setTargetAtTime(prof.turbo * boost * boost * 0.035 * level, t, 0.05);
}
const clamp01 = (v) => Math.max(0, Math.min(1, v));

export function nitro() { // a rushing whoosh as the nitro kicks in
  if (!ctx || !on) return; const t = ctx.currentTime;
  const src = ctx.createBufferSource(); src.buffer = noiseBuf;
  const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 1.2;
  f.frequency.setValueAtTime(500, t); f.frequency.exponentialRampToValueAtTime(3200, t + 0.6); f.frequency.exponentialRampToValueAtTime(1200, t + 2.2);
  const g = ctx.createGain(); g.gain.setValueAtTime(0.001, t); g.gain.exponentialRampToValueAtTime(0.7, t + 0.08); g.gain.exponentialRampToValueAtTime(0.001, t + 2.4);
  src.loop = true; src.connect(f).connect(g).connect(master); src.start(t); src.stop(t + 2.5);
  antiLag(4);
}
export function nitroReady() { // two rising chimes
  if (!ctx || !on) return; const t = ctx.currentTime;
  for (const [k, fr] of [[0, 880], [1, 1320]]) {
    const o = ctx.createOscillator(); o.type = 'triangle'; o.frequency.value = fr;
    const g = ctx.createGain(); const s = t + k * 0.09;
    g.gain.setValueAtTime(0.001, s); g.gain.exponentialRampToValueAtTime(0.25, s + 0.02); g.gain.exponentialRampToValueAtTime(0.001, s + 0.25);
    o.connect(g).connect(master); o.start(s); o.stop(s + 0.3);
  }
}
export function thump(v = 1) { // landing after a jump
  if (!ctx) return; const t = ctx.currentTime;
  burst(t, { freq: 140, q: 0.7, dur: 0.18, vol: 0.9 * v + 0.3, type: 'lowpass' });
  burst(t + 0.02, { freq: 2400, q: 1.5, dur: 0.06, vol: 0.25 * v });
}
