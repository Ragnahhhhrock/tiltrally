import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { topScores, submitScore } from './scores.js';
import * as sfx from './audio.js';

// ---------- analytics (GA4 via gtag in index.html; a no-op where gtag isn't loaded, e.g. the artifact) ----------
function track(name, params = {}) { try { if (typeof window.gtag === 'function') window.gtag('event', name, params); } catch {} }

// ---------- constants ----------
const SEG = 2;                 // world units between path points
const CP_SPACING = 280;        // path points between checkpoints
const CHUNK = 40;              // path points per mesh chunk
const BASE_H = -3 * Math.PI / 4; // general direction of travel (screen "up")
const MAX_DEV = 0.9;           // how far the road may wander from BASE_H
const RIVALS = 5;
const LV0 = Math.max(0, parseInt(new URLSearchParams(location.search).get('lv'), 10) || 0); // ?lv=N starts further into the rotation (testing)
const BRIDGE_TEST = new URLSearchParams(location.search).get('bridge'); // ?bridge=arch|suspension|gorge|canyon puts that bridge early and often (testing)
const BIOMES = [
  { name: 'Meadow', features: ['jump', 'bridge'], surfaces: ['gravel'], bridges: ['gorge', 'suspension'], ground: 0x8cc84b, verge: 0x6fae3a, props: ['tree', 'tree', 'bush', 'house', 'flower'] },
  { name: 'Beach', features: ['jump'], surfaces: ['gravel'], ground: 0xf0dca0, verge: 0xe2c987, sea: true, props: ['palm', 'palm', 'umbrella', 'beachhut', 'bush'] },
  { name: 'Town', features: ['bridge'], bridges: ['arch', 'gorge', 'arch'], ground: 0x9aa58f, verge: 0x8a8f86, dense: 0.75, near: 4, props: ['house', 'shop', 'lamp', 'tree', 'house', 'shop', 'tower'] },
  { name: 'Mountain Pass', features: ['bridge', 'jump'], bridges: ['gorge'], surfaces: ['gravel', 'ice'], ground: 0x6f8f52, verge: 0x9b8f7a, mountain: true, props: ['pine', 'pine', 'rock', 'peak', 'pine', 'cabin', 'rock'] },
  { name: 'Autumn', features: ['jump', 'bridge'], bridges: ['gorge', 'suspension'], surfaces: ['gravel'], ground: 0xc9a14a, verge: 0xa8823a, props: ['autumn', 'autumn', 'pine', 'house', 'rock'] },
  { name: 'Desert', features: ['jump', 'bridge'], bridges: ['canyon'], surfaces: ['gravel', 'gravel'], ground: 0xe8c27a, verge: 0xd2a660, props: ['cactus', 'rock', 'rock', 'cactus', 'mesa'] },
  { name: 'City', features: ['bridge'], bridges: ['suspension', 'arch'], ground: 0x6d7480, verge: 0x9aa0a8, dense: 0.9, near: 3, props: ['skyscraper', 'skyscraper', 'tower', 'shop', 'lamp', 'skyscraper', 'tower'] },
  { name: 'Alpine', features: ['jump', 'bridge'], bridges: ['gorge'], surfaces: ['ice', 'ice', 'gravel'], ground: 0xe9f0f4, verge: 0xc9d6de, props: ['snowpine', 'snowpine', 'rock', 'cabin', 'snowpine'] },
];
// road surfaces: grip multiplies how quickly the car's motion follows where it points; low grip = slides
const SURF = {
  tarmac: { grip: 1, top: 1, name: 'Tarmac' },
  gravel: { grip: 0.5, top: 0.92, name: 'Gravel', icon: '🪨', tip: 'slippery, brake early!' },
  ice: { grip: 0.26, top: 1, name: 'Ice', icon: '🧊', tip: 'very slippery, steer gently!' },
  bridge: { grip: 0.9, top: 1, name: 'Bridge' },
  deck: { grip: 1, top: 1, name: 'Bridge' },
};
const WEATHERS = ['clear', 'cloudy', 'rain', 'snow'];
const WEATHER_ICON = { clear: '☀️', cloudy: '☁️', rain: '🌧️', snow: '❄️' };
const DAY_LENGTH = 150;        // seconds for a full day/night cycle
const WEATHER_LENGTH = 32;     // seconds per weather phase

const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const angDiff = (a, b) => { let d = a - b; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return d; };
let seed = 1;
const rand = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };

// ---------- renderer / scene ----------
const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
const DPR = Math.min(window.devicePixelRatio || 1, 2);
renderer.setPixelRatio(DPR);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
document.body.prepend(renderer.domElement);

const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0xbfd8ef, 100, 300);
const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 600);
// isometric-ish: ~35° elevation, yawed a little off the road direction so it reads diagonally
const CAM_OFF = new THREE.Vector3(Math.cos(0.5) * 100, 72, Math.sin(0.5) * 100);

const hemi = new THREE.HemisphereLight(0xdff1ff, 0x5a6b3a, 1.1);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xffffff, 2.2);
sun.castShadow = true;
sun.shadow.mapSize.set(1024, 1024);
const sc = sun.shadow.camera; sc.left = -60; sc.right = 60; sc.top = 60; sc.bottom = -60; sc.near = 1; sc.far = 250;
sun.shadow.bias = -0.0008;
scene.add(sun, sun.target);

const ground = new THREE.Mesh(new THREE.PlaneGeometry(900, 900), new THREE.MeshLambertMaterial({ color: BIOMES[0].ground }));
ground.rotation.x = -Math.PI / 2; ground.position.y = -0.05; ground.receiveShadow = true;
// chasms under bridges punch a hole in the ground: their mouths mark the stencil first and the ground skips those pixels
Object.assign(ground.material, { stencilWrite: true, stencilRef: 1, stencilFunc: THREE.NotEqualStencilFunc });
ground.renderOrder = -1;
const holeMat = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, stencilWrite: true, stencilRef: 1, stencilFunc: THREE.AlwaysStencilFunc, stencilZPass: THREE.ReplaceStencilOp, side: THREE.DoubleSide });
scene.add(ground);

