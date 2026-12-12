// Home-screen hero: the chosen rally car, front three-quarter view, sliding through a tight gravel hairpin.
// Changing car plays a transition: the old car powers away round the bend, the new one slides in from behind.
import * as THREE from 'three';

export function createHero(canvas, deps) {
  const { makeCar, CARS, makeSpectator, gravelTex, CHEERS } = deps;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'low-power' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0x9fd6f2, 40, 95);
  const camera = new THREE.PerspectiveCamera(30, 2, 0.5, 200);

  scene.add(new THREE.HemisphereLight(0xe8f6ff, 0x6b7a4a, 1.3));
  const sun = new THREE.DirectionalLight(0xfff1d6, 2.6); sun.position.set(-14, 22, 10); sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024); Object.assign(sun.shadow.camera, { left: -16, right: 16, top: 16, bottom: -16, far: 80 }); sun.shadow.bias = -0.0006;
  scene.add(sun);

  const L = (c) => new THREE.MeshLambertMaterial({ color: c });
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(300, 300), L(0x7fae55)); ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; scene.add(ground);
  // the hairpin: a gravel arc round a grassy apex, centred on the origin
  const R0 = 6.5, R1 = 15.5, RC = 11;
  const tex = gravelTex.clone(); tex.needsUpdate = true; tex.repeat.set(4, 4);
  const road = new THREE.Mesh(new THREE.RingGeometry(R0, R1, 64, 1, -0.4, Math.PI + 0.8), new THREE.MeshLambertMaterial({ map: tex }));
  road.rotation.x = -Math.PI / 2; road.position.y = 0.02; road.receiveShadow = true; scene.add(road);
  const kerbR = L(0xe0463a), kerbW = L(0xf7f7f2), box = new THREE.BoxGeometry(1, 1, 1);
  for (const [r, n] of [[R0 - .3, 26], [R1 + .3, 52]]) for (let k = 0; k <= n; k++) {
    const a = -0.4 + (Math.PI + 0.8) * k / n; const m = new THREE.Mesh(box, k % 2 ? kerbR : kerbW);
    m.scale.set(.6, .18, r * (Math.PI + .8) / n * 1.04); m.position.set(Math.cos(a) * r, .09, -Math.sin(a) * r); m.rotation.y = a; m.receiveShadow = true; scene.add(m);
  }
  // scenery: pines, rocks, a couple of crags, and fans on the outside of the bend
  const pine = (x, z, s = 1) => { const g = new THREE.Group(); const t = new THREE.Mesh(new THREE.CylinderGeometry(.3, .3, 1.4, 6), L(0x7a5232)); t.position.y = .7;
    const c1 = new THREE.Mesh(new THREE.ConeGeometry(1.7, 2.6, 7), L(0x2f6e45)); c1.position.y = 2.3; const c2 = new THREE.Mesh(new THREE.ConeGeometry(1.25, 2.1, 7), L(0x2f6e45)); c2.position.y = 3.7;
    for (const m of [t, c1, c2]) { m.castShadow = true; g.add(m); } g.position.set(x, 0, z); g.scale.setScalar(s); scene.add(g); };
  [[-1, 1, .9], [1.5, -.5, .7], [-21, -8, 1.3], [22, -12, 1.2], [-26, -20, 1.4], [18, -26, 1.5], [-4, -30, 1.3], [30, 2, 1.1]].forEach(([x, z, s]) => pine(x, z, s));
  const crag = (x, z, r, h) => { const c = new THREE.Mesh(new THREE.ConeGeometry(r, h, 7), L(0x8c8273)); c.position.set(x, h / 2, z); scene.add(c);
    const s = new THREE.Mesh(new THREE.ConeGeometry(r * .42, h * .42, 7), L(0xf6fbff)); s.position.set(x, h * .79, z); scene.add(s); };
  crag(-30, -55, 16, 26); crag(10, -70, 20, 34); crag(40, -50, 14, 22);
  const fans = [];
  for (let k = 0; k < 7; k++) {
    const inside = k < 3; const a = inside ? 0.7 + k * 0.28 : 0.1 + (k - 3) * 0.2, r = inside ? R0 - 2 : R1 + 2.2 + (k % 2) * 1.1;
    const f = makeSpectator(['jump', 'placard', 'still'][k % 3], CHEERS[(k * 5) % CHEERS.length], false);
    f.scale.setScalar(1.3); f.position.set(Math.cos(a) * r, 0, -Math.sin(a) * r);
    // everyone faces the road: inside fans look outwards, outside fans look in (and so towards the camera)
    f.rotation.y = inside ? Math.atan2(f.position.x, f.position.z) : Math.atan2(-f.position.x, -f.position.z);
    scene.add(f); fans.push(f);
  }
  // dust
  const puffs = []; const puffGeo = new THREE.IcosahedronGeometry(1, 1);
  for (let k = 0; k < 26; k++) { const m = new THREE.Mesh(puffGeo, new THREE.MeshLambertMaterial({ color: 0xd9c19a, transparent: true, opacity: 0, depthWrite: false })); scene.add(m); puffs.push({ m, t: k / 26 }); }

  const BASE_A = 1.3; // where on the arc the car sits for the shot (radians round the hairpin)
  let car = null, carA = BASE_A, old = null, oldA = 0, trans = 1, dir = 1;
  function place(c, a, drift, steer, t) {
    // travelling anticlockwise round the hairpin: heading is tangent to the arc, tail swung out
    c.position.set(Math.cos(a) * RC, 0, -Math.sin(a) * RC);
    c.rotation.set(0, a + Math.PI + drift, 0.07); // nose tucked into the apex, body rolled onto the outside wheels
    for (const w of c.userData.fronts) w.rotation.y = steer;
    c.position.y = Math.abs(Math.sin(t * 9)) * 0.03;
  }
  function setCar(spec, d = 1) {
    if (car) { if (old) scene.remove(old); old = car; oldA = carA; }
    car = makeCar(spec); car.traverse((o) => { if (o.isMesh && o.material.map === undefined) o.castShadow = true; });
    for (const ch of car.children) if (ch.material && ch.material.blending === THREE.AdditiveBlending) ch.visible = false; // no beams in daylight
    scene.add(car); dir = d; trans = old ? 0 : 1;
  }
  let w = 0, h = 0;
  function resize() {
    const cw = canvas.clientWidth, ch = canvas.clientHeight; if (!cw || !ch || (cw === w && ch === h)) return;
    w = cw; h = ch; renderer.setSize(w, h, false); camera.aspect = w / h;
    camera.fov = w / h < 1.2 ? 38 : 30; camera.updateProjectionMatrix();
  }
  const ease = (x) => 1 - (1 - x) ** 3;
  let last = performance.now();
  function frame(now, visible) {
    const dt = Math.min(0.05, (now - last) / 1000); last = now; if (!visible || !car) return;
    resize();
    const t = now / 1000;
    trans = Math.min(1, trans + dt / 0.7); const e = ease(trans);
    // new car slides in from behind (or from ahead when going back through the list)
    carA = BASE_A - dir * (1 - e) * 0.9;
    const wob = Math.sin(t * 1.7) * 0.06;
    place(car, carA, 0.42 + (1 - e) * 0.5 * dir + wob, -0.4 - wob * 2, t); // opposite lock
    if (old) {
      oldA += dir * dt * 2.6; place(old, oldA, 0.5, -0.45, t);
      if (trans >= 1) { scene.remove(old); old = null; }
    }
    // dust trail from the rear wheels
    for (const p of puffs) {
      p.t += dt * 1.1; if (p.t > 1) { p.t -= 1; const a = carA - 0.12 - Math.random() * 0.05, r = RC + 1 + Math.random() * 1.2; p.m.position.set(Math.cos(a) * r, .35, -Math.sin(a) * r); }
      p.m.scale.setScalar(.4 + p.t * 1.6); p.m.position.y += dt * .7; p.m.material.opacity = (1 - p.t) * 0.5;
    }
    for (const f of fans) { const u = f.userData; if (u.kind === 'jump') { u.body.position.y = Math.abs(Math.sin(t * 6 + u.phase)) * .5; u.arms[0].rotation.z = -2.5 - Math.sin(t * 12 + u.phase) * .4; u.arms[1].rotation.z = 2.5 + Math.sin(t * 12 + u.phase) * .4; } else if (u.kind === 'placard') u.board.rotation.z = Math.sin(t * 3 + u.phase) * .15; }
    // camera: low at the front three-quarter of the car, looking back into the bend
    const cp = car.position, hd = car.rotation.y;
    const fx = Math.sin(hd), fz = Math.cos(hd), rx = Math.cos(hd), rz = -Math.sin(hd);
    const camD = w / h < 1.2 ? 12 : 10;
    camera.position.set(cp.x + fx * camD * .8 - rx * camD * .5, 3.4, cp.z + fz * camD * .8 - rz * camD * .5); // ahead of the car, outside of the bend
    camera.lookAt(cp.x - fx * .6, .7, cp.z - fz * .6);
    renderer.render(scene, camera);
  }
  return { setCar, frame };
}
