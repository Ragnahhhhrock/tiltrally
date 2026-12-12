// Synthesised rally-car audio (Web Audio, no sound files): engine with a 5-speed gearbox, up/down shifts,
// anti-lag pops and crackles, brake/tyre squeal and gravel/ice surface noise.
const GEARS = [0, 9, 17, 25, 33, 41]; // speed (world units/s) where each gear starts; top is 6th band
let ctx = null, master = null, on = true;
let eng = null, noiseBuf = null, squeal = null, rumble = null;
let gear = 1, rpm = 900, shiftT = 0, lastS = 0, popCooldown = 0;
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
export function unlock() { // must run from a tap
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
    ctx = new AC(); master = ctx.createGain(); master.gain.value = on ? 0.55 : 0;
    const comp = ctx.createDynamicsCompressor(); master.connect(comp).connect(ctx.destination);
    noiseBuf = makeNoise();
    // engine: two detuned saws and a square sub, a growly waveshaper, then a low-pass that opens with throttle
    const shaper = ctx.createWaveShaper(); const curve = new Float32Array(1024);
    for (let i = 0; i < 1024; i++) { const x = i / 512 - 1; curve[i] = Math.tanh(x * 2.4); } shaper.curve = curve;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1200; lp.Q.value = 3;
    const g = ctx.createGain(); g.gain.value = 0;
    const oscs = [['sawtooth', 0], ['sawtooth', 9], ['square', 702]].map(([t, det]) => { const o = ctx.createOscillator(); o.type = t; o.detune.value = det; o.connect(shaper); o.start(); return o; });
    shaper.connect(lp).connect(g).connect(master);
    eng = { oscs, lp, g };
    squeal = loopNoise('bandpass', 2600, 9);
    rumble = loopNoise('lowpass', 600, 1);
  }
  if (ctx.state === 'suspended') ctx.resume();
}
export function setSound(v) {
  on = v; try { localStorage.setItem('tiltrace-sound', v ? 'on' : 'off'); } catch {}
  if (master) master.gain.setTargetAtTime(v ? 0.55 : 0, ctx.currentTime, 0.05);
}
function burst(time, { freq = 900, q = 1.2, dur = 0.05, vol = 0.6, type = 'bandpass' } = {}) {
  const src = ctx.createBufferSource(); src.buffer = noiseBuf;
  const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
  const g = ctx.createGain(); g.gain.setValueAtTime(vol, time); g.gain.exponentialRampToValueAtTime(0.001, time + dur);
  src.connect(f).connect(g).connect(master); src.start(time, Math.random() * 1.5, dur + 0.02);
}
function antiLag(n) { // a volley of bangs and crackles from the exhaust
  if (!ctx || popCooldown > 0) return; popCooldown = 0.25;
  let t = ctx.currentTime;
  for (let k = 0; k < n; k++) {
    t += 0.03 + Math.random() * 0.09;
    const big = Math.random() < 0.45;
    burst(t, big ? { freq: 180 + Math.random() * 120, q: 0.8, dur: 0.09, vol: 1.1, type: 'lowpass' } : { freq: 1400 + Math.random() * 1800, q: 2, dur: 0.025, vol: 0.5 });
    if (onPop) setTimeout(onPop, (t - ctx.currentTime) * 1000, big);
  }
}
function shiftClick() { if (ctx) burst(ctx.currentTime, { freq: 3200, q: 4, dur: 0.03, vol: 0.25 }); }

// called every frame while racing; s = speed, throttle 0..1, braking bool, slip 0..1, surface name
export function update(dt, { s, throttle, braking, slip, surface, active }) {
  if (!ctx || !eng) return;
  const t = ctx.currentTime; popCooldown -= dt; shiftT -= dt;
  if (!active) { eng.g.gain.setTargetAtTime(0, t, 0.1); squeal.g.gain.setTargetAtTime(0, t, 0.05); rumble.g.gain.setTargetAtTime(0, t, 0.1); return; }
  // gearbox
  let g = 1; while (g < GEARS.length - 1 && s >= GEARS[g]) g++;
  if (g > gear) { gear = g; shiftT = 0.12; shiftClick(); if (Math.random() < 0.7) antiLag(2 + (Math.random() * 3 | 0)); }
  else if (g < gear) { gear = g; shiftT = -0.1; shiftClick(); antiLag(3 + (Math.random() * 4 | 0)); } // blip and crackle on downshifts
  const lo = GEARS[gear - 1], hi = GEARS[gear] || 50;
  let target = 2600 + clamp01((s - lo) / (hi - lo)) * 4600; // turbo four: 2,600 to 7,200 rpm through each gear
  if (s < 1) target = 1100 + throttle * 400;
  if (shiftT > 0) target *= 0.72;            // revs drop as the next gear bites
  if (shiftT < 0 && shiftT > -0.1) target *= 1.18; // throttle blip on the way down
  rpm += (target - rpm) * Math.min(1, dt * 14);
  const f = rpm / 60 * 2.6; // a little above the 4-cylinder firing rate: gruff rally car, not a screaming F1 V10
  for (const o of eng.oscs) o.frequency.setTargetAtTime(f, t, 0.02);
  eng.lp.frequency.setTargetAtTime(800 + throttle * 2000 + rpm * 0.18, t, 0.05);
  eng.g.gain.setTargetAtTime(0.12 + throttle * 0.16, t, 0.05);
  // lifting off at high revs: random crackles (anti-lag)
  if ((braking || s < lastS - 0.4) && rpm > 4200 && Math.random() < dt * 5) antiLag(2 + (Math.random() * 3 | 0));
  lastS = s;
  // tyres: squeal when braking hard or sliding on tarmac; crunch on gravel; hiss on ice
  const squealAmt = surface === 'tarmac' ? clamp01((braking ? 0.6 : 0) + slip * 2.5) * clamp01(s / 15) : 0;
  squeal.g.gain.setTargetAtTime(squealAmt * 0.22, t, 0.05);
  squeal.f.frequency.setTargetAtTime(2200 + Math.sin(t * 13) * 300, t, 0.05);
  const loose = surface === 'gravel' ? 0.35 : surface === 'ice' ? 0.18 : 0.04;
  rumble.f.frequency.setTargetAtTime(surface === 'ice' ? 3500 : surface === 'gravel' ? 900 : 300, t, 0.1);
  rumble.g.gain.setTargetAtTime(loose * clamp01(s / 30) * (1 + slip * 2), t, 0.1);
}
const clamp01 = (v) => Math.max(0, Math.min(1, v));

export function thump(v = 1) { // landing after a jump
  if (!ctx) return; const t = ctx.currentTime;
  burst(t, { freq: 140, q: 0.7, dur: 0.18, vol: 0.9 * v + 0.3, type: 'lowpass' });
  burst(t + 0.02, { freq: 2400, q: 1.5, dur: 0.06, vol: 0.25 * v });
}