// ---------- tilt-shift post processing ----------
const rtOpts = { type: THREE.HalfFloatType, samples: renderer.capabilities.isWebGL2 ? 4 : 0, stencilBuffer: true };
let rtA = new THREE.WebGLRenderTarget(1, 1, rtOpts);
let rtB = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType });
const blurMat = new THREE.ShaderMaterial({
  uniforms: { tDiffuse: { value: null }, dir: { value: new THREE.Vector2() }, focus: { value: 0.4 }, band: { value: 0.12 }, amount: { value: 3.0 }, final: { value: 0 }, sat: { value: 1.25 }, tint: { value: new THREE.Vector3(1, 1, 1) } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform vec2 dir; uniform float focus, band, amount, final, sat; uniform vec3 tint; varying vec2 vUv;
    void main(){
      float d = abs(vUv.y - focus);
      float r = smoothstep(band, band + 0.32, d) * amount;
      vec4 c = vec4(0.0); float w = 0.0;
      for (int i = -4; i <= 4; i++) { float fi = float(i); float k = exp(-fi*fi/8.0); c += texture2D(tDiffuse, vUv + dir * fi * r) * k; w += k; }
      c /= w;
      if (final > 0.5) {
        vec3 col = c.rgb;
        float l = dot(col, vec3(0.299, 0.587, 0.114));
        col = mix(vec3(l), col, sat) * tint;
        col = (col - 0.5) * 1.08 + 0.5;               // a little extra contrast for the toy look
        vec2 q = vUv - 0.5; col *= 1.0 - dot(q, q) * 0.55; // vignette
        c.rgb = pow(max(col, 0.0), vec3(1.0/2.2));     // linear -> sRGB
      }
      gl_FragColor = vec4(c.rgb, 1.0);
    }`,
  depthTest: false, depthWrite: false,
});
const postScene = new THREE.Scene();
const postCam = new THREE.Camera();
postScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), blurMat));

// ---------- materials & prop geometry ----------
const M = (c, extra = {}) => new THREE.MeshLambertMaterial({ color: c, ...extra });
const mats = {
  road: M(0x55595f), line: M(0xf4f1e4), curbR: M(0xe0463a), curbW: M(0xf4f1e4), verge: M(0x6fae3a),
  trunk: M(0x7a5232), leaf: M(0x3f9b3c), leaf2: M(0x58b84a), autumn: M(0xe27a2b), autumn2: M(0xc9482c), pine: M(0x2f6e45),
  snow: M(0xf6fbff), cactus: M(0x4f9a4c), rock: M(0x9a9184), mesa: M(0xc7764a),
  wall: M(0xf3e6cf), wall2: M(0xb7d3e8), roof: M(0xd2553f), roof2: M(0x4f6fa8), window: M(0x2b3646, { emissive: 0x000000 }),
  flowerA: M(0xff7aa8), flowerB: M(0xffe066), lampPole: M(0x3b3f47), lampHead: M(0xfff4c2, { emissive: 0x000000 }),
  sea: M(0x2fa8d8), foam: M(0xf4fbff), sand2: M(0xd9bd78), palm: M(0x3aa84a), towel1: M(0xff5a5a), towel2: M(0x4aa3ff), glass: M(0x7fb4d8), concrete: M(0xb8bcc4), dark: M(0x4a5260),
  rail: M(0xe8e8e2), railSide: M(0xdfe2e4, { side: THREE.DoubleSide }), cliff: M(0x8c8273), cliffGrass: M(0x5e7f45), chevR: M(0xe0463a), chevW: M(0xf7f7f2),
  bridgeRail: M(0xd94a2c), bridgeBeam: M(0x7b8088), river: M(0x2f8fd0), ravine: M(0xb98d5a), stream: M(0x4fb3c8), jumpSign: M(0xffc72c),
  gate: M(0xffffff), gateTop: M(0xff8a5b, { emissive: 0x000000 }),
};
function surfTex(base, dots, streaks) {
  const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d');
  x.fillStyle = base; x.fillRect(0, 0, 128, 128);
  for (let k = 0; k < 900 * dots.length; k++) { x.fillStyle = dots[k % dots.length]; const r = 1 + Math.random() * 2.2; x.fillRect(Math.random() * 128, Math.random() * 128, r, r); }
  if (streaks) { x.strokeStyle = streaks; x.lineWidth = 1.5; for (let k = 0; k < 18; k++) { const y = Math.random() * 128, X = Math.random() * 128; x.beginPath(); x.moveTo(X, y); x.lineTo(X + 10 + Math.random() * 30, y + (Math.random() - .5) * 8); x.stroke(); } }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; return t;
}
function plankTex() {
  const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d');
  for (let k = 0; k < 8; k++) { x.fillStyle = ['#9b6b3f', '#a87645', '#8d5f37', '#b07d4b'][k % 4]; x.fillRect(0, k * 16, 128, 15); x.fillStyle = '#5c3d22'; x.fillRect(0, k * 16 + 15, 128, 1); }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; return t;
}
const surfMats = {
  bridge: new THREE.MeshLambertMaterial({ map: plankTex() }),
  gravel: new THREE.MeshLambertMaterial({ map: surfTex('#b59a72', ['#8f7652', '#d4bf98', '#74624a', '#c9ad84']) }),
  ice: new THREE.MeshLambertMaterial({ map: surfTex('#cfe8f4', ['#e9f6fc', '#b5d6e8'], 'rgba(255,255,255,.9)'), emissive: 0x1a2a33 }),
};
const G = {
  box: new THREE.BoxGeometry(1, 1, 1), cone: new THREE.ConeGeometry(1, 1, 7), cyl: new THREE.CylinderGeometry(1, 1, 1, 8),
  ico: new THREE.IcosahedronGeometry(1, 0), sph: new THREE.SphereGeometry(1, 8, 6),
};
function part(geo, mat, sx, sy, sz, x, y, z, ry = 0) {
  const m = new THREE.Mesh(geo, mat); m.scale.set(sx, sy, sz); m.position.set(x, y, z); m.rotation.y = ry;
  m.castShadow = true; m.receiveShadow = true; return m;
}
function makeProp(kind) {
  const g = new THREE.Group(); const s = 0.8 + rand() * 0.6;
  switch (kind) {
    case 'tree': g.add(part(G.cyl, mats.trunk, .35, 2, .35, 0, 1, 0), part(G.ico, rand() < .5 ? mats.leaf : mats.leaf2, 1.8, 1.8, 1.8, 0, 3, 0)); break;
    case 'autumn': g.add(part(G.cyl, mats.trunk, .35, 2, .35, 0, 1, 0), part(G.ico, rand() < .5 ? mats.autumn : mats.autumn2, 1.8, 1.9, 1.8, 0, 3, 0)); break;
    case 'bush': g.add(part(G.ico, mats.leaf2, 1.1, .8, 1.1, 0, .6, 0)); break;
    case 'flower': for (let i = 0; i < 5; i++) g.add(part(G.sph, rand() < .5 ? mats.flowerA : mats.flowerB, .3, .3, .3, rand() * 3 - 1.5, .3, rand() * 3 - 1.5)); break;
    case 'pine': g.add(part(G.cyl, mats.trunk, .3, 1.2, .3, 0, .6, 0), part(G.cone, mats.pine, 1.6, 2.4, 1.6, 0, 2.2, 0), part(G.cone, mats.pine, 1.2, 2, 1.2, 0, 3.6, 0)); break;
    case 'snowpine': g.add(part(G.cyl, mats.trunk, .3, 1.2, .3, 0, .6, 0), part(G.cone, mats.pine, 1.6, 2.4, 1.6, 0, 2.2, 0), part(G.cone, mats.snow, 1.15, 1.6, 1.15, 0, 3.7, 0)); break;
    case 'cactus': g.add(part(G.cyl, mats.cactus, .45, 3, .45, 0, 1.5, 0), part(G.cyl, mats.cactus, .3, 1.2, .3, .8, 2, 0), part(G.box, mats.cactus, .9, .3, .3, .4, 1.4, 0)); break;
    case 'rock': g.add(part(G.ico, mats.rock, 1.2, .8, 1, 0, .4, 0, rand() * 3)); break;
    case 'mesa': g.add(part(G.cyl, mats.mesa, 3, 2.5, 3, 0, 1.25, 0), part(G.cyl, mats.mesa, 2.2, 1.5, 2.2, 0, 3, 0)); break;
    case 'house': case 'cabin': {
      const w = kind === 'cabin' ? mats.trunk : (rand() < .5 ? mats.wall : mats.wall2);
      const r = kind === 'cabin' ? mats.snow : (rand() < .5 ? mats.roof : mats.roof2);
      g.add(part(G.box, w, 3, 2.2, 2.6, 0, 1.1, 0), part(G.cone, r, 2.6, 1.6, 2.6, 0, 3, 0, Math.PI / 4));
      g.add(part(G.box, mats.window, .7, .7, .05, -.6, 1.3, 1.31), part(G.box, mats.window, .7, .7, .05, .7, 1.3, 1.31));
      break;
    }
    case 'tower': g.add(part(G.box, rand() < .5 ? mats.wall : mats.wall2, 3, 6, 3, 0, 3, 0), part(G.box, mats.roof2, 3.2, .4, 3.2, 0, 6.2, 0));
      for (let y = 1.2; y < 6; y += 1.5) g.add(part(G.box, mats.window, 2.2, .6, .05, 0, y, 1.52)); break;
    case 'palm': { const t = part(G.cyl, mats.trunk, .22, 4, .22, 0, 2, 0); t.rotation.z = .18; g.add(t);
      for (let i = 0; i < 6; i++) { const a = i / 6 * Math.PI * 2; const l = part(G.box, mats.palm, 2.2, .1, .5, Math.cos(a) * 1.1 + .7, 4, Math.sin(a) * 1.1, -a); l.rotation.z = -.35; g.add(l); } break; }
    case 'umbrella': { g.add(part(G.cyl, mats.lampPole, .06, 2.4, .06, 0, 1.2, 0), part(G.cone, rand() < .5 ? mats.towel1 : mats.towel2, 1.8, .7, 1.8, 0, 2.6, 0), part(G.box, rand() < .5 ? mats.towel1 : mats.towel2, 1.2, .05, 2.2, 1.7, .03, 0)); break; }
    case 'beachhut': g.add(part(G.box, mats.wall, 2.6, 2, 2.2, 0, 1, 0), part(G.box, mats.towel2, 2.9, .3, 2.5, 0, 2.15, 0), part(G.box, mats.towel1, 2.7, .08, .6, 0, 1.4, 1.2)); break;
    case 'shop': g.add(part(G.box, rand() < .5 ? mats.wall : mats.wall2, 4, 3.2, 3, 0, 1.6, 0), part(G.box, rand() < .5 ? mats.towel1 : mats.towel2, 4.2, .5, .8, 0, 2.6, 1.7));
      g.add(part(G.box, mats.window, 3.2, 1.2, .05, 0, 1.1, 1.52), part(G.box, mats.window, 3, .7, .05, 0, 2.7, 1.52)); break;
    case 'skyscraper': { const h = 8 + rand() * 14, w = 3.2 + rand() * 1.6; g.add(part(G.box, rand() < .5 ? mats.glass : mats.concrete, w, h, w, 0, h / 2, 0), part(G.box, mats.dark, w * .6, .8, w * .6, 0, h + .4, 0));
      for (let y = 1.4; y < h - .5; y += 1.8) for (const sd of [1, -1]) g.add(part(G.box, mats.window, w * .8, .7, .06, 0, y, sd * (w / 2 + .02)));
      g.scale.setScalar(1); g.rotation.y = 0; return g; }
    case 'peak': { const h = 9 + rand() * 9, r = 6 + rand() * 5; // a distant crag with a snowy top
      g.add(part(G.cone, mats.rock, r, h, r, 0, h / 2, 0), part(G.cone, mats.snow, r * .42, h * .42, r * .42, 0, h * .79 + .02, 0));
      g.rotation.y = rand() * 6; return g; }
    case 'lamp': g.add(part(G.cyl, mats.lampPole, .1, 4, .1, 0, 2, 0), part(G.sph, mats.lampHead, .35, .35, .35, 0, 4.1, 0)); break;
  }
  g.scale.setScalar(s); g.rotation.y = rand() * Math.PI * 2;
  return g;
}

// ---------- cars ----------
const beamTex = (() => { // soft cone of light, bright at the lamp, fading out
  const c = document.createElement('canvas'); c.width = 64; c.height = 128; const x = c.getContext('2d');
  const g = x.createLinearGradient(0, 128, 0, 0); g.addColorStop(0, 'rgba(255,244,200,1)'); g.addColorStop(1, 'rgba(255,244,200,0)');
  x.fillStyle = g; x.beginPath(); x.moveTo(26, 128); x.lineTo(38, 128); x.lineTo(64, 0); x.lineTo(0, 0); x.closePath(); x.fill();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
})();
const beamMat = new THREE.MeshBasicMaterial({ map: beamTex, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, side: THREE.DoubleSide });
const beamGeo = new THREE.PlaneGeometry(2.6, 9).rotateX(Math.PI / 2).translate(0, 0, 4.5);

// Rally cars: toy-like takes on classic group A / WRC / kit-car shapes, built from extruded side profiles.
// Profiles are [z, y] points (front of the car is +z). Body sits on y = 0.35; cabin points run
// windscreen base -> windscreen top -> roof back -> rear screen base.
const SHAPES = {
  sedan:      { L: 3.9,  W: 1.84, cw: 1.5,  body: [[1.95, .35], [1.95, .7], [1.55, .9], [.7, .98], [-1.5, 1.0], [-1.95, .95], [-1.95, .35]], cabin: [[.75, .98], [0, 1.5], [-.8, 1.5], [-1.45, 1.0]] },
  sedanRound: { L: 3.9,  W: 1.84, cw: 1.5,  body: [[1.95, .35], [1.95, .6], [1.8, .78], [1.35, .92], [.7, .98], [-1.5, 1.0], [-1.95, .93], [-1.95, .35]], cabin: [[.75, .98], [-.05, 1.52], [-.75, 1.52], [-1.45, 1.0]] },
  sedanSharp: { L: 3.96, W: 1.86, cw: 1.48, body: [[1.98, .35], [1.98, .66], [1.4, .92], [.72, 1.0], [-1.5, 1.04], [-1.98, 1.0], [-1.98, .35]], cabin: [[.8, 1.0], [0, 1.52], [-.75, 1.52], [-1.42, 1.04]] },
  hatch:      { L: 3.7,  W: 1.84, cw: 1.52, body: [[1.85, .35], [1.85, .72], [1.45, .92], [.7, 1.0], [-1.85, 1.02], [-1.85, .35]], cabin: [[.75, 1.0], [.05, 1.52], [-1.3, 1.52], [-1.8, 1.02]] },
  escort:     { L: 3.8,  W: 1.86, cw: 1.5,  body: [[1.9, .35], [1.9, .78], [1.55, .94], [.7, 1.0], [-1.9, 1.04], [-1.9, .35]], cabin: [[.75, 1.0], [.1, 1.52], [-1.15, 1.52], [-1.85, 1.06]] },
  coupe:      { L: 3.95, W: 1.82, cw: 1.46, body: [[1.97, .35], [1.97, .6], [1.3, .85], [.6, .92], [-1.97, .98], [-1.97, .35]], cabin: [[.65, .91], [-.15, 1.38], [-.85, 1.38], [-1.9, 1.0]] },
  box:        { L: 3.75, W: 1.84, cw: 1.52, body: [[1.87, .35], [1.87, .82], [1.6, .95], [.65, 1.0], [-1.87, 1.02], [-1.87, .35]], cabin: [[.7, .98], [.25, 1.58], [-1.45, 1.58], [-1.82, 1.04]] },
  wedge:      { L: 3.3,  W: 1.96, cw: 1.5,  body: [[1.65, .35], [1.65, .5], [1.4, .58], [.3, .95], [-1.65, 1.02], [-1.65, .35]], cabin: [[.35, .93], [-.2, 1.34], [-.75, 1.34], [-.98, 1.0]] },
};
const RED = 0xd8202a, BLUE = 0x1d3fa0, GOLD = 0xd8b23a, WHITE = 0xf4f4f0, YEL = 0xffd23a, GREEN = 0x1a8a3a, BLACK = 0x18181b;
// livery items: ['side', colour, y, height] band round the flanks; ['top', colour, x, width] stripe over bonnet/roof/boot;
// ['bonnet', colour]; ['roof', colour]; ['lower', colour] lower half of the body
const CARS = [
  { name: 'Boxer GC · 1997', engine: 'boxer', shape: 'sedan', base: 0x1f45b5, rim: GOLD, wing: 'tall', scoop: 1, flap: WHITE, liv: [['side', YEL, .62, .1], ['top', YEL, .38, .16], ['top', YEL, -.38, .16]] },
  { name: 'Boxer GD Bug-eye · 2002', engine: 'boxer', shape: 'sedanRound', base: 0x2449b8, rim: GOLD, wing: 'mid', scoop: 1, round: 1, flap: YEL, liv: [['side', WHITE, .55, .08], ['side', YEL, .68, .06], ['roof', YEL]] },
  { name: 'Boxer GR Hatch · 2009', engine: 'boxer', shape: 'hatch', base: 0x1b3fa8, rim: GOLD, wing: 'roof', scoop: 1, flares: 1, flap: WHITE, liv: [['lower', 0x0e1f5c], ['side', YEL, .66, .07], ['top', WHITE, 0, .3]] },
  { name: 'Boxer VA · 2016', engine: 'boxer', shape: 'sedanSharp', base: 0x173a96, rim: 0xcfd3d8, wing: 'mid', scoop: 1, liv: [['side', WHITE, .6, .1], ['bonnet', WHITE], ['roof', WHITE]] },
  { name: 'Evo I · 1993', engine: 'evo', shape: 'sedan', base: WHITE, rim: WHITE, wing: 'lip', pods: 1, liv: [['side', RED, .55, .14], ['side', BLUE, .71, .06], ['top', RED, 0, .3]] },
  { name: 'Evo VI · 1999', engine: 'evo', shape: 'sedan', base: RED, rim: WHITE, wing: 'tall', flares: 1, pods: 1, flap: WHITE, liv: [['lower', WHITE], ['side', BLACK, .64, .06], ['roof', WHITE]] },
  { name: 'Evo IX · 2005', engine: 'evo', shape: 'sedanSharp', base: WHITE, rim: 0x333333, wing: 'tall', scoop: 1, flap: RED, liv: [['side', RED, .6, .16], ['top', RED, 0, .45]] },
  { name: 'Evo X · 2010', engine: 'evo', shape: 'sedanSharp', base: BLACK, rim: RED, wing: 'tall', flares: 1, flap: RED, liv: [['side', RED, .6, .12], ['top', RED, .4, .12], ['top', RED, -.4, .12]] },
  { name: 'GT-Four · 1992', engine: 'celica', shape: 'coupe', base: WHITE, rim: WHITE, wing: 'lip', pods: 1, liv: [['side', RED, .55, .1], ['side', GREEN, .66, .07], ['bonnet', RED]] },
  { name: 'Whale-Tail RS · 1994', engine: 'cosworth', shape: 'escort', base: WHITE, rim: WHITE, wing: 'whale', flares: 1, flap: BLUE, liv: [['side', BLUE, .6, .14], ['side', RED, .73, .05], ['top', BLUE, 0, .5]] },
  { name: 'Maxi Kit Car · 1998', engine: 'maxi', shape: 'hatch', scale: .92, base: WHITE, rim: WHITE, wing: 'roof', flares: 1, flap: RED, liv: [['side', RED, .58, .12], ['side', BLUE, .7, .06], ['bonnet', RED], ['roof', BLUE]] },
  { name: 'Wedge · 1976', engine: 'v6', shape: 'wedge', base: WHITE, rim: GOLD, wing: 'wedge', pods: 1, liv: [['side', GREEN, .5, .12], ['side', RED, .64, .06], ['top', GREEN, .3, .25], ['top', RED, -.05, .12]] },
  { name: 'Integrale · 1992', engine: 'delta', shape: 'box', base: WHITE, rim: WHITE, wing: 'roof', flares: 1, scoop: 1, flap: 0x0f2a6b, liv: [['side', 0x0f2a6b, .55, .08], ['side', 0x6fb4e8, .65, .06], ['side', RED, .73, .05], ['top', 0x0f2a6b, .36, .12], ['top', 0x6fb4e8, .22, .1], ['top', RED, .1, .08]] },
];
// handling per car family, all within about ±10% so any car can win. Multipliers on the base physics:
// top = top speed, acc = acceleration, low = extra pull below 15 m/s, turn = steering rate,
// grip = tarmac grip, gravel / ice = grip on loose surfaces (ice also covers snow)
const HANDLING = {
  boxer:    { tag: 'All-rounder · best on gravel and snow', top: 1.00, acc: 1.00, low: 1.00, turn: 1.00, grip: 1.00, gravel: 1.10, ice: 1.10 },
  evo:      { tag: 'Sharp turn-in, quick off the line · twitchy on ice', top: 1.00, acc: 1.07, low: 1.00, turn: 1.08, grip: 1.03, gravel: 1.03, ice: 0.90 },
  celica:   { tag: 'Stable and forgiving · a little slow to turn', top: 0.98, acc: 0.98, low: 1.00, turn: 0.92, grip: 1.08, gravel: 1.05, ice: 1.05 },
  cosworth: { tag: 'Highest top speed · heavy in hairpins', top: 1.08, acc: 0.97, low: 0.97, turn: 0.91, grip: 0.98, gravel: 1.00, ice: 0.98 },
  delta:    { tag: 'Huge traction from low speed · lower top speed', top: 0.94, acc: 1.02, low: 1.12, turn: 1.00, grip: 1.04, gravel: 1.07, ice: 1.06 },
  maxi:     { tag: 'Light and nimble on tarmac · weak on gravel and ice', top: 0.97, acc: 1.04, low: 1.00, turn: 1.10, grip: 1.09, gravel: 0.90, ice: 0.88 },
  v6:       { tag: 'Fastest acceleration, very agile · loose rear, for experts', top: 1.02, acc: 1.10, low: 1.05, turn: 1.10, grip: 0.92, gravel: 0.94, ice: 0.90 },
};
const handlingOf = (spec) => HANDLING[spec.engine] || HANDLING.boxer;
const flameGeo = new THREE.ConeGeometry(.2, .75, 8).rotateX(-Math.PI / 2);
const flameMatO = new THREE.MeshBasicMaterial({ color: 0xff7a1a, transparent: true, opacity: .9, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
const flameMatY = new THREE.MeshBasicMaterial({ color: 0xfff1a0, transparent: true, opacity: .95, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
function popFlame(car, big) { const u = car.userData; if (!u.flame) return; u.flameT = big ? .1 : .055; u.flame.scale.set(1, 1, big ? 1.4 + Math.random() * .5 : .7 + Math.random() * .4); }
function updateFlames(dt, cars) { for (const c of cars) { const u = c.userData; if (!u.flame) continue; u.flameT -= dt; u.flame.visible = u.flameT > 0; } }
const matCache = {}; const MC = (c) => matCache[c] || (matCache[c] = M(c));
const shapeCache = {};
function topY(poly, z) { // highest point of a closed profile at position z
  let best = -1;
  for (let k = 0; k < poly.length; k++) {
    const [z1, y1] = poly[k], [z2, y2] = poly[(k + 1) % poly.length];
    if ((z - z1) * (z - z2) > 0 || z1 === z2) continue;
    best = Math.max(best, lerp(y1, y2, (z - z1) / (z2 - z1)));
  }
  return best;
}
function carShape(name, sc) {
  const key = name + sc; if (shapeCache[key]) return shapeCache[key];
  const S = SHAPES[name];
  const body = S.body.map(([z, y]) => [z * sc, y]);
  const cabin = S.cabin.map(([z, y]) => [z * sc, y]);
  const extrude = (pts, w) => {
    const sh = new THREE.Shape(); pts.forEach(([z, y], k) => (k ? sh.lineTo(z, y) : sh.moveTo(z, y)));
    return new THREE.ExtrudeGeometry(sh, { depth: w, bevelEnabled: false }).translate(0, 0, -w / 2).rotateY(-Math.PI / 2);
  };
  const cabinClosed = [...cabin, [cabin[3][0], .9], [cabin[0][0], .9]];
  return (shapeCache[key] = { L: S.L * sc, W: S.W, cw: S.cw, body, cabin, bodyGeo: extrude(body, S.W), cabinGeo: extrude(cabinClosed, S.cw) });
}
function makeCar(spec) {
  const g = new THREE.Group();
  const S = carShape(spec.shape, spec.scale || 1); const { L, W, cw, body, cabin } = S;
  const base = MC(spec.base), glass = MC(0x26303d), black = MC(0x1a1a1c);
  const mesh = (geo, mat) => { const m = new THREE.Mesh(geo, mat); m.castShadow = m.receiveShadow = true; return m; };
  g.add(mesh(S.bodyGeo, base), mesh(S.cabinGeo, glass));
  const roofY = cabin[1][1], roofZ = (cabin[1][0] + cabin[2][0]) / 2, roofL = cabin[1][0] - cabin[2][0];
  const roofTop = Math.max(.1, roofL + .08);
  g.add(part(G.box, base, cw - .04, .06, roofTop, 0, roofY + .02, roofZ));
  const surf = (z) => (z <= cabin[0][0] && z >= cabin[3][0] ? Math.max(topY(body, z), topY([...cabin, [cabin[3][0], .9], [cabin[0][0], .9]], z)) : topY(body, z));
  const onGlass = (z) => (z < cabin[0][0] && z > cabin[1][0]) || (z < cabin[2][0] && z > cabin[3][0]);
  // a thin painted strip that follows the top surface between z0 and z1
  const topStrip = (col, x, w, z0, z1) => {
    const n = Math.max(2, Math.round((z1 - z0) / .25));
    for (let k = 0; k < n; k++) {
      const za = lerp(z0, z1, k / n), zb = lerp(z0, z1, (k + 1) / n), zm = (za + zb) / 2;
      if (onGlass(zm)) continue;
      const ya = surf(za + .001), yb = surf(zb - .001);
      const seg = part(G.box, MC(col), w, .03, Math.hypot(zb - za, yb - ya) + .02, x, (ya + yb) / 2 + .02, zm);
      seg.rotation.x = -Math.atan2(yb - ya, zb - za); seg.castShadow = false; g.add(seg);
    }
  };
  for (const [kind, col, a, b] of spec.liv || []) {
    if (kind === 'side') {
      let z0 = L / 2, z1 = -L / 2; // only where the body is tall enough to carry the band
      for (let z = -L / 2 + .04; z <= L / 2 - .04; z += .05) if (topY(body, z) > a + b / 2 + .02) { z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
      if (z1 > z0) { const s = part(G.box, MC(col), W + .03, b, z1 - z0, 0, a, (z0 + z1) / 2); s.castShadow = false; g.add(s); }
    } else if (kind === 'lower') { const s = part(G.box, MC(col), W + .02, .24, L + .02, 0, .47, 0); s.castShadow = false; g.add(s); }
    else if (kind === 'top') topStrip(col, a, b, -L / 2 + .04, L / 2 - .04);
    else if (kind === 'bonnet') topStrip(col, 0, W * .82, cabin[0][0] + .05, L / 2 - .06);
    else if (kind === 'roof') g.add(part(G.box, MC(col), cw - .02, .07, roofTop - .02, 0, roofY + .03, roofZ));
  }
  // rally door roundels
  for (const s of [-1, 1]) { const r = part(G.cyl, MC(WHITE), .27, .02, .27, s * (W / 2 + .03), .66, -.05); r.rotation.z = Math.PI / 2; g.add(r); }
  // wheels: chunky tyres with coloured rims, flared arches and mud flaps
  const wz = L / 2 - .72;
  const fronts = [];
  for (const z of [wz, -wz]) for (const s of [-1, 1]) {
    const t = part(G.cyl, black, .42, .32, .42, s * (W / 2 - .04), .42, z); t.rotation.z = Math.PI / 2; g.add(t);
    const rim = part(G.cyl, MC(spec.rim), .25, .34, .25, s * (W / 2 - .04), .42, z); rim.rotation.z = Math.PI / 2; rim.castShadow = false; g.add(rim);
    if (z > 0) fronts.push(t, rim);
    if (spec.flap) g.add(part(G.box, MC(spec.flap), .34, .3, .04, s * (W / 2 - .06), .3, z - .5));
  }
  if (spec.flares) for (const z of [wz, -wz]) g.add(part(G.box, base, W + .2, .3, 1.15, 0, .66, z));
  // bonnet scoop
  if (spec.scoop) {
    const z = (cabin[0][0] + L / 2) / 2 - .05, y = surf(z);
    g.add(part(G.box, base, .62, .13, .55, 0, y + .05, z), part(G.box, black, .5, .07, .03, 0, y + .07, z + .28));
  }
  // wings
  const rz = -L / 2, ry = topY(body, rz + .12);
  const wing = (w, h, d, z, y) => { g.add(part(G.box, MC(spec.wingCol || spec.base), w, .06, d, 0, y + h, z)); for (const s of [-1, 1]) g.add(part(G.box, black, .06, h, .12, s * w * .32, y + h / 2, z)); };
  if (spec.wing === 'lip') g.add(part(G.box, base, W * .9, .07, .28, 0, ry + .05, rz + .16));
  if (spec.wing === 'mid') wing(W * .95, .22, .38, rz + .22, ry);
  if (spec.wing === 'tall') { wing(W, .36, .42, rz + .24, ry); for (const s of [-1, 1]) g.add(part(G.box, base, .05, .2, .46, s * W / 2, ry + .4, rz + .24)); }
  if (spec.wing === 'whale') { const z = rz + .45, y = surf(z); wing(W * 1.02, .4, .62, z, y); g.add(part(G.box, base, W * .96, .06, .3, 0, y + .08, z - .05)); for (const s of [-1, 1]) g.add(part(G.box, base, .05, .26, .64, s * W * .51, y + .4, z)); }
  if (spec.wing === 'roof') { const sp = part(G.box, base, cw - .04, .06, .38, 0, roofY + .02, cabin[2][0] - .12); sp.rotation.x = -.18; g.add(sp); }
  if (spec.wing === 'wedge') { // roof wing plus slatted rear deck
    const sp = part(G.box, base, cw * .9, .06, .34, 0, roofY + .08, cabin[2][0] - .05); sp.rotation.x = -.25; g.add(sp);
    for (let z = cabin[3][0] - .2; z > rz + .15; z -= .2) g.add(part(G.box, black, W * .7, .04, .08, 0, surf(z) + .02, z));
  }
  // lights: two headlamps (with beams at night) and tail lamps
  const head = new THREE.MeshLambertMaterial({ color: 0xfff6d0, emissive: 0x000000 });
  const tail = new THREE.MeshLambertMaterial({ color: 0x7a1010, emissive: 0x000000 });
  const hy = Math.min(.66, topY(body, L / 2 - .01) - .12), fz = L / 2 + .01;
  if (spec.round) for (const s of [-1, 1]) { const c = part(G.cyl, head, .19, .06, .19, s * .62, hy, fz); c.rotation.x = Math.PI / 2; g.add(c); }
  else g.add(part(G.box, head, .46, .2, .06, -.62, hy, fz), part(G.box, head, .46, .2, .06, .62, hy, fz));
  if (spec.pods) for (const x of [-.6, -.2, .2, .6]) { const c = part(G.cyl, head, .12, .08, .12, x, hy - .2, fz + .04); c.rotation.x = Math.PI / 2; c.castShadow = false; g.add(c); }
  g.add(part(G.box, tail, .42, .18, .05, -.66, .74, -L / 2 - .01), part(G.box, tail, .42, .18, .05, .66, .74, -L / 2 - .01));
  g.add(part(G.box, black, W * .9, .16, .08, 0, .42, fz)); // bumper / grille
  for (const x of [-.7, .7]) { const b = new THREE.Mesh(beamGeo, beamMat); b.position.set(x, 0.12, L / 2); b.renderOrder = 2; g.add(b); }
  // exhaust flames for anti-lag bangs (hidden until a pop)
  const flame = new THREE.Group(); flame.position.set(W * .28, .42, -L / 2 - .05); flame.visible = false;
  const f1 = new THREE.Mesh(flameGeo, flameMatO); f1.position.z = -.35; const f2 = new THREE.Mesh(flameGeo, flameMatY); f2.scale.setScalar(.55); f2.position.z = -.22;
  flame.add(f1, f2); g.add(flame);
  const tip = part(G.cyl, MC(0x9a9ea6), .09, .2, .09, W * .28, .42, -L / 2 - .02); tip.rotation.x = Math.PI / 2; g.add(tip); // exhaust tip
  g.rotation.order = 'YXZ'; // yaw, then pitch over jumps, then roll
  g.userData = { head, tail, spec, fronts, flame, flameT: 0 };
  return g;
}

function flatGeo(pos, idx) {
  // make every triangle face up, and give it a straight-up normal (flat ground pieces)
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
    const ny = (pos[c] - pos[a]) * (pos[b + 2] - pos[a + 2]) - (pos[c + 2] - pos[a + 2]) * (pos[b] - pos[a]);
    if (ny < 0) { const tmp = idx[t + 1]; idx[t + 1] = idx[t + 2]; idx[t + 2] = tmp; }
  }
  const nrm = new Float32Array(pos.length); for (let i = 1; i < nrm.length; i += 3) nrm[i] = 1;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3)); geo.setIndex(idx);
  return geo;
}

// ---------- spectators ----------
const CHEERS = ['GO GO GO!', 'FLAT OUT!', 'SEND IT!', 'YOU GOT THIS!', 'FULL SEND!', 'FASTER!', 'LEGEND!', 'WE ♥ RALLY', 'GO FOR IT!', 'NO BRAKES!', 'KEEP IT LIT!', 'ALLEZ!', 'ADDIO BRAKES', 'SIDEWAYS!'];
const placardMats = {};
function placardMat(text) {
  if (placardMats[text]) return placardMats[text];
  const c = document.createElement('canvas'); c.width = 256; c.height = 128; const x = c.getContext('2d');
  const bg = ['#fffdf4', '#ffe066', '#ffffff', '#c8f0ff'][Object.keys(placardMats).length % 4];
  x.fillStyle = bg; x.fillRect(0, 0, 256, 128); x.strokeStyle = '#d8202a'; x.lineWidth = 10; x.strokeRect(5, 5, 246, 118);
  x.fillStyle = '#1b2433'; x.textAlign = 'center'; x.textBaseline = 'middle';
  let size = 58; x.font = `900 ${size}px "Trebuchet MS", Arial, sans-serif`;
  while (x.measureText(text).width > 228 && size > 20) { size -= 2; x.font = `900 ${size}px "Trebuchet MS", Arial, sans-serif`; }
  x.fillText(text, 128, 68);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return (placardMats[text] = new THREE.MeshLambertMaterial({ map: t }));
}
const placardGeo = new THREE.PlaneGeometry(2.1, 1.05);
const SHIRTS = [0xe0463a, 0x3a8fe0, 0xffd23a, 0x5bc46a, 0xff8ad0, 0xf4f4f0, 0xff8a2b, 0x8a5be0, 0x1d3fa0, 0x18181b].map((c) => M(c));
const SKINS = [0xf1c9a5, 0xe0ac7e, 0xc68c5a, 0x8d5a3b, 0x5c3a24].map((c) => M(c));
const PANTS = [0x2b3646, 0x4a5260, 0x3a5a8a, 0x6b4f3a].map((c) => M(c));
const HATS = [0xd8202a, 0x1d3fa0, 0xffd23a, 0xf4f4f0].map((c) => M(c));
const camMats = { body: M(0x1d2129), lens: M(0x5a6372) };
function makeSpectator(kind, text, cold) {
  const g = new THREE.Group(); const body = new THREE.Group(); g.add(body);
  const pick = (a) => a[Math.floor(rand() * a.length)];
  const skin = pick(SKINS), shirt = pick(SHIRTS);
  const legs = part(G.box, pick(PANTS), .42, .8, .24, 0, .4, 0); legs.castShadow = false;
  const torso = part(G.box, shirt, .54, .7, .32, 0, 1.15, 0);
  const head = part(G.sph, skin, .22, .23, .22, 0, 1.72, 0); head.castShadow = false;
  body.add(legs, torso, head);
  if (cold || rand() < .35) { const h = part(G.sph, pick(HATS), .23, .14, .23, 0, 1.84, 0); h.castShadow = false; body.add(h); }
  const arms = [];
  for (const sx of [-1, 1]) {
    const pivot = new THREE.Group(); pivot.position.set(sx * .35, 1.45, 0);
    const a = part(G.box, shirt, .14, .6, .14, 0, -.3, 0); a.castShadow = false; pivot.add(a);
    const hand = part(G.sph, skin, .09, .09, .09, 0, -.62, 0); hand.castShadow = false; pivot.add(hand);
    body.add(pivot); arms.push(pivot);
  }
  if (kind === 'placard') {
    for (const p of arms) p.rotation.x = -2.7;
    const board = new THREE.Group(); board.position.set(0, 2.15, .32);
    const card = new THREE.Mesh(placardGeo, placardMat(text)); card.castShadow = true; board.add(card);
    const back = new THREE.Mesh(placardGeo, mats.wall); back.rotation.y = Math.PI; back.position.z = -.01; board.add(back);
    body.add(board); g.userData.board = board;
  } else if (kind === 'camera') {
    // both hands up holding a little camera in front of the face
    arms[0].rotation.set(-1.9, 0, .35); arms[1].rotation.set(-1.9, 0, -.35);
    const cam = part(G.box, camMats.body, .36, .24, .16, 0, 1.68, .56); cam.castShadow = false; body.add(cam);
    const lens = part(G.cyl, camMats.lens, .08, .08, .08, -.05, 1.67, .66); lens.rotation.x = Math.PI / 2; lens.castShadow = false; body.add(lens);
    const bulb = new THREE.Object3D(); bulb.position.set(.11, 1.76, .66); body.add(bulb); g.userData.bulb = bulb;
    g.userData.cool = 0;
  } else if (kind === 'still') { arms[0].rotation.z = -.15; arms[1].rotation.z = .15; }
  Object.assign(g.userData, { kind, arms, body, phase: rand() * 6.28, speed: 7 + rand() * 4 });
  return g;
}

// ---------- camera flashes ----------
// a small pool of glow sprites and two point lights, reused for every flash so nothing is created
// while racing and the light count never changes (no shader recompiles on iPhone)
function flashTex() {
  const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d');
  const gr = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(.18, 'rgba(255,255,255,.95)'); gr.addColorStop(.45, 'rgba(220,235,255,.35)'); gr.addColorStop(1, 'rgba(200,220,255,0)');
  x.fillStyle = gr; x.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
const FLASH_TIME = 0.14;
const flashSprites = [], flashLights = [];
{
  const tex = flashTex();
  for (let k = 0; k < 8; k++) {
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false }));
    sp.visible = false; sp.renderOrder = 5; sp.userData.t = 0; flashSprites.push(sp);
  }
  for (let k = 0; k < 2; k++) { const l = new THREE.PointLight(0xe8f0ff, 0, 14, 2); l.userData.t = 0; flashLights.push(l); }
  scene.add(...flashSprites, ...flashLights);
}
let nightGlow = 0;  // 0 by day, 1 at full night (set by updateEnvironment)
const _fp = new THREE.Vector3();
function fireFlash(fan) {
  fan.userData.bulb.getWorldPosition(_fp);
  const sp = flashSprites.find((s) => !s.visible) || flashSprites.reduce((a, b) => (a.userData.t < b.userData.t ? a : b));
  sp.position.copy(_fp); sp.userData.t = FLASH_TIME; sp.visible = true;
  if (nightGlow > 0.05) { // only worth lighting up the surroundings once it's dark
    const l = flashLights.reduce((a, b) => (a.userData.t < b.userData.t ? a : b));
    l.position.copy(_fp); l.position.y += .4; l.userData.t = FLASH_TIME;
  }
}
function updateFlashes(dt) {
  const n = nightGlow;
  for (const sp of flashSprites) {
    if (!sp.visible) continue;
    sp.userData.t -= dt; if (sp.userData.t <= 0) { sp.visible = false; continue; }
    const k = sp.userData.t / FLASH_TIME; // 1 -> 0, sharp pop then quick fade
    sp.material.opacity = lerp(.9, 1, n) * k * k;
    sp.scale.setScalar(lerp(1.7, 4.2, n) * (.7 + .3 * k));
  }
  for (const l of flashLights) {
    l.userData.t = Math.max(0, l.userData.t - dt);
    const k = l.userData.t / FLASH_TIME;
    l.intensity = k * k * n * 160;
  }
}
// called per fan near the player: snap a photo or two as a car goes by
function maybeFlash(fan, t, cars) {
  const u = fan.userData; if (t < u.cool) return;
  const px = fan.position.x, pz = fan.position.z;
  for (const c of cars) {
    if (!c.visible) continue;
    const dx = c.position.x - px, dz = c.position.z - pz;
    if (dx * dx + dz * dz < 13 * 13) {
      if (Math.random() < .5) fireFlash(fan);
      u.cool = t + .35 + Math.random() * .9; // the next shot (if the car is still close)
      return;
    }
  }
}
function animateSpectators(t) {
  const near2 = 90 * 90;
  const cars = [player.car, ...rivals.map((r) => r.car)];
  for (const c of chunks) for (const sp of c.fans) {
    const dx = sp.position.x - player.x, dz = sp.position.z - player.z, d2 = dx * dx + dz * dz;
    if (d2 > near2) continue;
    const u = sp.userData; const hype = d2 < 22 * 22 ? 1.6 : 1; // they go wild as the cars come past
    const ph = t * u.speed * hype + u.phase;
    if (u.kind === 'jump') {
      u.body.position.y = Math.abs(Math.sin(ph * .5)) * .7 * hype;
      u.arms[0].rotation.z = -2.5 - Math.sin(ph) * .5; u.arms[1].rotation.z = 2.5 + Math.sin(ph) * .5;
    } else if (u.kind === 'placard') {
      u.body.position.y = hype > 1 ? Math.abs(Math.sin(ph * .5)) * .35 : 0;
      u.board.rotation.z = Math.sin(ph * .35) * .18;
    } else if (u.kind === 'camera') {
      maybeFlash(sp, t, cars);
    } else if (u.kind === 'still' && hype > 1) {
      u.arms[0].rotation.z = -2.6 - Math.sin(ph) * .3; u.arms[1].rotation.z = 2.6 + Math.sin(ph) * .3;
    }
  }
}

// ---------- track ----------
let path = [];      // {x, y, z, h, w, lv, pin}
let chasms = [];    // the gorges, canyons and harbours under the bridges
let chunks = [];    // {start, group}
let builtUpTo = 0;
let gen = null;
const biomeOf = (lv) => BIOMES[lv % BIOMES.length];
function resetTrack() {
  for (const c of chunks) scene.remove(c.group);
  path = []; chunks = []; builtUpTo = 0; seed = 12345 + Math.floor(Math.random() * 100000);
  chasms = [];
  gen = { x: 0, z: 0, h: BASE_H, c: 0, target: 0, timer: 60, mt: null, surf: 'tarmac', surfLeft: 120, feat: null, featWait: 90 };
}
function difficulty(lv) {
  return {
    maxCurve: Math.min(0.012 + lv * 0.006, 0.05),
    straightChance: Math.max(0.45 - lv * 0.07, 0.08),
    width: Math.max(14 - lv * 0.8, 8.5),
    pinRate: Math.min(0.125 + lv * 0.004, 0.18),   // hairpin tightness (radians per path point)
    climb: Math.min(9 + lv * 0.35, 15),           // height of the mountain pass
  };
}
const LEG = 1.15; // switchback legs run this far either side of the general direction
function extendPath(n) {
  for (let k = 0; k < n; k++) {
    const i = path.length; const lv = Math.floor(i / CP_SPACING) + LV0; const d = difficulty(lv);
    const biome = biomeOf(lv); let pin = 0, wantW = d.width;
    if (biome.mountain && i > 40) {
      // switchbacks: a sideways leg, a tight hairpin back the other way, repeat
      const m = gen.mt || (gen.mt = { side: angDiff(gen.h, BASE_H) >= 0 ? 1 : -1, phase: 'leg', n: 0, len: 8, k: 0 });
      const dh = angDiff(BASE_H + m.side * LEG, gen.h);
      if (m.phase === 'leg') {
        gen.h += clamp(dh, -0.05, 0.05);
        if (++m.n >= m.len && !gen.feat && Math.abs(dh) < 0.02 && (i % CP_SPACING) < CP_SPACING - 30) { m.phase = 'pin'; m.side = -m.side; m.k = 0.03; }
      } else {
        m.k = Math.min(d.pinRate, m.k + 0.035);
        gen.h += clamp(dh, -m.k, m.k); pin = Math.sign(dh);
        if (Math.abs(dh) <= m.k) { m.phase = 'leg'; m.n = 0; m.len = 16 + Math.floor(rand() * 12); }
      }
      gen.c = 0; wantW = Math.max(d.width, 10) + (pin ? 3 : 0);
    } else {
      gen.mt = null;
      if (--gen.timer <= 0) {
        gen.timer = 15 + Math.floor(rand() * 35);
        gen.target = rand() < d.straightChance ? 0 : (rand() * 2 - 1) * d.maxCurve;
      }
      // keep the road heading roughly "up the screen"
      const dev = angDiff(gen.h, BASE_H);
      if (Math.abs(dev) > MAX_DEV * 0.7) gen.target = -Math.sign(dev) * Math.max(d.maxCurve, 0.03) * 0.8;
      gen.c += (gen.target - gen.c) * 0.08;
      if (Math.abs(dev) > MAX_DEV) gen.c = -Math.sign(dev) * Math.max(d.maxCurve, 0.03); // coming off a switchback: swing back round
      if (i > 40) gen.h += gen.c;
    }
    gen.x += Math.sin(gen.h) * SEG; gen.z += Math.cos(gen.h) * SEG;
    // mountain stages climb over a pass and come back down to the valley for the next checkpoint
    const f = (i % CP_SPACING) / CP_SPACING;
    let y = biome.mountain ? d.climb * Math.sin(Math.PI * f) ** 2 : 0;
    // set pieces on straight bits: crest jumps and bridges over rivers / ravines
    let feat = null, fk = 0, bk = null, bl = 0;
    if (gen.feat) { feat = gen.feat.type; bk = gen.feat.bk; bl = gen.feat.len; fk = gen.feat.k++; if (gen.feat.k >= gen.feat.len) gen.feat = null; }
    else if (--gen.featWait <= 0 && biome.features && (lv > 0 || BRIDGE_TEST) && i > (BRIDGE_TEST ? 50 : 80) && (i % CP_SPACING) > 20 && (i % CP_SPACING) < CP_SPACING - 30) {
      const straight = biome.mountain ? gen.mt && gen.mt.phase === 'leg' && gen.mt.n >= 3 : Math.abs(gen.c) < 0.006 && gen.target === 0;
      if (straight) {
        const type = BRIDGE_TEST ? 'bridge' : biome.features[Math.floor(rand() * biome.features.length)];
        const bk = BRIDGE_TEST ? BRIDGE_TEST : type === 'bridge' ? biome.bridges[Math.floor(rand() * biome.bridges.length)] : null;
        const len = type === 'jump' ? 12 : BRIDGE_LEN[bk];
        if ((i % CP_SPACING) + len < CP_SPACING - 12) { gen.feat = { type, bk, k: 0, len }; gen.featWait = 70 + Math.floor(rand() * 70); }
        else gen.featWait = 3;
        if (gen.mt && gen.feat) gen.mt.len = Math.max(gen.mt.len, gen.mt.n + gen.feat.len + 4); // finish the set piece before the next hairpin
      } else gen.featWait = 3;
    }
    if (gen.feat && !biome.mountain) { gen.target = 0; gen.c *= 0.7; } // keep it straight while it lasts
    let lip = false;
    if (feat === 'jump') { const H = 1.6 + Math.min(lv, 10) * 0.07; y += fk < 5 ? H * fk / 5 : H * Math.max(0, 1 - (fk - 5) / 6); lip = fk === 5; }
    if (feat === 'bridge') y += BRIDGE_HUMP[bk] * Math.sin(Math.PI * fk / (bl - 1));
    // stretches of gravel and ice; more of them as the levels go up (never on level 1)
    if (--gen.surfLeft <= 0) {
      const opts = biome.surfaces;
      if (gen.surf === 'tarmac' && opts && lv > 0 && rand() < Math.min(0.35 + lv * 0.06, 0.8)) { gen.surf = opts[Math.floor(rand() * opts.length)]; gen.surfLeft = 40 + Math.floor(rand() * (40 + lv * 8)); }
      else { gen.surf = 'tarmac'; gen.surfLeft = 50 + Math.floor(rand() * 70); }
    }
    if (!biome.surfaces && gen.surf !== 'tarmac') { gen.surf = 'tarmac'; gen.surfLeft = 30; }
    const prevW = i ? path[i - 1].w : wantW;
    path.push({ x: gen.x, y, z: gen.z, h: gen.h, w: lerp(prevW, wantW, biome.mountain ? 0.2 : 0.05), lv, pin, surf: i < 60 ? 'tarmac' : feat === 'bridge' ? (bk === 'gorge' || bk === 'canyon' ? 'bridge' : 'deck') : gen.surf, feat, fk, lip, bk, bl });
    if (feat === 'bridge' && fk === bl - 1) registerChasm(i - fk);
  }
}
function slopeGeo(pos, idx) { const geo = flatGeo(pos, idx); geo.computeVertexNormals(); return geo; }
function buildChunk(start) {
  const end = Math.min(start + CHUNK, path.length - 1);
  while (path.length < end + 200) extendPath(40); // the chasm under a bridge needs to see the road ahead
  const group = new THREE.Group(); const fans = []; const boats = [];
  const lv = path[start].lv; const biome = biomeOf(lv);
  const mtn = biome.mountain;
  // road, verge and edge line strips
  const strip = (inner, outer, mat, y, sides = [-1, 1], from = start, to = end) => {
    const pos = []; const idx = [];
    for (let i = from; i <= to; i++) {
      const p = path[i]; const px = Math.cos(p.h), pz = -Math.sin(p.h); const hw = p.w / 2;
      for (const s of sides) {
        const a = s * (hw + inner), b = s * (hw + outer);
        pos.push(p.x + px * a, p.y + y, p.z + pz * a, p.x + px * b, p.y + y, p.z + pz * b);
      }
    }
    for (let i = 0; i < to - from; i++) {
      for (let s = 0; s < sides.length; s++) {
        const n = sides.length * 2, a = i * n + s * 2, b = a + n;
        idx.push(a, b, a + 1, a + 1, b, b + 1);
      }
    }
    const geo = flatGeo(pos, idx);
    const m = new THREE.Mesh(geo, mat); m.receiveShadow = true; group.add(m);
  };
  // road surface: inner = -hw .. 0 on each side
  // one mesh per run of the same surface (tarmac, gravel or ice)
  const runs = [];
  for (let i = start; i < end; i++) { const sf = path[i].surf; if (!runs.length || runs[runs.length - 1].sf !== sf) runs.push({ sf, a: i, b: i + 1 }); else runs[runs.length - 1].b = i + 1; }
  for (const { sf, a: ra, b: rb } of runs) {
    const roadPos = []; const roadIdx = []; const uv = [];
    for (let i = ra; i <= rb; i++) {
      const p = path[i]; const px = Math.cos(p.h), pz = -Math.sin(p.h); const hw = p.w / 2;
      roadPos.push(p.x - px * hw, p.y + 0.02, p.z - pz * hw, p.x + px * hw, p.y + 0.02, p.z + pz * hw);
      uv.push(0, i * SEG / 6, p.w / 6, i * SEG / 6);
    }
    for (let i = 0; i < rb - ra; i++) { const a = i * 2; roadIdx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    const rg = mtn ? slopeGeo(roadPos, roadIdx) : flatGeo(roadPos, roadIdx);
    rg.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    const road = new THREE.Mesh(rg, surfMats[sf] || mats.road); road.receiveShadow = true; group.add(road);
  }
  const vergeW = mtn ? 2 : biome.sea ? 12 : biome.dense ? 5 : 3.5;
  const runsWhere = (pred) => { // [a, b] point ranges whose segments match
    const out = []; for (let i = start; i < end; i++) { if (!pred(path[i], i)) continue; const r = out[out.length - 1]; if (r && r[1] === i) r[1] = i + 1; else out.push([i, i + 1]); } return out;
  };
  const vergeMat = M(biome.verge);
  for (const [a, b] of runsWhere((p, i) => p.feat !== 'bridge' || path[i + 1].feat !== 'bridge')) strip(0, vergeW, vergeMat, 0.0, [-1, 1], a, b); // open sides on bridges
  if (biome.sea) { strip(12, 220, mats.sea, 0.03, [1]); strip(10.5, 12.4, mats.foam, 0.05, [1]); }
  if (biome.dense) strip(0, 1.6, mats.curbW, 0.03);
  for (const r of runs) if (r.sf !== 'gravel' && r.sf !== 'bridge') strip(-0.7, -0.45, mats.line, 0.04, [-1, 1], r.a, r.b); // no paint on gravel or planks
  // banks: on the mountain the road is carved into the hillside (with a guard rail); a jump is an earth ramp
  const bankRun = (start, end, mat, withRail) => {
    for (const s of [-1, 1]) {
      const pos = [], idx = [], rail = [], ridx = [];
      for (let i = start; i <= end; i++) {
        const p = path[i]; const px = Math.cos(p.h) * s, pz = -Math.sin(p.h) * s; const e = p.w / 2 + vergeW;
        const D = 3 + p.y * 0.85;
        pos.push(p.x + px * e, p.y - 0.01, p.z + pz * e, p.x + px * (e + D * .45), p.y * .55 - .02, p.z + pz * (e + D * .45), p.x + px * (e + D), -0.04, p.z + pz * (e + D));
        const r = p.w / 2 + 1.1; rail.push(p.x + px * r, p.y + .25, p.z + pz * r, p.x + px * r, p.y + .75, p.z + pz * r);
      }
      for (let i = 0; i < end - start; i++) {
        for (const o of [0, 1]) { const a = i * 3 + o, b = a + 3; idx.push(a, b, a + 1, a + 1, b, b + 1); }
        const a = i * 2, b = a + 2; ridx.push(a, b, a + 1, a + 1, b, b + 1);
      }
      const bank = new THREE.Mesh(slopeGeo(pos, idx), mat); bank.receiveShadow = true; group.add(bank);
      if (!withRail) continue;
      const rg2 = new THREE.BufferGeometry(); rg2.setAttribute('position', new THREE.Float32BufferAttribute(rail, 3)); rg2.setIndex(ridx); rg2.computeVertexNormals();
      const rm = new THREE.Mesh(rg2, mats.railSide); rm.castShadow = true; group.add(rm);
    }
  };
  const notBridge = (p, i) => !(p.feat === 'bridge' && path[i + 1].feat === 'bridge' && p.fk > 0);
  if (mtn) for (const [a, b] of runsWhere(notBridge)) bankRun(a, b, mats.cliff, true);
  else for (const [a, b] of runsWhere((p, i) => p.feat === 'jump' || path[i + 1].feat === 'jump')) bankRun(a, b, vergeMat, false);
  // curbs on bends, centre dashes
  for (let i = start; i < end; i++) {
    const p = path[i]; const px = Math.cos(p.h), pz = -Math.sin(p.h);
    if (i % 6 < 3 && p.surf !== 'gravel') { const d = part(G.box, mats.line, .25, .04, SEG * 1.4, p.x, p.y + 0.05, p.z, p.h); d.castShadow = false; group.add(d); }
    const curve = angDiff(path[i + 1].h, p.h);
    if (Math.abs(curve) > 0.012) {
      for (const s of [-1, 1]) {
        const c = part(G.box, (i % 2) ? mats.curbR : mats.curbW, .6, .15, SEG, p.x + px * s * (p.w / 2 + .3), p.y + 0.08, p.z + pz * s * (p.w / 2 + .3), p.h);
        c.castShadow = false; group.add(c);
      }
    }
    if (p.feat === 'bridge' && p.fk === 0) buildBridge(group, i, biome, boats);
    if (p.lip) { // a chequered lip on the crest and a yellow "jump" board beside it
      for (let k = -3; k <= 3; k++) group.add(part(G.box, (k + 3) % 2 ? mats.curbW : mats.lampPole, p.w / 7, .06, .9, p.x + px * k * p.w / 7, p.y + .05, p.z + pz * k * p.w / 7, p.h));
      const q = path[i - 9] || p; const sgn = new THREE.Group();
      sgn.add(part(G.box, mats.lampPole, .15, 1.6, .15, 0, .8, 0), part(G.box, mats.jumpSign, 1.3, 1.3, .1, 0, 2, 0, 0));
      sgn.children[1].rotation.z = Math.PI / 4; sgn.add(part(G.box, mats.lampPole, .5, .12, .12, 0, 2.05, .07), part(G.box, mats.lampPole, .12, .35, .12, 0, 1.95, .07));
      sgn.position.set(q.x + Math.cos(q.h) * (q.w / 2 + 2.4), q.y, q.z - Math.sin(q.h) * (q.w / 2 + 2.4)); sgn.rotation.y = q.h; group.add(sgn);
    }
    if (mtn && p.feat !== 'bridge' && i % 3 === 0) for (const s of [-1, 1]) { // rail posts
      const r = p.w / 2 + 1.1; group.add(part(G.box, mats.lampPole, .14, .8, .14, p.x + px * s * r, p.y + .4, p.z + pz * s * r));
    }
    // hairpin warning chevrons on the outside of each hairpin
    if (p.pin && !path[i - 1].pin) {
      const q = path[Math.min(i + 5, path.length - 1)]; const s = -p.pin; const r = q.w / 2 + 2.2;
      const sign = new THREE.Group();
      sign.add(part(G.box, mats.lampPole, .15, 1.6, .15, -1.2, .8, 0), part(G.box, mats.lampPole, .15, 1.6, .15, 1.2, .8, 0));
      for (let c = 0; c < 4; c++) sign.add(part(G.box, c % 2 ? mats.chevW : mats.chevR, .7, .9, .12, -1.05 + c * .7, 1.75, 0));
      sign.position.set(q.x + Math.cos(q.h) * s * r, q.y, q.z - Math.sin(q.h) * s * r); sign.rotation.y = p.h;
      group.add(sign);
    }
    // scenery
    if (i % (biome.dense ? 2 : 3) === 0 && !nearBridge(i)) {
      for (const s of [-1, 1]) {
        if (rand() < (biome.dense ? 1 - biome.dense : 0.55)) continue;
        let off = p.w / 2 + (biome.near || 5) + rand() * (biome.dense ? 16 : 30);
        if (biome.sea && s === 1) off = p.w / 2 + 3 + rand() * 6; // keep the sea side clear of everything but the sand
        let kind = biome.props[Math.floor(rand() * biome.props.length)];
        if (kind === 'peak') off += 22;
        const x = p.x + px * s * off, z = p.z + pz * s * off;
        if (tooCloseToRoad(x, z, i, kind === 'peak' ? 16 : mtn ? 6 : biome.near || 4) || inChasm(x, z, kind === 'peak' ? 14 : 5)) continue;
        const prop = makeProp(kind);
        // sit things on the mountain bank, which falls from the road height down to the valley floor
        const D = 3 + p.y * 0.85, t = (off - p.w / 2 - vergeW) / D;
        prop.position.set(x, mtn ? Math.max(0, p.y * (1 - t)) : 0, z); group.add(prop);
        if (kind === 'lamp' || kind === 'house' || kind === 'tower' || kind === 'cabin') prop.userData.lit = true;
      }
    }
    // crowds of fans: more of them on hairpins and around checkpoints
    const hot = p.pin || nearJump(i) || Math.abs((i % CP_SPACING) - CP_SPACING / 2) > CP_SPACING / 2 - 12;
    if (p.lip || (i % 7 === 0 && i > 30 && !nearBridge(i) && rand() < (hot || nearJump(i) ? 0.9 : 0.45))) {
      const s = biome.sea ? -1 : rand() < .5 ? -1 : 1;
      const n = 3 + Math.floor(rand() * (hot ? 5 : 3));
      const fwx = Math.sin(p.h), fwz = Math.cos(p.h);
      for (let k = 0; k < n; k++) {
        const along = (k - (n - 1) / 2) * 1.5 + (rand() - .5) * .4;
        const off = p.w / 2 + (mtn ? 1.6 : biome.dense ? 2.4 : 2.8) + (mtn ? rand() * .3 : (k % 2) * 1.3 + rand() * .6); // two loose rows
        const x = p.x + px * s * off + fwx * along, z = p.z + pz * s * off + fwz * along;
        if (tooCloseToRoad(x, z, i, mtn ? 1.3 : 1.8) || inChasm(x, z, 2)) continue;
        const r = rand(); const kind = r < .35 ? 'jump' : r < .65 ? 'placard' : r < .85 ? 'camera' : 'still';
        const fan = makeSpectator(kind, CHEERS[Math.floor(rand() * CHEERS.length)], biome.name === 'Alpine');
        fan.position.set(x, p.y, z); fan.scale.setScalar(1.45); // toy-scale fans, big enough to read on a phone
        fan.rotation.y = Math.atan2(-s * px, -s * pz) + (rand() - .5) * .4; // everyone faces the road to watch the cars
        group.add(fan); fans.push(fan);
      }
    }
    // checkpoint gate
    if (i > 0 && i % CP_SPACING === 0) group.add(makeGate(p));
  }
  scene.add(group);
  chunks.push({ start, group, fans, boats });
  builtUpTo = end;
}
const nearBridge = (i) => { for (let k = -10; k <= 10; k += 2) { const q = path[i + k]; if (q && q.feat === 'bridge') return true; } return false; };
const nearJump = (i) => { for (let k = -3; k <= 8; k++) { const q = path[i + k]; if (q && q.lip) return true; } return false; };
// ---------- bridges over chasms: river gorges, desert canyons and harbours with boats passing underneath ----------
const BRIDGE_LEN = { gorge: 26, canyon: 28, suspension: 58, arch: 46 };    // path points
const BRIDGE_HUMP = { gorge: 0.9, canyon: 0.9, suspension: 2.2, arch: 2.0 }; // deck rise at mid-span
// cross-section of each chasm, from the lip down to the water: [inset from the rim, height]
const CHASM = {
  gorge: { inset: 3, prof: [[0, 0], [2, -4], [4, -10], [6, -14.5], [7.5, -17]] },
  canyon: { inset: 3, prof: [[0, 0], [1, -6], [3.5, -7], [4.5, -14], [7, -15], [8, -23]] },
  harbour: { inset: 5, prof: [[0, 0], [1.5, -4], [3.5, -5], [6, -14]] },
};
const chasmKind = (bk) => (bk === 'suspension' || bk === 'arch' ? 'harbour' : bk);
// rock strata down the chasm walls, per stage (the lip takes the stage's ground colour)
const ROCK = {
  Meadow: [0x6c8f3c, 0x8a7a5e, 0x7a6b52, 0x8f8270, 0x6e6250],
  Autumn: [0xa8823a, 0x8a6a48, 0x7a5d40, 0x96806a, 0x6e5a48],
  'Mountain Pass': [0x6f8f52, 0x8c8273, 0x7a7266, 0x958c7e, 0x6b645a],
  Alpine: [0xd9e2e8, 0xa9b4bc, 0x8e979e, 0xa2a9ae, 0x7d868c],
  Desert: [0xd99a5a, 0xc0673a, 0xd88a4e, 0xa9502e, 0xc97a46, 0x8f4428],
  Town: [0x9aa58f, 0xd8b98a, 0xc9a777, 0xd2b384, 0xb8966a],
  City: [0x9aa0a8, 0xa8a49a, 0x8f8b82, 0x9c978c, 0x7f7b73],
};
Object.assign(mats, {
  harbour: M(0x2a7db8), riverDeep: M(0x2f8fd0), gorgeWater: M(0x3fa7c4), canyonWater: M(0x3a9a8a),
  ggRed: M(0xc23b22), steel: M(0x8a929b), steelDark: M(0x5d646c), granite: M(0xcdbf9f),
  hull: M(0x2c3e66), hullRed: M(0xc8402e), hullGreen: M(0x2f7a4a), cream: M(0xf3ead2), sail: M(0xfafafa), raft: M(0xffc230), kayak: M(0xff6a2b),
  cont1: M(0xd2553f), cont2: M(0x3f78c8), cont3: M(0xe8b430), cont4: M(0x4a9a5a), wake: M(0xeaf6ff), wood: M(0x8d5f37),
});
const rockMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, side: THREE.DoubleSide });

// static set pieces are merged into one mesh per material so a big bridge costs a handful of draw calls on a phone
const _m4 = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _d = new THREE.Vector3(), _s = new THREE.Vector3(), ZAX = new THREE.Vector3(0, 0, 1);
function batch() {
  const lists = new Map();
  const put = (geo, mat) => { if (!lists.has(mat)) lists.set(mat, []); lists.get(mat).push(geo.clone().applyMatrix4(_m4)); };
  return {
    box(mat, sx, sy, sz, x, y, z, ry = 0, geo = G.box) { _q.setFromEuler(_e.set(0, ry, 0)); _m4.compose(_p.set(x, y, z), _q, _s.set(sx, sy, sz)); put(geo, mat); },
    seg(mat, a, b, w, h = w) { // a beam from a to b
      _d.subVectors(b, a); const l = _d.length(); if (l < 1e-3) return;
      _q.setFromUnitVectors(ZAX, _d.divideScalar(l)); _m4.compose(_p.addVectors(a, b).multiplyScalar(0.5), _q, _s.set(w, h, l)); put(G.box, mat);
    },
    into(parent, shadow = true) {
      for (const [mat, list] of lists) { const m = new THREE.Mesh(mergeGeometries(list), mat); m.castShadow = shadow; m.receiveShadow = true; parent.add(m); }
      return parent;
    },
  };
}

function registerChasm(i0) { // called when a bridge has been laid out, so scenery keeps out of the hole
  const p0 = path[i0]; const c = pointAt(i0 + (p0.bl - 1) / 2); const half = (p0.bl - 1) * SEG / 2;
  chasms = chasms.filter((q) => q.i0 > i0 - 700);
  chasms.push({ i0, x: c.x, z: c.z, h: c.h, half, R: half - CHASM[chasmKind(p0.bk)].inset, L1: 140, L2: 140 });
}
function inChasm(x, z, pad) {
  for (const c of chasms) {
    const dx = x - c.x, dz = z - c.z, sh = Math.sin(c.h), ch = Math.cos(c.h);
    const u = dx * sh + dz * ch, v = dx * ch - dz * sh;
    if (Math.abs(u) < c.R + pad + 3 && v > -c.L1 - pad && v < c.L2 + pad) return true;
  }
  return false;
}
// run the chasm sideways until it would reach another bit of road (switchbacks, bends)
function clipChasm(c, i0, len) {
  const sh = Math.sin(c.h), ch = Math.cos(c.h); const lo = Math.max(0, i0 - 320);
  for (const dir of [-1, 1]) {
    let L = 24;
    grow: for (; L < 140; L += 4) {
      for (const u of [-c.R, 0, c.R]) {
        const x = c.x + sh * u + ch * dir * (L + 4), z = c.z + ch * u - sh * dir * (L + 4);
        for (let j = lo; j < path.length; j += 2) {
          if (j > i0 - 12 && j < i0 + len + 12) continue;
          const q = path[j]; const m = q.w / 2 + 6 + q.y * 0.85; const dx = x - q.x, dz = z - q.z;
          if (dx * dx + dz * dz < m * m) break grow;
        }
      }
    }
    if (dir < 0) c.L1 = L; else c.L2 = L;
  }
}

function buildChasm(group, c, ck, biome, waterMat, boats, fleet) {
  const sh = Math.sin(c.h), ch = Math.cos(c.h);
  const prof = ck.prof, K = prof.length, pal = ROCK[biome.name] || ROCK.Meadow;
  const ph1 = rand() * 6.28, ph2 = rand() * 6.28, ph3 = rand() * 6.28;
  const near = (v) => clamp(Math.abs(v) / 30, 0, 1); // straight and true under the bridge, wandering away from it
  const mid = (v) => (Math.sin(v * 0.03 + ph1) * 5 + Math.sin(v * 0.083 + ph2) * 2) * near(v) * (c.R > 30 ? 1.4 : 1);
  const wsc = (v) => 1 + Math.sin(v * 0.05 + ph3) * 0.12 * near(v);
  const v0 = -c.L1, v1 = c.L2, n = Math.max(2, Math.round((v1 - v0) / 5)), tap = Math.min(24, (v1 - v0) * 0.3);
  const pos = [], col = [], idx = [], wpos = [], widx = [], hpos = [], hidx = []; const cl = new THREE.Color();
  const W = (u, v, y, out) => out.push(c.x + sh * u + ch * v, y, c.z + ch * u - sh * v);
  for (let r = 0; r <= n; r++) {
    const v = v0 + (v1 - v0) * r / n; const m = mid(v);
    const e = clamp(Math.min(v - v0, v1 - v) / tap, 0, 1), te = e * e * (3 - 2 * e); // the chasm closes up at its ends
    const ws = wsc(v) * lerp(0.45, 1, te);
    const edge = [];
    for (const s of [-1, 1]) for (let k = 0; k < K; k++) {
      const rough = k ? 1 : 0;
      const u = m + s * ((c.R - prof[k][0]) * ws + (rand() - 0.5) * 1.4 * rough);
      const y = prof[k][1] * te + (k && k < K - 1 ? (rand() - 0.5) * 1.2 * te : 0);
      W(u, v, y, pos);
      cl.setHex(k === 0 ? biome.ground : pal[k % pal.length]).multiplyScalar(0.92 + rand() * 0.16); col.push(cl.r, cl.g, cl.b);
      if (k === 0 || k === K - 1) edge.push(u, y);
    }
    // edge = [uRimL, 0, uFloorL, yFloorL, uRimR, 0, uFloorR, yFloorR]
    W(edge[0], v, 0, hpos); W(edge[4], v, 0, hpos);
    const wy = prof[K - 1][1] + 0.45; W(edge[2] - 2, v, wy, wpos); W(edge[6] + 2, v, wy, wpos);
    if (r < n) {
      for (let si = 0; si < 2; si++) for (let k = 0; k < K - 1; k++) {
        const a = r * 2 * K + si * K + k, b = a + 1, a2 = a + 2 * K, b2 = b + 2 * K;
        idx.push(a, a2, b, b, a2, b2);
      }
      { const fl = r * 2 * K + K - 1, fr = fl + K; idx.push(fl, fl + 2 * K, fr, fr, fl + 2 * K, fr + 2 * K); } // river bed, under the water
      const a = r * 2, b = a + 2; widx.push(a, a + 1, b, a + 1, b + 1, b); hidx.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(idx); geo.computeVertexNormals();
  const rock = new THREE.Mesh(geo, rockMat); rock.receiveShadow = true; group.add(rock);
  const mk = (p, ix, mat) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setIndex(ix); g.computeVertexNormals(); return new THREE.Mesh(g, mat); };
  const water = mk(wpos, widx, waterMat); water.receiveShadow = true; group.add(water);
  const hole = mk(hpos, hidx, holeMat); hole.renderOrder = -2; group.add(hole);
  // boats and ships sailing up and down the water, under the bridge
  const wy = prof[K - 1][1] + 0.45, vmin = v0 + tap + 4, vmax = v1 - tap - 4;
  if (vmax - vmin < 30) return;
  for (const f of fleet) {
    const obj = makeBoat(f.kind); group.add(obj);
    boats.push({ obj, c, sh, ch, mid, wsc, lane: f.u, v: vmin + rand() * (vmax - vmin), vmin, vmax, sp: f.sp * (rand() < 0.5 ? -1 : 1), wy, ph: rand() * 6 });
  }
}
function animateBoats(dt, t) {
  for (const chunk of chunks) for (const b of chunk.boats) {
    b.v += b.sp * dt;
    if (b.v > b.vmax) b.v = b.vmin; else if (b.v < b.vmin) b.v = b.vmax;
    const u = b.mid(b.v) + b.lane * b.wsc(b.v), du = b.mid(b.v + 1) - b.mid(b.v);
    b.obj.position.set(b.c.x + b.sh * u + b.ch * b.v, b.wy + Math.sin(t * 1.3 + b.ph) * 0.08, b.c.z + b.ch * u - b.sh * b.v);
    const sg = Math.sign(b.sp); b.obj.rotation.y = Math.atan2(sg * (b.sh * du + b.ch), sg * (b.ch * du - b.sh));
    b.obj.rotation.z = Math.sin(t * 1.1 + b.ph) * 0.03;
  }
}
function makeBoat(kind) { // every boat is built pointing along +z
  const B = batch(); const g = new THREE.Group();
  const wake = (w, l, z0) => { B.box(mats.wake, w, 0.04, l, 0, 0.02, z0 - l / 2); B.box(mats.wake, w * 0.5, 0.04, l * 0.6, 0, 0.03, z0 - l * 1.1); };
  if (kind === 'ship') { // container ship
    B.box(mats.hull, 4.6, 2.4, 22, 0, 0.7, 0); B.box(mats.hullRed, 4.7, 0.7, 22.2, 0, -0.2, 0);
    B.box(mats.hull, 3.3, 2.4, 3.3, 0, 0.7, 11, Math.PI / 4);
    const cs = [mats.cont1, mats.cont2, mats.cont3, mats.cont4];
    for (let r = 0; r < 6; r++) for (let x = -1; x <= 1; x++) { const hgt = 1 + Math.floor(rand() * 3); for (let k = 0; k < hgt; k++) B.box(cs[Math.floor(rand() * 4)], 1.35, 1, 2.5, x * 1.4, 2.4 + k, -3 + r * 2.7); }
    B.box(mats.cream, 4.2, 3.6, 3, 0, 3.6, -8.5); B.box(mats.window, 4.3, 0.5, 3.1, 0, 4.9, -8.5); B.box(mats.hullRed, 1, 1.6, 1, 0, 6.2, -9.3);
    wake(4, 10, -11);
  } else if (kind === 'ferry') { // green and cream harbour ferry
    B.box(mats.hullGreen, 4, 1.4, 12, 0, 0.4, 0); B.box(mats.hullGreen, 2.8, 1.4, 2.8, 0, 0.4, 6, Math.PI / 4); B.box(mats.hullGreen, 2.8, 1.4, 2.8, 0, 0.4, -6, Math.PI / 4);
    B.box(mats.cream, 3.4, 1.4, 9, 0, 1.8, 0); B.box(mats.window, 3.5, 0.5, 8.6, 0, 1.9, 0); B.box(mats.hullGreen, 3.6, 0.3, 9.4, 0, 2.6, 0);
    B.box(mats.cream, 2, 1, 2.6, 0, 3.2, 0); B.box(mats.lampPole, 0.5, 1.2, 0.5, 0, 4.1, -0.6);
    wake(3.5, 7, -7);
  } else if (kind === 'tug') {
    B.box(mats.hullRed, 2.6, 1.3, 6, 0, 0.35, 0); B.box(mats.hullRed, 1.9, 1.3, 1.9, 0, 0.35, 3, Math.PI / 4);
    B.box(mats.cream, 1.8, 1.6, 2.4, 0, 1.6, 0.4); B.box(mats.window, 1.9, 0.4, 2.5, 0, 2.1, 0.4); B.box(mats.lampPole, 0.5, 1.2, 0.5, 0, 2.6, -1.2);
    wake(2.4, 6, -3.2);
  } else if (kind === 'sail') {
    B.box(mats.sail, 1.5, 0.6, 4.6, 0, 0.2, 0); B.box(mats.sail, 1.05, 0.6, 1.05, 0, 0.2, 2.3, Math.PI / 4);
    B.box(mats.lampPole, 0.12, 6.5, 0.12, 0, 3.4, 0.6); B.box(mats.sail, 0.06, 5.2, 2.4, 0.05, 3.4, -0.7); B.box(mats.sail, 0.06, 3.6, 1.4, 0.05, 2.6, 1.6);
    wake(1.2, 4, -2.4);
  } else if (kind === 'row') {
    B.box(mats.wood, 1.1, 0.45, 2.6, 0, 0.1, 0); B.box(mats.towel1, 0.5, 0.6, 0.5, 0, 0.6, 0); B.box(mats.wood, 2.6, 0.06, 0.12, 0, 0.4, 0.1);
    wake(0.8, 2.2, -1.3);
  } else if (kind === 'kayak') {
    B.box(mats.kayak, 0.6, 0.3, 3, 0, 0.1, 0); B.box(mats.towel2, 0.45, 0.6, 0.45, 0, 0.5, 0); B.box(mats.lampPole, 1.8, 0.06, 0.1, 0, 0.6, 0.1, 0.4);
    wake(0.5, 2, -1.5);
  } else { // raft
    B.box(mats.raft, 2, 0.6, 3.2, 0, 0.15, 0);
    for (let k = 0; k < 4; k++) B.box(k % 2 ? mats.towel1 : mats.towel2, 0.45, 0.6, 0.45, k % 2 ? 0.55 : -0.55, 0.65, k < 2 ? 0.6 : -0.6);
    wake(1.6, 2.5, -1.6);
  }
  return B.into(g, true);
}

// a whole bridge and the chasm under it, built in one go when the chunk reaches the first deck slice
function buildBridge(group, i0, biome, boats) {
  const p0 = path[i0], len = p0.bl, bk = p0.bk; const c = chasms.find((q) => q.i0 === i0); if (!c) return;
  clipChasm(c, i0, len);
  const ck = CHASM[chasmKind(bk)];
  const B = batch(); const sh = Math.sin(c.h), ch = Math.cos(c.h), ry = c.h;
  const V = (u, v, y) => new THREE.Vector3(c.x + sh * u + ch * v, y, c.z + ch * u - sh * v);
  const box = (mat, sv, sy, su, u, v, y) => { const q = V(u, v, y); B.box(mat, sv, sy, su, q.x, q.y, q.z, ry); };
  const hw = p0.w / 2, mid = i0 + (len - 1) / 2;
  const deckY = (u) => pointAt(clamp(mid + u / SEG, i0, i0 + len - 1.001)).y; const yc = deckY(0);
  const groundAt = (u) => { // depth of the chasm under the deck
    const inset = c.R - Math.abs(u); if (inset < 0) return 0; const pr = ck.prof;
    for (let k = 1; k < pr.length; k++) if (inset <= pr[k][0]) return lerp(pr[k - 1][1], pr[k][1], (inset - pr[k - 1][0]) / (pr[k][0] - pr[k - 1][0]));
    return pr[pr.length - 1][1];
  };
  const big = bk === 'suspension' || bk === 'arch';
  const railMat = bk === 'arch' ? mats.steel : bk === 'suspension' ? mats.ggRed : mats.bridgeRail;
  const beamMat = bk === 'suspension' ? mats.ggRed : bk === 'arch' ? mats.steelDark : mats.bridgeBeam;
  const gw = big ? 1.6 : 0.5, gh = big ? 1.6 : 0.7, go = big ? hw + 0.6 : hw + 0.1;
  // railings and edge girders follow the deck slice by slice
  for (let i = i0; i < i0 + len - 1; i++) {
    const p = path[i], q = path[i + 1];
    for (const s of [-1, 1]) {
      const o = (pt, off, dy) => new THREE.Vector3(pt.x + Math.cos(pt.h) * s * off, pt.y + dy, pt.z - Math.sin(pt.h) * s * off);
      B.seg(railMat, o(p, hw + 0.4, 0.95), o(q, hw + 0.4, 0.95), 0.18);
      if (i % 2 === 0) { const a = o(p, hw + 0.4, 0.48); B.box(railMat, 0.16, 0.95, 0.16, a.x, a.y, a.z); }
      B.seg(beamMat, o(p, go, -gh / 2 + 0.05), o(q, go, -gh / 2 + 0.05), gw, gh);
    }
  }
  // concrete abutments where the deck meets the lip
  for (const s of [-1, 1]) { const u = s * (c.R + 1.2), dy = deckY(u); box(mats.concrete, p0.w + 2, dy + 4, 2.4, u, 0, (dy - 4) / 2 - 0.2); }
  let waterMat = mats.riverDeep, fleet;
  if (bk === 'gorge') {
    // steel truss under the deck on two tall concrete piers
    const mtn = biome.mountain || biome.name === 'Alpine';
    waterMat = mtn ? mats.gorgeWater : mats.riverDeep;
    for (const pu of [-c.half / 3, c.half / 3]) {
      const top = deckY(pu) - 2.4, bot = groundAt(pu) - 2;
      for (const s of [-1, 1]) box(mats.concrete, 1.2, top - bot, 1.4, pu, s * (hw - 1), (top + bot) / 2);
      box(mats.concrete, p0.w, 0.9, 1.2, pu, 0, top - 0.3); box(mats.concrete, p0.w - 1, 0.7, 0.9, pu, 0, lerp(bot, top, 0.5));
    }
    const span = c.R + 1, N = Math.round(span * 2 / 4);
    for (const s of [-1, 1]) for (let k = 0; k < N; k++) {
      const ua = -span + k * 4, ub = ua + 4, v = s * (hw + 0.1);
      B.seg(mats.bridgeRail, V(ua, v, deckY(ua) - 2.4), V(ub, v, deckY(ub) - 2.4), 0.35);
      B.seg(mats.bridgeRail, V(ua, v, deckY(ua) - 0.6), V(ub, v, deckY(ub) - 2.4), 0.25);
      B.seg(mats.bridgeRail, V(ub, v, deckY(ub) - 0.6), V(ub, v, deckY(ub) - 2.4), 0.25);
    }
    fleet = mtn ? [{ kind: 'kayak', u: -2, sp: 2.5 }, { kind: 'kayak', u: 2, sp: 2 }] : [{ kind: 'row', u: -2.5, sp: 1.6 }, { kind: 'sail', u: 2.5, sp: 3 }];
  } else if (bk === 'canyon') {
    // steel deck arch springing from ledges in the canyon walls
    waterMat = mats.canyonWater;
    const Rs = c.R - 4, ys = -10, top = yc - 1.4, ya = (u) => ys + (top - ys) * (1 - (u / Rs) ** 2);
    const N = 14;
    for (const s of [-1, 1]) {
      const v = s * (hw - 1.2);
      for (let k = 0; k < N; k++) { const ua = -Rs + 2 * Rs * k / N, ub = -Rs + 2 * Rs * (k + 1) / N; B.seg(mats.steel, V(ua, v, ya(ua)), V(ub, v, ya(ub)), 0.9, 1.2); }
      for (let u = -Rs + 3; u < Rs - 2; u += 3) { const gap = deckY(u) - 0.6 - ya(u); if (gap > 0.4) box(mats.steel, 0.35, gap, 0.35, u, v, ya(u) + gap / 2); }
    }
    for (let u = -Rs + 4; u < Rs - 3; u += 6) B.seg(mats.steelDark, V(u, -(hw - 1.2), ya(u)), V(u, hw - 1.2, ya(u)), 0.4);
    fleet = [{ kind: 'raft', u: -3, sp: 3.2 }, { kind: 'raft', u: 3, sp: 2.6 }];
  } else if (bk === 'suspension') {
    // red suspension bridge: two towers in the harbour, main cables and hangers
    waterMat = mats.harbour;
    const T = c.half * 0.6, top = yc + 24, wy = ck.prof[ck.prof.length - 1][1], cv = hw + 1.4, A = c.half + 1;
    for (const tu of [-T, T]) {
      const dy = deckY(tu);
      for (const s of [-1, 1]) { box(mats.ggRed, 1.9, dy - wy, 2.2, tu, s * cv, (dy + wy) / 2); box(mats.ggRed, 1.4, top - dy, 1.7, tu, s * cv, (top + dy) / 2); }
      for (const hh of [dy - 1.8, dy + 9, dy + 16, top - 0.4]) box(mats.ggRed, cv * 2 + 1, 1.1, 1, tu, 0, hh);
      box(mats.concrete, cv * 2 + 4, 3, 6, tu, 0, wy + 0.8);
    }
    const cab = (u) => { const a = Math.abs(u);
      if (a <= T) return yc + 2.2 + (top - 0.6 - yc - 2.2) * (u / T) ** 2;
      const t = (A - a) / (A - T); return lerp(deckY(Math.sign(u) * A) + 0.6, top - 0.6, t) - 1.2 * Math.sin(Math.PI * t); };
    for (const s of [-1, 1]) {
      for (let u = -A; u < A; u += 2) B.seg(mats.ggRed, V(u, s * cv, cab(u)), V(u + 2, s * cv, cab(u + 2)), 0.45);
      for (let u = -A + 2; u < A - 1; u += 2) { const d = deckY(u), y = cab(u); if (y - d > 0.9 && Math.abs(Math.abs(u) - T) > 1.2) box(mats.ggRed, 0.13, y - d, 0.13, u, s * cv, (y + d) / 2); }
      for (const e of [-1, 1]) box(mats.concrete, 3, 3.4, 4.5, e * (A + 1), s * cv, 1.2);
    }
    fleet = [{ kind: 'ship', u: -14, sp: 3 }, { kind: 'ferry', u: 12, sp: 5 }, { kind: 'tug', u: -4, sp: 4 }, { kind: 'sail', u: 22, sp: 3.5 }, { kind: 'sail', u: -24, sp: 3 }];
  } else if (bk === 'arch') {
    // steel through-arch with granite pylons at each end
    waterMat = mats.harbour;
    const Rs = c.R - 3.5, ys = -5, yb = yc + 13, yt = yc + 18, rv = hw + 1.3, N = 22;
    const bot = (u) => ys + (yb - ys) * (1 - (u / Rs) ** 2), tp = (u) => yc + 2 + (yt - yc - 2) * (1 - (u / Rs) ** 2);
    for (const s of [-1, 1]) {
      const v = s * rv;
      for (let k = 0; k < N; k++) {
        const ua = -Rs + 2 * Rs * k / N, ub = -Rs + 2 * Rs * (k + 1) / N;
        B.seg(mats.steel, V(ua, v, tp(ua)), V(ub, v, tp(ub)), 1.0, 1.0);
        B.seg(mats.steel, V(ua, v, bot(ua)), V(ub, v, bot(ub)), 1.2, 1.3);
        B.seg(mats.steel, V(ua, v, bot(ua)), V(ua, v, tp(ua)), 0.45);
        B.seg(mats.steelDark, k % 2 ? V(ua, v, bot(ua)) : V(ua, v, tp(ua)), k % 2 ? V(ub, v, tp(ub)) : V(ub, v, bot(ub)), 0.35);
      }
      for (let u = -Rs + 2; u < Rs - 1; u += 2) { // hangers above the deck, posts below it
        const d = deckY(u), b = bot(u);
        if (b - d > 1) box(mats.steelDark, 0.16, b - d, 0.16, u, v, (b + d) / 2); else if (d - b > 1) box(mats.steel, 0.4, d - b, 0.4, u, v, (b + d) / 2);
      }
    }
    for (let k = 0; k <= N; k++) { const u = -Rs + 2 * Rs * k / N; if (bot(u) > deckY(u) + 5.5) { B.seg(mats.steelDark, V(u, -rv, tp(u)), V(u, rv, tp(u)), 0.5); B.seg(mats.steelDark, V(u, -rv, bot(u)), V(u, rv, bot(u)), 0.4); } }
    const pu = Rs + 4.6, ph = yc + 12;
    for (const e of [-1, 1]) for (const s of [-1, 1]) {
      box(mats.granite, 4, ph, 4.6, e * pu, s * (rv + 1.2), ph / 2); box(mats.granite, 4.6, 0.8, 5.2, e * pu, s * (rv + 1.2), ph * 0.62);
      box(mats.granite, 3.2, 3, 3.6, e * pu, s * (rv + 1.2), ph + 1.5); box(mats.granite, 3.8, 0.6, 4.2, e * pu, s * (rv + 1.2), ph + 3.1);
    }
    fleet = [{ kind: 'ferry', u: -16, sp: 5 }, { kind: 'ship', u: 10, sp: 2.8 }, { kind: 'sail', u: -5, sp: 3.4 }, { kind: 'tug', u: 20, sp: 4 }];
  }
  B.into(group, true);
  buildChasm(group, c, ck, biome, waterMat, boats, fleet);
}
function tooCloseToRoad(x, z, i, margin) {
  for (let j = Math.max(0, i - 90); j < Math.min(path.length, i + 90); j += 2) {
    const p = path[j]; const dx = x - p.x, dz = z - p.z;
    if (dx * dx + dz * dz < (p.w / 2 + margin) ** 2) return true;
  }
  return false;
}
function makeGate(p) {
  const g = new THREE.Group(); const hw = p.w / 2 + 1;
  g.add(part(G.box, mats.gate, .6, 5, .6, -hw, 2.5, 0), part(G.box, mats.gate, .6, 5, .6, hw, 2.5, 0));
  g.add(part(G.box, mats.gateTop, hw * 2 + .6, 1.1, .7, 0, 5.2, 0));
  for (let k = -3; k <= 3; k++) g.add(part(G.box, (k + 3) % 2 ? mats.curbR : mats.curbW, hw * 2 / 7, .05, 1, k * hw * 2 / 7, .05, 0));
  g.position.set(p.x, p.y, p.z); g.rotation.y = p.h;
  return g;
}
function updateTrack(idx) {
  while (path.length < idx + 420) extendPath(40);
  while (builtUpTo < idx + 360) buildChunk(builtUpTo);
  while (chunks.length && chunks[0].start + CHUNK < idx - 80) {
    const c = chunks.shift(); scene.remove(c.group);
    c.group.traverse((o) => { if (o.isMesh && o.geometry !== G.box && o.geometry !== G.cone && o.geometry !== G.cyl && o.geometry !== G.ico && o.geometry !== G.sph) o.geometry.dispose(); });
  }
}
function groundY(x, z, i) { // road height under a point, blended between the two nearest path points
  const a = path[i], b = path[Math.min(i + 1, path.length - 1)];
  const dx = b.x - a.x, dz = b.z - a.z; const t = clamp(((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1), 0, 1);
  if (t <= 0 && i > 0) { const c = path[i - 1]; const ex = a.x - c.x, ez = a.z - c.z; const u = clamp(((x - c.x) * ex + (z - c.z) * ez) / (ex * ex + ez * ez || 1), 0, 1); return lerp(c.y, a.y, u); }
  return lerp(a.y, b.y, t);
}
function nearestIndex(x, z, hint) {
  // only look a short way back/ahead so a switchback leg running alongside can't be mistaken for this one
  let best = hint, bd = Infinity;
  for (let i = Math.max(0, hint - 8); i < Math.min(path.length, hint + 14); i++) {
    const dx = x - path[i].x, dz = z - path[i].z; const d = dx * dx + dz * dz;
    if (d < bd) { bd = d; best = i; }
  }
  return best;
}
function lateral(x, z, i) { const p = path[i]; return (x - p.x) * Math.cos(p.h) + (z - p.z) * -Math.sin(p.h); }
function pointAt(t) { // fractional path index -> {x,y,z,h}
  const i = Math.floor(t), f = t - i; const a = path[i], b = path[i + 1] || a;
  return { x: lerp(a.x, b.x, f), y: lerp(a.y, b.y, f), z: lerp(a.z, b.z, f), h: a.h + angDiff(b.h, a.h) * f, w: a.w };
}

// ---------- weather particles ----------
const RAIN_N = 900, SNOW_N = 700, BOX = 90;
const rainGeo = new THREE.BufferGeometry(); const rainPos = new Float32Array(RAIN_N * 6);
for (let i = 0; i < RAIN_N; i++) { const x = (Math.random() - .5) * BOX, y = Math.random() * 40, z = (Math.random() - .5) * BOX; rainPos.set([x, y, z, x + .25, y + 1.6, z + .25], i * 6); }
rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPos, 3));
const rain = new THREE.LineSegments(rainGeo, new THREE.LineBasicMaterial({ color: 0xbfd6ff, transparent: true, opacity: 0 }));
rain.frustumCulled = false; scene.add(rain);
const snowGeo = new THREE.BufferGeometry(); const snowPos = new Float32Array(SNOW_N * 3);
for (let i = 0; i < SNOW_N; i++) snowPos.set([(Math.random() - .5) * BOX, Math.random() * 40, (Math.random() - .5) * BOX], i * 3);
snowGeo.setAttribute('position', new THREE.BufferAttribute(snowPos, 3));
const snow = new THREE.Points(snowGeo, new THREE.PointsMaterial({ color: 0xffffff, size: 0.45, transparent: true, opacity: 0 }));
snow.frustumCulled = false; scene.add(snow);

// ---------- game state ----------
// everyone drives the Wedge · 1976 (the car picker was removed); any old saved choice is ignored
let carChoice = Math.max(0, CARS.findIndex((c) => c.name === 'Wedge · 1976'));
const player = { car: makeCar(CARS[carChoice]), x: 0, z: 0, y: 0, h: BASE_H, va: BASE_H, s: 0, idx: 0, steer: 0 };
scene.add(player.car);
const headlight = new THREE.SpotLight(0xfff2c8, 0, 40, 0.6, 0.5, 1.2);
headlight.position.set(0, 1.2, 1.5); headlight.target.position.set(0, 0, 14);
function setPlayerCar(k) { // dev hook only (window.__game); there is no picker in the UI
  carChoice = (k + CARS.length) % CARS.length;
  const old = player.car; const car = makeCar(CARS[carChoice]);
  car.position.copy(old.position); car.rotation.copy(old.rotation); car.visible = old.visible;
  scene.remove(old); scene.add(car); player.car = car; car.add(headlight, headlight.target);
  sfx.setEngine(CARS[carChoice].engine, false);
}
player.car.add(headlight, headlight.target);
const rivals = [1, 2, 3, 4, 5].map((k) => { const car = makeCar(CARS[(carChoice + k * 2) % CARS.length]); scene.add(car); return { car, t: 0, lane: 0, laneTarget: 0, s: 0, skill: 1, bump: 0, y: 0 }; });
function shuffleRivals() { // a fresh mix of rally cars for every race, never the same as yours
  const pool = CARS.map((_, k) => k).filter((k) => k !== carChoice).sort(() => Math.random() - 0.5);
  rivals.forEach((r, k) => { const car = makeCar(CARS[pool[k]]); car.position.copy(r.car.position); car.rotation.copy(r.car.rotation); scene.remove(r.car); scene.add(car); r.car = car; });
}

let state = 'menu';
let timeLeft = 0, elapsed = 0, cpCount = 0, nextCp = CP_SPACING, best = 0;
try { best = +localStorage.getItem('tiltrace-best') || 0; } catch {}
let clock = 0, input = { left: false, right: false, tilt: 0, tiltOn: false };
const weather = { i: 0, t: 0, cloud: 0, rain: 0, snow: 0, wet: 0, snowCover: 0 };
// ---------- nitro ----------
// Earned for good driving (a long drift, big air from a jump, a clean section between checkpoints)
// and every NITRO_MILESTONE points. Fire it for a short burst of extra speed.
const NITRO_MAX = 1, NITRO_TIME = 2.5, NITRO_TOP = 1.35, NITRO_MILESTONE = 5000;
const DRIFT_SLIP = 0.2, DRIFT_TIME = 1.2, BIG_AIR = 0.6;
const nitro = { n: 0, t: 0, drift: 0, driftGap: 0, clean: true, airT: 0, milestone: 0, earned: 0, used: 0 };
function liveScore() { return cpCount * 1000 + Math.max(0, Math.round((player.idx - 20) * SEG)); }
function nitroHud() {
  const b = $('nitroBtn'); if (!b) return;
  b.classList.toggle('hidden', state !== 'race' || nitro.n <= 0);
}
function awardNitro(reason, label, stage = cpCount) { // at most one nitro per stage (the stretch between checkpoints)
  if (state !== 'race' || nitro.stage >= stage) return;
  nitro.stage = stage; nitro.earned++;
  if (nitro.n >= NITRO_MAX) { showBanner(label, 'Nitro already ready', 1300); return; }
  nitro.n++; nitroHud(); sfx.nitroReady();
  showBanner(label, `+1 NITRO · ${$('nitroBtn').dataset.hint || 'tap NITRO'}`, 1600);
  track('nitro_earned', { reason, checkpoints: cpCount, stock: nitro.n });
}
function fireNitro() {
  if (state !== 'race' || nitro.n <= 0) return;
  nitro.n = 0; nitro.t = NITRO_TIME; nitro.used++; nitroHud();
  sfx.nitro(); popFlame(player.car, true);
  track('nitro_used', { checkpoints: cpCount, stock_left: nitro.n });
}

function startRace() {
  resetTrack(); extendPath(500);
  player.x = path[20].x; player.z = path[20].z; player.y = path[20].y; player.h = player.va = path[20].h; player.s = 0; player.idx = 20; player.air = false; player.vy = 0;
  rivals.forEach((r) => { r.air = false; r.vy = 0; r.y = 0; });
  shuffleRivals();
  rivals.forEach((r, k) => {
    r.t = 20 + FILE_GAP * (k + 1); r.lane = r.laneTarget = 0; r.s = 0; r.bump = 0;
    r.skill = 0.92 + Math.random() * 0.14;
  });
  timeLeft = 32; elapsed = 0; cpCount = 0; nextCp = CP_SPACING;
  Object.assign(nitro, { n: 0, t: 0, drift: 0, driftGap: 0, clean: true, airT: 0, milestone: NITRO_MILESTONE, earned: 0, used: 0, stage: -1 });
  rivals.forEach((r) => { r.nitro = 0; r.nitroT = 0; r.nitroLv = -1; r.nitroNext = 0; });
  clock = 20 + Math.random() * 20; // start in the morning
  weather.i = 0; weather.t = 0;
  updateTrack(20);
  state = 'race';
  $('start').classList.add('hidden'); $('over').classList.add('hidden');
  for (const id of ['hud', 'speed', 'left', 'right', 'pauseBtn', 'musicBtn']) $(id).classList.remove('hidden');
  $('pause').classList.add('hidden'); nitroHud();
  if (hasTilt) $('tiltBtn').classList.remove('hidden');
  showBanner('GO!', 'Hold ◀ ▶ to steer', 1200); sfx.music(true);
  track('race_start', { car: CARS[carChoice].name, level: LV0 + 1, stage: biomeOf(LV0).name, tilt: input.tiltOn ? 'on' : 'off' });
}
function endRace() {
  state = 'over'; sfx.music(false); for (const id of ['pauseBtn', 'musicBtn', 'pace', 'nitroBtn']) $(id).classList.add('hidden');
  const dist = Math.round(player.idx * SEG);
  const score = cpCount * 1000 + dist;
  const isBest = score > best; if (isBest) { best = score; try { localStorage.setItem('tiltrace-best', best); } catch {} }
  $('result').innerHTML = `Checkpoints: <b>${cpCount}</b> · Distance: <b>${dist} m</b><br>Final position: <b>${racePosition()}/${RIVALS + 1}</b><br>Score <b>${score}</b>${isBest ? ' 🏆 New best!' : `<br>Best ${best}`}`;
  $('over').classList.remove('hidden');
  for (const id of ['left', 'right', 'tiltBtn', 'speed']) $(id).classList.add('hidden');
  lastRun = { score, cp: cpCount, dist, car: CARS[carChoice].name, saved: false };
  track('game_over', { score, checkpoints: cpCount, level: cpCount + LV0 + 1, stage: biomeOf(cpCount + LV0).name, distance_m: dist, position: racePosition(), car: lastRun.car, new_best: isBest ? 'yes' : 'no', nitro_earned: nitro.earned, nitro_used: nitro.used, race_seconds: Math.round(elapsed) });
  $('saveBtn').disabled = false; $('saveBtn').textContent = 'Save score'; $('saveMsg').textContent = '';
  $('entry').classList.toggle('hidden', score <= 0);
  try { $('driverName').value = localStorage.getItem('tiltrace-name') || ''; } catch {}
  renderBoard($('board'), 10);
}
// ---------- pause / quit ----------
function pauseGame() {
  if (state !== 'race') return;
  state = 'paused'; input.left = input.right = false; sfx.music(false);
  track('game_pause', { reason: document.hidden ? 'app_hidden' : 'button', checkpoints: cpCount });
  $('pause').classList.remove('hidden'); pauseSoundLabel();
}
function resumeGame() { if (state !== 'paused') return; state = 'race'; sfx.unlock(); sfx.music(true); track('game_resume', { checkpoints: cpCount }); $('pause').classList.add('hidden'); last = performance.now(); }
function goHome() {
  if (state === 'paused') track('game_quit', { checkpoints: cpCount, level: cpCount + LV0 + 1, car: CARS[carChoice].name });
  state = 'menu'; sfx.music(false);
  for (const id of ['hud', 'speed', 'left', 'right', 'tiltBtn', 'pauseBtn', 'musicBtn', 'pause', 'over', 'pace', 'nitroBtn']) $(id).classList.add('hidden');
  $('start').classList.remove('hidden');
  resetTrack(); extendPath(500); updateTrack(20);
  player.s = 0; player.idx = 20; player.x = path[20].x; player.z = path[20].z; player.y = 0;
  rivals.forEach((r, k) => { r.t = 26 + FILE_GAP * k; r.lane = 0; r.s = 0; });
  renderBoard($('top3'), 3);
}
const pauseSoundLabel = () => { $('pSound').textContent = sfx.soundOn() ? '🔊 Sound: on' : '🔇 Sound: off'; };

// ---------- high scores ----------
let lastRun = null;
const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
async function renderBoard(el, n, highlight) {
  el.innerHTML = '<li class="muted">Loading scores…</li>';
  const list = await topScores(n);
  el.innerHTML = list.length ? list.map((s, k) => `<li class="${highlight && s.name === highlight.name && s.score === highlight.score ? 'me' : ''}"><span class="rk">${k + 1}</span><span class="nm">${esc(s.name)}<small>${esc(s.car)}</small></span><span class="sc">${s.score.toLocaleString()}</span></li>`).join('')
    : '<li class="muted">No scores yet. Be the first!</li>';
}
async function saveRun() {
  if (!lastRun || lastRun.saved) return;
  const name = $('driverName').value.trim() || 'Driver';
  try { localStorage.setItem('tiltrace-name', name); } catch {}
  lastRun.saved = true; $('saveBtn').disabled = true; $('saveBtn').textContent = 'Saving…';
  const where = await submitScore({ ...lastRun, name });
  track('post_score', { score: Math.round(lastRun.score), level: lastRun.cp + LV0 + 1, character: lastRun.car, saved_to: where });
  $('saveBtn').textContent = 'Saved'; $('saveMsg').textContent = where === 'online' ? 'Added to the high score table.' : 'Saved on this device (the online table could not be reached).';
  renderBoard($('board'), 10, { name: name.replace(/[^\p{L}\p{N} ._\-!']/gu, '').trim().slice(0, 14) || 'Driver', score: Math.round(lastRun.score) });
  renderBoard($('top3'), 3);
}
function racePosition() { let p = 1; for (const r of rivals) if (r.t > player.idx + 0.5) p++; return p; }
let bannerTimer = 0;
function showBanner(txt, sub = '', ms = 1600) {
  const b = $('banner'); b.innerHTML = txt + (sub ? `<small>${sub}</small>` : ''); b.classList.add('show');
  clearTimeout(bannerTimer); bannerTimer = setTimeout(() => b.classList.remove('show'), ms);
}

// ---------- dust and ice spray ----------
const puffs = []; const puffGeo = new THREE.IcosahedronGeometry(1, 0);
for (let k = 0; k < 80; k++) {
  const m = new THREE.Mesh(puffGeo, new THREE.MeshLambertMaterial({ color: 0xc8ae88, transparent: true, opacity: 0, depthWrite: false }));
  m.visible = false; scene.add(m); puffs.push({ m, life: 0, max: 1 });
}
let puffNext = 0;
function kickUp(car, surf, speed, dt) {
  if ((surf !== 'gravel' && surf !== 'ice') || speed < 10 || !car.visible) return;
  if (Math.random() > dt * speed * 0.9) return;
  const pf = puffs[puffNext]; puffNext = (puffNext + 1) % puffs.length;
  const back = -1.8, side = (Math.random() - .5) * 1.6, h = car.rotation.y;
  pf.m.position.set(car.position.x + Math.sin(h) * back + Math.cos(h) * side, car.position.y + .3, car.position.z + Math.cos(h) * back - Math.sin(h) * side);
  pf.m.material.color.setHex(surf === 'ice' ? 0xf4fbff : 0xc8ae88);
  pf.life = pf.max = surf === 'ice' ? 0.5 : 0.9; pf.m.visible = true;
}
function updatePuffs(dt) {
  for (const pf of puffs) {
    if (pf.life <= 0) continue;
    pf.life -= dt; const t = 1 - pf.life / pf.max;
    if (pf.life <= 0) { pf.m.visible = false; continue; }
    pf.m.scale.setScalar(.35 + t * 1.1); pf.m.position.y += dt * 0.8; pf.m.material.opacity = (1 - t) * 0.55;
  }
}

// ---------- simulation ----------
function updatePlayer(dt) {
  const p = player;
  const both = input.left && input.right;
  let steer = both ? 0 : (input.right ? 1 : 0) - (input.left ? 1 : 0);
  if (input.tiltOn && !input.left && !input.right) steer = clamp(input.tilt / 22, -1, 1);
  p.steer = lerp(p.steer, steer, 1 - Math.exp(-dt * 10));
  const lat = lateral(p.x, p.z, p.idx); const hw = path[p.idx].w / 2;
  const offroad = Math.abs(lat) > hw + 0.5;
  const lv = path[p.idx].lv;
  const mtn = biomeOf(lv).mountain;
  const sName = path[p.idx].surf;
  const surf = SURF[sName] || SURF.tarmac;
  const hd = handlingOf(CARS[carChoice]);
  let top = (offroad ? 17 : (36 + Math.min(lv, 8) * 1.2) * surf.top) * hd.top;
  if (mtn) top = Math.min(top, 35 * hd.top); // the pass is about braking and turning in, not flat-out speed
  const boosting = nitro.t > 0;
  if (boosting) top *= NITRO_TOP;
  if (both) p.s = Math.max(0, p.s - 45 * dt);
  else if (p.s < top) p.s = Math.min(top, p.s + ((p.s < 15 ? 20 * hd.low : 11) * hd.acc + (boosting ? 26 : 0)) * dt);
  else p.s = Math.max(top, p.s - 30 * dt);
  // steering: right input turns clockwise as seen from above (negative yaw)
  const rate = (2.5 - p.s * 0.022) * Math.min(1, p.s / 8) * (mtn ? 1.12 : 1) * hd.turn; // a touch more lock for the hairpins
  p.h -= p.steer * rate * dt;
  // the car's own grip: its loose-surface traction on gravel and ice, and in snow its ice traction takes over from tarmac grip
  const carGrip = offroad ? hd.gravel : sName === 'gravel' ? hd.gravel : sName === 'ice' ? hd.ice : lerp(hd.grip, hd.ice, weather.snowCover);
  const grip = p.air ? 0.02 : Math.max(0.15, (1 - weather.wet * 0.35 - weather.snowCover * 0.55) * (offroad ? 1 : surf.grip) * carGrip);
  if (path[p.idx].surf !== p.surfName) { // announce a change of surface
    if (state === 'race' && surf.icon) showBanner(`${surf.icon} ${surf.name.toUpperCase()}`, surf.tip, 1500);
    p.surfName = path[p.idx].surf;
  }
  p.va += angDiff(p.h, p.va) * Math.min(1, 7 * grip * dt);
  const slip = Math.abs(angDiff(p.h, p.va)); p.s -= slip * p.s * 0.6 * dt; p.slip = slip; p.top = top;
  p.x += Math.sin(p.va) * p.s * dt; p.z += Math.cos(p.va) * p.s * dt;
  // soft wall far from the road so nobody gets lost
  const lat2 = lateral(p.x, p.z, p.idx); const lim = hw + (path[p.idx].feat === 'bridge' ? 0.4 : mtn ? 1.6 : 12); // mountain roads and bridges have rails
  if (Math.abs(lat2) > lim) { const q = path[p.idx]; const push = (Math.abs(lat2) - lim) * Math.sign(lat2); p.x -= Math.cos(q.h) * push; p.z += Math.sin(q.h) * push; p.s *= 0.97; nitro.clean = false; }
  if (offroad) { nitro.clean = false; nitro.drift = 0; }
  // drift: hold a big slide on the road at speed
  if (!p.air && !offroad && slip > DRIFT_SLIP && p.s > 14) {
    nitro.drift += dt; nitro.driftGap = 0;
    if (nitro.drift >= DRIFT_TIME) { nitro.drift = -99; awardNitro('drift', 'DRIFT!'); } // one award per slide
  } else if ((nitro.driftGap += dt) > 0.3) nitro.drift = 0;
  const prevIdx = p.idx; p.idx = nearestIndex(p.x, p.z, p.idx);
  let hitLip = false; for (let k = Math.max(prevIdx, p.idx - 3); k <= p.idx; k++) if (path[k].lip) hitLip = true;
  // checkpoint
  if (p.idx >= nextCp) {
    cpCount++; nextCp += CP_SPACING;
    const clean = nitro.clean; nitro.clean = true;
    const bonus = Math.max(24 - cpCount * 1.2, 15);
    timeLeft += bonus;
    const b = biomeOf(cpCount + LV0);
    track('checkpoint_reached', { checkpoint: cpCount, level: cpCount + LV0 + 1, stage: b.name, car: CARS[carChoice].name, time_left_s: Math.round(timeLeft) });
    if (b.name !== biomeOf(cpCount + LV0 - 1).name) track('stage_reached', { stage: b.name, level: cpCount + LV0 + 1, checkpoint: cpCount });
    showBanner(`CHECKPOINT ${cpCount}`, `+${Math.round(bonus)}s · Level ${cpCount + LV0 + 1} · ${b.name}${b.mountain ? ' · hairpins ahead!' : ''}`, 2200);
    if (clean) { const st = cpCount - 1; setTimeout(() => awardNitro('clean_section', 'CLEAN SECTION!', st), 1500); }
  }
  kickUp(p.car, path[p.idx].surf, p.s * (1 + slip * 3), dt);
  // vertical: follow the road, or fly off a crest and land again
  const gy = groundY(p.x, p.z, p.idx);
  if (p.air) {
    p.vy -= 26 * dt; p.y += p.vy * dt; nitro.airT += dt;
    if (p.y <= gy) { nitro.lastAir = nitro.airT; if (nitro.airT >= BIG_AIR && nitro.airS >= 30 && !offroad) awardNitro('big_air', 'BIG AIR!'); p.air = false; p.y = gy; p.s *= 0.94; sfx.thump(Math.min(1, -p.vy / 10)); for (let k = 0; k < 6; k++) kickUp(p.car, 'gravel', 40, 1); }
  } else {
    const climb = (gy - p.y) / Math.max(dt, 1e-3);
    if (hitLip && p.s > 12) { p.air = true; nitro.airT = 0; nitro.airS = p.s; p.vy = Math.max(climb, p.s * 0.2); p.y = gy; }
    else p.y = gy;
  }
  p.car.position.set(p.x, p.y, p.z); p.car.rotation.y = p.h;
  p.car.rotation.x = p.air ? clamp(-p.vy * 0.025, -0.25, 0.25) : lerp(p.car.rotation.x, -Math.atan2(path[Math.min(p.idx + 1, path.length - 1)].y - path[p.idx].y, SEG), 0.3);
  p.car.rotation.z = p.steer * 0.06 * Math.min(1, p.s / 20); // body roll
}
const FILE_GAP = 18; // path points (36 m) kept between rivals: a spread-out single-file procession
function updateRivals(dt) {
  const lv = path[player.idx].lv;
  const order = [...rivals].sort((a, b) => b.t - a.t); // leader first
  for (const r of rivals) {
    const i = Math.floor(r.t); const p = path[i];
    // look ahead to see how bendy it is; smarter rivals brake less
    let bend = 0; for (let k = 2; k < 20; k += 3) bend = Math.max(bend, Math.abs(angDiff(path[Math.min(i + k + 1, path.length - 1)].h, path[Math.min(i + k, path.length - 1)].h)));
    const smart = Math.min(lv, 8) / 8;
    let target = (30 + lv * 2.4) * r.skill * Math.max(0.5, 1 - bend * lerp(9, 4, smart));
    if (bend > 0.04) target = Math.min(target, Math.sqrt(lerp(36, 46, smart) * SEG / bend)); // slow for hairpins
    const gap = (player.idx - r.t) * SEG; // positive = rival behind
    target *= 1 + clamp(gap / 800, -0.2, 0.15); // gentle rubber band so the field stays in reach
    const ahead = order[order.indexOf(r) - 1];
    if (ahead) { const g = ahead.t - r.t; if (g < FILE_GAP) target *= clamp(g / FILE_GAP, 0.55, 1); } // hold station behind the car in front
    // rivals earn nitro over time and fire it on a clear straight
    if (state === 'race') {
      // like the player, at most one nitro per stage: earned somewhere in each new stage, not always
      if (p.lv !== r.nitroLv) { r.nitroLv = p.lv; r.nitroNext = Math.random() < 0.7 ? 4 + Math.random() * 14 : -1; }
      if (r.nitroNext > 0 && (r.nitroNext -= dt) <= 0) r.nitro = 1;
      if (r.nitroT > 0) r.nitroT -= dt;
      else if (r.nitro > 0 && bend < 0.02 && (!ahead || ahead.t - r.t > FILE_GAP * 1.6) && Math.random() < dt * 0.6) { r.nitro--; r.nitroT = NITRO_TIME; }
      if (r.nitroT > 0) { target *= NITRO_TOP; if (r.car.visible && Math.random() < dt * 14) popFlame(r.car, true); }
    } else r.nitroT = 0;
    if (state !== 'race') target = 0;
    const rs = path[i].surf; if (rs === 'gravel') target *= 0.9; else if (rs === 'ice') target *= 0.82;
    if (r.s > target + 4 && r.car.visible && Math.random() < dt * 4) popFlame(r.car, Math.random() < .5); // anti-lag as they brake
    r.s += clamp(target - r.s, -25 * dt, (r.nitroT > 0 ? 30 : 9) * dt);
    r.t = Math.min(r.t + (r.s * dt) / SEG, path.length - 3);
    // lane changes; smart rivals try to block when you're right behind them
    r.laneTarget = 0; // single file down the middle of the road
    r.lane += (r.laneTarget - r.lane) * Math.min(1, dt * 1.5);
    r.bump *= Math.exp(-dt * 3);
    const q = pointAt(r.t); const off = r.lane * q.w + r.bump;
    if (r.air) { r.vy -= 26 * dt; r.y += r.vy * dt; if (r.y <= q.y) { r.air = false; r.y = q.y; } }
    else { const li = [i, i - 1, i - 2].find((k) => path[k] && path[k].lip); if (li !== undefined && r.s > 12 && r.lastLip !== li) { r.air = true; r.lastLip = li; r.vy = r.s * 0.2; } r.y = q.y; }
    r.car.position.set(q.x + Math.cos(q.h) * off, r.y, q.z - Math.sin(q.h) * off);
    r.car.rotation.x = r.air ? clamp(-r.vy * 0.025, -0.25, 0.25) : 0;
    const slide = rs === 'ice' ? 0.3 : rs === 'gravel' ? 0.2 : 0; // rivals hang the tail out on loose surfaces
    r.slide = lerp(r.slide || 0, slide * Math.sin(elapsed * 2.3 + r.skill * 40) * Math.min(1, r.s / 20), 1 - Math.exp(-dt * 3));
    r.car.rotation.y = q.h + (r.laneTarget - r.lane) * -0.5 + r.slide;
    kickUp(r.car, rs, r.s, dt * 0.5);
    // collisions with player
    const dx = player.x - r.car.position.x, dz = player.z - r.car.position.z; const d2 = dx * dx + dz * dz;
    if (d2 < 2.6 * 2.6) {
      const d = Math.sqrt(d2) || 1; const push = (2.6 - d) * 0.6;
      player.x += (dx / d) * push; player.z += (dz / d) * push;
      const side = Math.sign(lateral(r.car.position.x, r.car.position.z, i) - lateral(player.x, player.z, i)) || 1;
      r.bump += side * push;
      if (gap > 0) r.s *= Math.exp(-dt * 3); else player.s *= Math.exp(-dt * 3); // whoever is behind loses a bit of speed
    }
  }
}
function updateEnvironment(dt) {
  clock = (clock + dt) % DAY_LENGTH;
  // 0..1 daylight: day for ~60%, dusk, night, dawn
  const ph = clock / DAY_LENGTH;
  const day = clamp(Math.cos((ph - 0.3) * Math.PI * 2) * 1.6 + 0.35, 0, 1);
  const dusk = clamp(1 - Math.abs(day - 0.45) * 3, 0, 1);
  // weather phases with smooth blending
  weather.t += dt;
  if (weather.t > WEATHER_LENGTH) { weather.t = 0; weather.i = (weather.i + 1) % WEATHERS.length; showBanner(WEATHER_ICON[WEATHERS[weather.i]] + ' ' + WEATHERS[weather.i].toUpperCase(), '', 1400); }
  const w = WEATHERS[weather.i];
  const k = 1 - Math.exp(-dt * 0.5);
  weather.cloud = lerp(weather.cloud, w === 'clear' ? 0 : w === 'cloudy' ? 0.6 : 0.85, k);
  weather.rain = lerp(weather.rain, w === 'rain' ? 1 : 0, k);
  weather.snow = lerp(weather.snow, w === 'snow' ? 1 : 0, k);
  weather.wet = lerp(weather.wet, w === 'rain' ? 1 : 0, 1 - Math.exp(-dt * 0.25));
  weather.snowCover = lerp(weather.snowCover, w === 'snow' ? 1 : 0, 1 - Math.exp(-dt * 0.15));

  const biome = biomeOf(path[player.idx].lv);
  const gcol = new THREE.Color(biome.ground).lerp(new THREE.Color(0xf2f6fa), weather.snowCover * 0.7);
  ground.material.color.lerp(gcol, 1 - Math.exp(-dt * 1.5));
  mats.road.color.setHex(0x55595f).lerp(new THREE.Color(0x2e3238), weather.wet * 0.8).lerp(new THREE.Color(0xd9e2ea), weather.snowCover * 0.35);

  const sunCol = new THREE.Color(0xfff3dd).lerp(new THREE.Color(0xff9a5a), dusk * 0.8).lerp(new THREE.Color(0x7d96d6), clamp(1 - day * 2, 0, 1)); // moonlight at night
  sun.color.copy(sunCol);
  sun.intensity = lerp(0.7, 2.4, day) * (1 - weather.cloud * 0.75);
  hemi.intensity = lerp(1.0, 1.15, day) * (1 - weather.cloud * 0.25);
  hemi.color.set(0xdff1ff).lerp(new THREE.Color(0x5868a8), 1 - day);
  const skyDay = new THREE.Color(0xbfd8ef).lerp(new THREE.Color(0x9aa3ad), weather.cloud);
  const sky = skyDay.clone().lerp(new THREE.Color(0xf0a070), dusk * 0.5).lerp(new THREE.Color(0x26355f), 1 - day);
  scene.fog.color.copy(sky); scene.background = sky;
  const fogAmt = weather.cloud * 0.3 + weather.rain * 0.35 + weather.snow * 0.45;
  const camDist = CAM_OFF.length();
  scene.fog.near = camDist + lerp(40, 0, fogAmt); scene.fog.far = camDist + lerp(190, 120, fogAmt);
  // night lights
  const night = 1 - day; const glow = clamp((night - 0.3) * 2, 0, 1);
  nightGlow = glow;
  headlight.intensity = glow * 18;
  beamMat.opacity = glow * 0.75;
  mats.window.emissive.setHex(0xffc65a).multiplyScalar(glow);
  mats.lampHead.emissive.setHex(0xffe9a0).multiplyScalar(glow);
  mats.gateTop.emissive.setHex(0xff8a5b).multiplyScalar(glow * 0.8);
  for (const c of [player.car, ...rivals.map((r) => r.car)]) {
    c.userData.head.emissive.setHex(0xfff2c0).multiplyScalar(glow * 2);
    c.userData.tail.emissive.setHex(0xff2020).multiplyScalar(Math.max(glow, (input.left && input.right && c === player.car) ? 1 : 0));
  }
  // sun follows the car so shadows stay crisp
  const ang = ph * Math.PI * 2;
  sun.position.set(player.x + Math.cos(ang) * 50, 80, player.z + 40 + Math.sin(ang) * 30);
  sun.target.position.set(player.x, player.y, player.z);
  // particles
  rain.material.opacity = weather.rain * 0.55; snow.material.opacity = weather.snow * 0.95;
  rain.position.set(player.x, 0, player.z); snow.position.set(player.x, 0, player.z);
  if (weather.rain > 0.02) {
    for (let i = 0; i < RAIN_N; i++) {
      let y = rainPos[i * 6 + 1] - 55 * dt; if (y < 0) y += 40;
      rainPos[i * 6 + 1] = y; rainPos[i * 6 + 4] = y + 1.6;
    }
    rainGeo.attributes.position.needsUpdate = true;
  }
  if (weather.snow > 0.02) {
    for (let i = 0; i < SNOW_N; i++) {
      let y = snowPos[i * 3 + 1] - 6 * dt; if (y < 0) y += 40; snowPos[i * 3 + 1] = y;
      snowPos[i * 3] += Math.sin(elapsed + i) * dt * 0.8;
    }
    snowGeo.attributes.position.needsUpdate = true;
  }
  const tod = day > 0.75 ? 'Day' : night > 0.75 ? 'Night' : (ph < 0.5 ? 'Dusk' : 'Dawn');
  const sf = SURF[path[player.idx].surf] || SURF.tarmac;
  $('env').textContent = `${WEATHER_ICON[w]} ${tod} · ${biome.name}${sf.icon ? ' · ' + sf.icon + ' ' + sf.name : ''}`;
  // tilt-shift colour grade: cooler at night
  blurMat.uniforms.tint.value.set(lerp(0.9, 1.04, day), lerp(0.95, 1.0, day), lerp(1.12, 0.97, day));
}

// ---------- camera & render ----------
let viewSize = 46;
function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  rtA.setSize(w * DPR, h * DPR); rtB.setSize(w * DPR, h * DPR);
}
window.addEventListener('resize', resize); resize();
const camTarget = new THREE.Vector3(); const tmpV = new THREE.Vector3(); const camOff = new THREE.Vector3(); const UP = new THREE.Vector3(0, 1, 0); let camYaw = 0;
function updateCamera(dt) {
  const w = window.innerWidth, h = window.innerHeight, aspect = w / h;
  const want = (aspect < 1 ? 40 : 52) + player.s * 0.18;
  viewSize = lerp(viewSize, want, 1 - Math.exp(-dt * 2));
  const halfW = aspect < 1 ? viewSize / 2 : (viewSize / 2) * aspect;
  const halfH = halfW / aspect;
  camera.left = -halfW; camera.right = halfW; camera.top = halfH; camera.bottom = -halfH; camera.updateProjectionMatrix();
  // look ahead of the car so it sits in the lower part of the screen
  const ahead = pointAt(Math.min(player.idx + 10 + player.s * 0.25, path.length - 2));
  tmpV.set(lerp(player.x, ahead.x, 0.7), lerp(player.y, ahead.y, 0.5), lerp(player.z, ahead.z, 0.7));
  camTarget.lerp(tmpV, 1 - Math.exp(-dt * 4));
  // swing the camera partly with the road so it never runs sideways across a phone screen
  // on switchbacks follow the overall direction of the climb instead of each sideways leg
  let wantYaw = angDiff(ahead.h, BASE_H) * 0.6;
  if (biomeOf(path[player.idx].lv).mountain) {
    const a = path[Math.max(0, player.idx - 40)], b = path[Math.min(path.length - 1, player.idx + 60)];
    wantYaw = angDiff(Math.atan2(b.x - a.x, b.z - a.z), BASE_H) * 0.6;
  }
  camYaw += (wantYaw - camYaw) * (1 - Math.exp(-dt * 0.8));
  camOff.copy(CAM_OFF).applyAxisAngle(UP, camYaw);
  camera.position.copy(camTarget).add(camOff); camera.lookAt(camTarget);
  ground.position.set(camTarget.x, -0.05, camTarget.z);
  // focus band follows the player's car on screen
  tmpV.copy(player.car.position).project(camera);
  blurMat.uniforms.focus.value = lerp(blurMat.uniforms.focus.value, tmpV.y * 0.5 + 0.5, 0.2);
}
function render() {
  renderer.setRenderTarget(rtA); renderer.render(scene, camera);
  const u = blurMat.uniforms; const px = 1 / rtA.width, py = 1 / rtA.height;
  u.amount.value = 3.2 * DPR;
  u.tDiffuse.value = rtA.texture; u.dir.value.set(px, 0); u.final.value = 0;
  renderer.setRenderTarget(rtB); renderer.render(postScene, postCam);
  u.tDiffuse.value = rtB.texture; u.dir.value.set(0, py); u.final.value = 1;
  renderer.setRenderTarget(null); renderer.render(postScene, postCam);
}

// ---------- HUD ----------
// ---------- pace notes: big arrows calling the next bend ----------
let paceT = 0, paceKey = '';
function paceArrow(angle, dir) { // SVG arrow: a straight stem that bends through `angle` to the left (dir 1) or right (-1)
  const r = angle > 1.6 ? 26 : 34, a = Math.min(angle, Math.PI - 0.02);
  const sx = 60 + dir * r * (1 - Math.cos(a)) / 2, sy = 112, ty = 70; // stem, shifted so the whole arrow sits centred
  const cx = sx - dir * r, ex = cx + dir * r * Math.cos(a), ey = ty - r * Math.sin(a);
  const tx = -Math.sin(a) * dir, tyv = -Math.cos(a); // direction of travel at the end (screen space)
  const hx = ex + tx * 16, hy = ey + tyv * 16, nx = -tyv, ny = tx;
  const path = `M${sx} ${sy} L${sx} ${ty} A${r} ${r} 0 0 ${dir > 0 ? 0 : 1} ${ex.toFixed(1)} ${ey.toFixed(1)}`;
  const head = `${(hx).toFixed(1)},${(hy).toFixed(1)} ${(ex + nx * 13).toFixed(1)},${(ey + ny * 13).toFixed(1)} ${(ex - nx * 13).toFixed(1)},${(ey - ny * 13).toFixed(1)}`;
  return `<svg viewBox="0 0 120 120" aria-hidden="true"><path d="${path}" class="o"/><polygon points="${head}" class="o"/><path d="${path}" class="i"/><polygon points="${head}" class="i"/></svg>`;
}
function updatePace(dt) {
  paceT -= dt; if (paceT > 0) return; paceT = 0.15;
  const i0 = player.idx; let note = null;
  for (let k = 3; k < 40; k++) { const q = path[i0 + k]; if (!q) break; // set pieces get called first
    if (q.lip) { note = { kind: 'jump', dist: k * SEG }; break; }
    if (q.feat === 'bridge' && q.fk === 0) { note = { kind: 'bridge', dist: k * SEG }; break; } }
  if (note) return showPace(note, note.kind === 'jump' ? 'JUMP!' : 'BRIDGE', note.kind === 'jump' ? jumpIcon : bridgeIcon, note.kind === 'jump');
  // scan ahead for the first proper bend within ~110 m and measure how much it turns
  for (let k = 4; k < 55 && !note; k++) {
    const i = i0 + k; if (i + 30 >= path.length) break;
    const c = angDiff(path[i + 1].h, path[i].h);
    if (Math.abs(c) < 0.025) continue;
    let total = 0, j = i; const sgn = Math.sign(c);
    while (j < i + 45 && j + 1 < path.length) { const cc = angDiff(path[j + 1].h, path[j].h); if (Math.sign(cc) !== sgn && Math.abs(cc) > 0.01) break; total += cc; j++; }
    if (Math.abs(total) > 0.45) note = { angle: Math.abs(total), dir: total > 0 ? 1 : -1, dist: k * SEG };
    else k = j - i0; // a kink, look past it
  }
  if (!note || state !== 'race') { $('pace').classList.add('hidden'); paceKey = ''; return; }
  const a = note.angle, grade = a > 2.2 ? 'HAIRPIN' : a > 1.5 ? '2' : a > 1.0 ? '3' : a > 0.7 ? '4' : '5';
  showPace(note, `${grade} ${note.dir > 0 ? 'LEFT' : 'RIGHT'}`, paceArrow(a, note.dir), grade === 'HAIRPIN' || grade === '2');
}
const jumpIcon = '<svg viewBox="0 0 120 120" aria-hidden="true"><path d="M14 96 L60 50 L106 96" class="o"/><path d="M60 78 L60 14 M38 36 L60 14 L82 36" class="o"/><path d="M14 96 L60 50 L106 96" class="i"/><path d="M60 78 L60 14 M38 36 L60 14 L82 36" class="i"/></svg>';
const bridgeIcon = '<svg viewBox="0 0 120 120" aria-hidden="true"><path d="M10 70 Q60 40 110 70 M10 70 L110 70 M30 62 L30 96 M90 62 L90 96" class="o"/><path d="M10 70 Q60 40 110 70 M10 70 L110 70 M30 62 L30 96 M90 62 L90 96" class="i"/></svg>';
function showPace(note, words, icon, urgent) {
  const el = $('pace');
  if (words !== paceKey) { paceKey = words; el.innerHTML = icon + `<b>${words}</b><small></small>`; el.classList.remove('pop'); void el.offsetWidth; el.classList.add('pop'); }
  el.querySelector('small').textContent = `${Math.max(10, Math.round(note.dist / 10) * 10)} m`;
  el.classList.toggle('urgent', urgent);
  el.classList.remove('hidden');
}
function updateHud() {
  const t = Math.max(0, timeLeft);
  $('time').innerHTML = `${t < 10 ? t.toFixed(1) : Math.ceil(t)}<small>s</small>`;
  $('time').classList.toggle('low', t < 8);
  $('pos').innerHTML = `${racePosition()}<small>/${RIVALS + 1}</small>`;
  $('cp').textContent = `CP ${cpCount} · Lv ${path[player.idx].lv + 1}`;
  $('speed').textContent = `${Math.round(player.s * 4.2)} km/h`;
}

// ---------- input ----------
function bindBtn(el, key) {
  const on = (e) => { e.preventDefault(); input[key] = true; el.classList.add('on'); };
  const off = (e) => { e.preventDefault(); input[key] = false; el.classList.remove('on'); };
  el.addEventListener('pointerdown', on); el.addEventListener('pointerup', off); el.addEventListener('pointercancel', off); el.addEventListener('pointerleave', off);
}
bindBtn($('left'), 'left'); bindBtn($('right'), 'right');
// one quick tap fires it: touchstart on phones (fastest, no delay), pointerdown for mouse and pens
$('nitroBtn').addEventListener('touchstart', (e) => { e.preventDefault(); fireNitro(); }, { passive: false });
$('nitroBtn').addEventListener('pointerdown', (e) => { if (e.pointerType !== 'touch') { e.preventDefault(); fireNitro(); } });
if (!matchMedia('(pointer: coarse)').matches) $('nitroBtn').dataset.hint = 'press ↑';
// Long press on iOS/Android: no text selection, magnifier, callout, context menu or haptic.
// touchstart preventDefault on the steer buttons stops the OS long-press gesture (touchend still fires for audio unlock).
for (const id of ['left', 'right']) $(id).addEventListener('touchstart', (e) => e.preventDefault(), { passive: false });
const typing = (e) => e.target && e.target.closest && e.target.closest('input');
document.addEventListener('contextmenu', (e) => { if (!typing(e)) e.preventDefault(); });
document.addEventListener('selectstart', (e) => { if (!typing(e)) e.preventDefault(); });
const keyMap = { ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right' };
window.addEventListener('keydown', (e) => {
  if (e.target && e.target.tagName === 'INPUT') { if (e.code === 'Enter') saveRun(); return; } // typing a name
  if (keyMap[e.code]) input[keyMap[e.code]] = true;
  if (e.code === 'Escape' || e.code === 'KeyP') { if (state === 'race') pauseGame(); else if (state === 'paused') resumeGame(); return; }
  if (state === 'paused') return;
  if (e.code === 'ArrowUp' || e.code === 'KeyW' || e.code === 'KeyN') { fireNitro(); e.preventDefault(); }
  if (e.code === 'Space') { input.left = input.right = true; e.preventDefault(); }
  if ((e.code === 'Enter' || e.code === 'Space') && state !== 'race') { sfx.unlock(); startRace(); }
});
window.addEventListener('keyup', (e) => {
  if (keyMap[e.code]) input[keyMap[e.code]] = false;
  if (e.code === 'Space') input.left = input.right = false;
});
$('goBtn').addEventListener('click', () => { sfx.unlock(); startRace(); });
$('againBtn').addEventListener('click', () => { sfx.unlock(); track('play_again', { car: CARS[carChoice].name }); startRace(); });
// iOS only counts touchend/click/keydown as a gesture that can start audio (not pointerdown/touchstart).
// Keep listening until the context is actually running, since it can be suspended again after a tab switch.
const tapUnlock = () => { sfx.unlock(); sfx.preloadMusic(); };
for (const ev of ['touchend', 'click', 'keydown']) window.addEventListener(ev, tapUnlock, { capture: true, passive: true });
sfx.setEngine(CARS[carChoice].engine);
sfx.setPopListener((big) => { if (state === 'race') popFlame(player.car, big); });
const soundLabel = () => { $('soundBtn').textContent = sfx.soundOn() ? '🔊 Sound on' : '🔇 Sound off'; };
$('soundBtn').addEventListener('click', () => { sfx.unlock(); sfx.setSound(!sfx.soundOn()); soundLabel(); track('sound_toggle', { sound: sfx.soundOn() ? 'on' : 'off', from: 'home' }); }); soundLabel();
$('tiltBtn').addEventListener('click', async () => {
  if (!input.tiltOn && typeof DeviceOrientationEvent !== 'undefined' && DeviceOrientationEvent.requestPermission) {
    try { if ((await DeviceOrientationEvent.requestPermission()) !== 'granted') return; } catch { return; }
  }
  input.tiltOn = !input.tiltOn;
  $('tiltBtn').textContent = `📱 Tilt: ${input.tiltOn ? 'on' : 'off'}`;
  track('tilt_toggle', { tilt: input.tiltOn ? 'on' : 'off' });
});
let hasTilt = false; // only offer tilt steering where the device actually reports it
window.addEventListener('deviceorientation', (e) => {
  if (e.gamma == null) return;
  if (!hasTilt) { hasTilt = true; if (state === 'race') $('tiltBtn').classList.remove('hidden'); }
  const angle = (screen.orientation && screen.orientation.angle) || window.orientation || 0;
  input.tilt = angle === 90 ? e.beta : angle === -90 || angle === 270 ? -e.beta : e.gamma;
  input.tilt = input.tilt || 0;
});
if (best) $('best').textContent = `Best score: ${best}`;

// ---------- main loop ----------
resetTrack(); extendPath(500); updateTrack(20);
player.x = path[20].x; player.z = path[20].z; player.idx = 20; player.car.position.set(player.x, 0, player.z); player.car.rotation.y = path[20].h;
rivals.forEach((r, k) => { r.t = 26 + FILE_GAP * k; r.lane = 0; });
camTarget.set(player.x, 0, player.z);
// ?showroom lines every car up for a close look (handy for checking the designs)
const showroom = new URLSearchParams(location.search).has('showroom');
let showroomCars = null;
function showroomCamera() {
  const o = path[60];
  if (!showroomCars) {
    showroomCars = CARS.map((spec, k) => {
      const c = makeCar(spec); const col = k % 5, row = Math.floor(k / 5);
      const rx = Math.sin(0.5), rz = -Math.cos(0.5), ux = -Math.cos(0.5), uz = -Math.sin(0.5); // screen right / up on the ground
      c.position.set(o.x + rx * (col - 2) * 5.6 + ux * (1 - row) * 6.5, 0, o.z + rz * (col - 2) * 5.6 + uz * (1 - row) * 6.5);
      c.rotation.y = Math.atan2(rx, rz) - 0.6; scene.add(c); return c;
    });
    for (const r of rivals) r.car.visible = false;
    const fans = [];
    for (let k = 0; k < 9; k++) {
      const kind = ['jump', 'placard', 'camera'][k % 3]; const f = makeSpectator(kind, CHEERS[k], false); f.scale.setScalar(1.45);
      f.position.set(o.x + Math.sin(0.5) * (k - 4) * 2.6 - Math.cos(0.5) * -12, 0, o.z - Math.cos(0.5) * (k - 4) * 2.6 - Math.sin(0.5) * -12);
      f.rotation.y = Math.atan2(Math.cos(0.5), Math.sin(0.5)); scene.add(f); fans.push(f);
    }
    chunks.push({ start: 1e9, group: new THREE.Group(), fans, boats: [] });
    document.querySelectorAll('.screen').forEach((e) => e.classList.add('hidden'));
  }
  player.car.visible = false; for (const r of rivals) r.car.visible = false;
  clock = 40;
  const half = 15, aspect = window.innerWidth / window.innerHeight;
  camera.left = -half; camera.right = half; camera.top = half / aspect; camera.bottom = -half / aspect; camera.updateProjectionMatrix();
  camTarget.set(o.x, 0, o.z); camera.position.copy(camTarget).add(CAM_OFF); camera.lookAt(camTarget);
  blurMat.uniforms.focus.value = 0.5; blurMat.uniforms.band.value = 0.5;
}
let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  if (state === 'paused') { // freeze the world, keep the picture
    sfx.update(dt, { s: 0, throttle: 0, braking: false, slip: 0, surface: 'tarmac', active: false });
    render(); requestAnimationFrame(frame); return;
  }
  if (state === 'race') {
    elapsed += dt; timeLeft -= dt;
    if (nitro.t > 0) { nitro.t -= dt; if (Math.random() < dt * 18) popFlame(player.car, true); }
    updatePlayer(dt);
    if (liveScore() >= nitro.milestone) { const m = nitro.milestone; nitro.milestone += NITRO_MILESTONE; awardNitro('milestone', `${m.toLocaleString()} POINTS!`); }
    if (timeLeft <= 0) { timeLeft = 0; endRace(); }
    updateHud(); updatePace(dt);
  } else if (state === 'menu') {
    // attract mode: let the rivals drive around behind the title screen
    player.idx = Math.floor(rivals[0].t); player.x = path[player.idx].x; player.z = path[player.idx].z; player.y = path[player.idx].y; player.car.visible = false;
  }
  if (state === 'race') player.car.visible = true;
  else if (state === 'menu') { // show off the chosen car leading the pack behind the title screen
    const q = pointAt(Math.min(rivals[0].t + 7, path.length - 3));
    player.car.visible = true; player.car.position.set(q.x, q.y, q.z); player.car.rotation.set(0, q.h, 0);
  }
  updateRivals(dt);
  if (state === 'menu') { for (const r of rivals) r.s = Math.max(r.s, 26); }
  updateTrack(player.idx);
  updateEnvironment(state === 'menu' ? dt * 4 : dt);
  animateSpectators(now / 1000); animateBoats(dt, now / 1000); updateFlashes(dt); updatePuffs(dt);
  updateFlames(dt, [player.car, ...rivals.map((r) => r.car)]);
  const p = player, braking = input.left && input.right;
  sfx.update(dt, { s: p.s, throttle: braking ? 0 : p.s < (p.top || 40) - 0.5 ? 1 : 0.45, braking, slip: p.slip || 0, surface: path[p.idx].surf, active: state === 'race' });
  // the home screen hides the track behind a static car image, so skip rendering the world there
  const onHome = !$('start').classList.contains('hidden') && !showroom;
  if (!onHome) { if (showroom) showroomCamera(); else updateCamera(dt); render(); }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
$('saveBtn').addEventListener('click', saveRun);
$('pauseBtn').addEventListener('click', pauseGame);
const musicLabel = () => { const b = $('musicBtn'), m = sfx.musicOn(); b.classList.toggle('off', !m); b.setAttribute('aria-pressed', m ? 'true' : 'false'); b.setAttribute('aria-label', m ? 'Music on (tap to turn off)' : 'Music off (tap to turn on)'); };
$('musicBtn').addEventListener('click', (e) => { e.preventDefault(); sfx.unlock(); sfx.setMusic(!sfx.musicOn()); musicLabel(); track('music_toggle', { music: sfx.musicOn() ? 'on' : 'off', from: state }); }); musicLabel();
$('pResume').addEventListener('click', resumeGame);
$('pQuit').addEventListener('click', goHome);
$('homeBtn').addEventListener('click', goHome);
document.querySelectorAll('a.coffee').forEach(a => { a.addEventListener('click', () => track('donate_click', { from: a.dataset.from, amount: 5 })); });
$('pSound').addEventListener('click', () => { sfx.unlock(); sfx.setSound(!sfx.soundOn()); pauseSoundLabel(); soundLabel(); track('sound_toggle', { sound: sfx.soundOn() ? 'on' : 'off', from: 'pause' }); });
document.addEventListener('visibilitychange', () => { if (document.hidden) { pauseGame(); sfx.sleep(); } else sfx.wake(); }); // phone locked or app switched
renderBoard($('top3'), 3);
window.__game = { CARS, nitro, awardNitro, fireNitro, setPlayerCar, get path() { return path; }, player, rivals, weather, get state() { return state; }, get clock() { return clock; }, set clock(v) { clock = v; }, set timeLeft(v) { timeLeft = v; }, startRace, input, setWeather(i) { weather.i = i; weather.t = 0; } };
