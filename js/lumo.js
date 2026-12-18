// Lumo: mascota 3D (búho robot) de joan, hecha con Three.js.
// En la portada lo monta js/lumo-hero.js. Uso suelto:
//   import { createLumo } from './lumo.js';
//   const lumo = createLumo(document.getElementById('escenario'), {
//     framing: 'tight',              // el búho llena el lienzo (deja aire arriba para el salto)
//     colors: { orange: '#E5541F' }, // cualquier color de LUMO_COLORS
//     shadowRGB: '60,40,20'          // tono de la sombra en el piso
//   });
//   lumo.wave();              // saluda y da un saltito
//   lumo.setAutoRotate(true); // gira solo
//   lumo.reset();             // vuelve a la vista inicial
// Requiere un import map con "three" y "three/addons/" (ver ejemplo.html).

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

export const LUMO_COLORS = {
  shell: '#F7F4F1',      // blanco perla
  wing: '#ECE7EF',       // blanco sombra (alas)
  visor: '#17131C',      // pantalla grafito
  orange: '#FF6A13',     // naranja brillante (ojos, luces)
  orangeSoft: '#FF7424', // naranja suave (patas, pico)
  belly: '#FFFDFA',      // panza
  seam: '#BDB5C6'        // plumas grabadas
};

// Forma del cuerpo: huevo más ancho abajo
const H = 2.3, R = 1.0, E = 0.16, ZS = 0.92;

function profileAt(t) {
  const s = Math.sin(t), c = Math.cos(t);
  const r = R * s * (1 + E * c);
  const y = (H / 2) * (1 - c);
  const dr = R * (c + E * Math.cos(2 * t));
  const dy = (H / 2) * s;
  const len = Math.hypot(dr, dy) || 1;
  return { r, y, nr: dy / len, ny: -dr / len };
}

function pointOn(phi, t, off = 0) {
  const p = profileAt(t);
  const rr = p.r + p.nr * off;
  return {
    pos: new THREE.Vector3(rr * Math.sin(phi), p.y + p.ny * off, rr * Math.cos(phi)),
    normal: new THREE.Vector3(p.nr * Math.sin(phi), p.ny, p.nr * Math.cos(phi)).normalize()
  };
}

function tAtY(y) {
  // inversa aproximada de y(t) por bisección
  let a = 0, b = Math.PI;
  for (let i = 0; i < 40; i++) {
    const m = (a + b) / 2;
    if (profileAt(m).y < y) a = m; else b = m;
  }
  return (a + b) / 2;
}

function offsetFn(circles, base, height) {
  return (phi, t) => {
    let d = Infinity;
    for (const c of circles) d = Math.min(d, Math.hypot((phi - c.phi) / c.dphi, (t - c.t) / c.dt));
    return base + (d < 1 ? height * Math.sqrt(1 - d * d) : 0);
  };
}

// Parche que se ajusta a la curva del cuerpo, con un ligero relieve y bordes limpios
function makePatch({ circles, phiMin, phiMax, tMin, tMax, base, height, material, nPhi = 150, nT = 110, size = 1024 }) {
  const off = offsetFn(circles, base, height);
  const pos = [], uv = [], idx = [];
  for (let j = 0; j <= nT; j++) {
    const t = tMin + (tMax - tMin) * j / nT;
    for (let i = 0; i <= nPhi; i++) {
      const phi = phiMin + (phiMax - phiMin) * i / nPhi;
      const p = pointOn(phi, t, off(phi, t)).pos;
      pos.push(p.x, p.y, p.z);
      uv.push(i / nPhi, j / nT);
    }
  }
  const row = nPhi + 1;
  for (let j = 0; j < nT; j++) {
    for (let i = 0; i < nPhi; i++) {
      const a = j * row + i, b = a + 1, c = a + row, d = c + 1;
      idx.push(a, b, d, a, d, c);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();

  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const g = cv.getContext('2d');
  g.fillStyle = '#000'; g.fillRect(0, 0, size, size);
  g.fillStyle = '#fff';
  for (const c of circles) {
    g.beginPath();
    g.ellipse(
      (c.phi - phiMin) / (phiMax - phiMin) * size,
      (1 - (c.t - tMin) / (tMax - tMin)) * size,
      c.dphi / (phiMax - phiMin) * size,
      c.dt / (tMax - tMin) * size,
      0, 0, Math.PI * 2
    );
    g.fill();
  }
  const tex = new THREE.CanvasTexture(cv);
  const mat = material.clone();
  mat.alphaMap = tex;
  mat.alphaTest = 0.5;
  return { mesh: new THREE.Mesh(geo, mat), off };
}

function radialTexture(stops, size = 256) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const g = cv.getContext('2d');
  const grd = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  for (const [o, c] of stops) grd.addColorStop(o, c);
  g.fillStyle = grd;
  g.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function orient(obj, at) {
  obj.position.copy(at.pos);
  obj.lookAt(at.pos.clone().add(at.normal));
}

export function createLumo(container, opts = {}) {
  const reduce = opts.reducedMotion ?? matchMedia('(prefers-reduced-motion: reduce)').matches;
  const coarse = matchMedia('(pointer: coarse)').matches;

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: !!opts.preserveDrawingBuffer });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setClearColor(0x000000, 0);
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const canvas = renderer.domElement;
  canvas.style.cssText = 'display:block;width:100%;height:100%;outline:none;cursor:grab';
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', opts.label || 'Lumo, búho robot 3D blanco perla con pantalla oscura en la cara, ojos de anillo naranja y patas naranjas');
  container.appendChild(canvas);

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.85;

  scene.add(new THREE.HemisphereLight(0xffffff, 0xd8cfe4, 0.55));
  const key = new THREE.DirectionalLight(0xfff0e4, 1.5);
  key.position.set(3, 5, 4);
  scene.add(key);
  const rim = new THREE.DirectionalLight(0xdfe4ff, 0.9);
  rim.position.set(-4, 3, -3);
  scene.add(rim);

  const C = { ...LUMO_COLORS, ...(opts.colors || {}) };
  const shell = new THREE.MeshPhysicalMaterial({
    color: C.shell, roughness: 0.46, clearcoat: 0.4, clearcoatRoughness: 0.32,
    sheen: 0.5, sheenColor: new THREE.Color('#FFE2CF'), sheenRoughness: 0.5,
    iridescence: 0.3, iridescenceIOR: 1.3, iridescenceThicknessRange: [100, 400]
  });
  const wingMat = shell.clone();
  wingMat.color.set(C.wing);
  const visorMat = new THREE.MeshPhysicalMaterial({ color: C.visor, roughness: 0.22, metalness: 0.1, clearcoat: 1, clearcoatRoughness: 0.14, envMapIntensity: 0.6 });
  const glowMat = new THREE.MeshStandardMaterial({ color: C.orange, emissive: '#FF4A00', emissiveIntensity: 0.6, roughness: 0.35, toneMapped: false });
  const softOrange = new THREE.MeshPhysicalMaterial({ color: C.orangeSoft, roughness: 0.5, clearcoat: 0.35, clearcoatRoughness: 0.3, sheen: 0.25, sheenColor: new THREE.Color('#FFB27A'), toneMapped: false });
  softOrange.color.multiplyScalar(0.82);
  const beakMat = softOrange.clone();
  beakMat.emissive = new THREE.Color(C.orange);
  beakMat.emissiveIntensity = 0.08;
  const bellyMat = new THREE.MeshPhysicalMaterial({ color: C.belly, roughness: 0.6, clearcoat: 0.2, sheen: 0.6, sheenColor: new THREE.Color('#FFFFFF') });
  const seamMat = new THREE.MeshStandardMaterial({ color: C.seam, roughness: 0.7 });
  const glowTex = radialTexture([[0, 'rgba(255,110,30,0.5)'], [0.4, 'rgba(255,90,10,0.22)'], [1, 'rgba(255,80,0,0)']]);
  const haloMat = new THREE.MeshBasicMaterial({ map: glowTex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });

  // Rig: todo lo que gira y flota
  const rig = new THREE.Group();
  scene.add(rig);
  const bodySpace = new THREE.Group();
  bodySpace.position.y = 0.16;
  bodySpace.scale.set(1, 1, ZS);
  rig.add(bodySpace);

  // Cuerpo
  const pts = [];
  for (let i = 0; i <= 96; i++) {
    const p = profileAt(i / 96 * Math.PI);
    pts.push(new THREE.Vector2(Math.max(p.r, 0.0001), p.y));
  }
  bodySpace.add(new THREE.Mesh(new THREE.LatheGeometry(pts, 128), shell));

  // Pantalla en forma de antifaz de búho
  const tEye = tAtY(1.52);
  const eyeCircles = [-0.36, 0.36].map((phi) => ({ phi, t: tEye, dphi: 0.49, dt: 0.374 }));
  const visor = makePatch({ circles: eyeCircles, phiMin: -0.95, phiMax: 0.95, tMin: tEye - 0.42, tMax: tEye + 0.42, base: 0.012, height: 0.06, material: visorMat });
  bodySpace.add(visor.mesh);

  // Ojos de anillo con pupilas que siguen el cursor
  const eyes = [];
  for (const c of eyeCircles) {
    const eye = new THREE.Group();
    orient(eye, pointOn(c.phi, c.t, 0.064));
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.165, 0.038, 24, 72), glowMat);
    const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.07, 32, 16), glowMat);
    pupil.scale.z = 0.5;
    pupil.position.z = 0.012;
    const halo = new THREE.Mesh(new THREE.PlaneGeometry(0.7, 0.7), haloMat);
    halo.position.z = 0.03;
    eye.add(halo, ring, pupil);
    bodySpace.add(eye);
    eyes.push({ group: eye, pupil });
  }

  // Pico
  const tBeak = tAtY(1.345);
  const beak = new THREE.Mesh(new THREE.SphereGeometry(0.075, 32, 16), beakMat);
  beak.scale.set(0.85, 1.2, 0.75);
  orient(beak, pointOn(0, tBeak, visor.off(0, tBeak) + 0.02));
  bodySpace.add(beak);

  // Luces en la frente
  const leds = [];
  for (const [phi, y] of [[-0.22, 2.02], [0, 2.06], [0.22, 2.02]]) {
    const led = new THREE.Mesh(new THREE.SphereGeometry(0.034, 20, 12), glowMat);
    orient(led, pointOn(phi, tAtY(y), 0.004));
    bodySpace.add(led);
    leds.push(led);
  }

  // Panza con plumas grabadas
  const tBelly = tAtY(0.72);
  const belly = makePatch({ circles: [{ phi: 0, t: tBelly, dphi: 0.6, dt: 0.47 }], phiMin: -0.7, phiMax: 0.7, tMin: tBelly - 0.5, tMax: tBelly + 0.5, base: 0.01, height: 0.05, material: bellyMat, nPhi: 110, nT: 90 });
  bodySpace.add(belly.mesh);
  for (const [tRow, half] of [[tBelly + 0.13, 0.3], [tBelly - 0.11, 0.24]]) {
    const ptsZ = [];
    const n = 5;
    for (let k = 0; k < n; k++) {
      const phi = -half + (2 * half) * k / (n - 1);
      const t = tRow + (k % 2 === 0 ? 0.045 : -0.045);
      ptsZ.push(pointOn(phi, t, belly.off(phi, t) + 0.006).pos);
    }
    const curve = new THREE.CatmullRomCurve3(ptsZ, false, 'catmullrom', 0.15);
    bodySpace.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 80, 0.017, 10, false), seamMat));
  }

  // Alas con franja de luz
  const wings = [];
  for (const side of [-1, 1]) {
    const pivot = new THREE.Group();
    pivot.position.set(side * 0.9, 1.5, 0.02);
    const wing = new THREE.Mesh(new THREE.SphereGeometry(0.5, 48, 32), wingMat);
    wing.scale.set(0.32, 1.15, 0.8);
    wing.position.set(side * 0.1, -0.52, 0);
    const stripe = new THREE.Mesh(new THREE.CapsuleGeometry(0.034, 0.46, 8, 16), glowMat);
    stripe.position.set(side * 0.255, -0.5, 0.12);
    stripe.rotation.z = side * -0.05;
    pivot.add(wing, stripe);
    pivot.rotation.z = side * 0.12;
    rig.add(pivot);
    wings.push({ pivot, side });
  }

  // Patas naranjas
  for (const side of [-1, 1]) {
    const foot = new THREE.Group();
    foot.position.set(side * 0.33, 0.1, 0.3);
    foot.rotation.y = side * 0.18;
    const base = new THREE.Mesh(new THREE.SphereGeometry(0.2, 32, 16), softOrange);
    base.scale.set(1.05, 0.5, 1.1);
    foot.add(base);
    for (const tx of [-0.12, 0, 0.12]) {
      const toe = new THREE.Mesh(new THREE.SphereGeometry(0.085, 24, 12), softOrange);
      toe.position.set(tx, -0.005, 0.19);
      toe.scale.set(1, 0.85, 1.15);
      foot.add(toe);
    }
    rig.add(foot);
  }

  // Sombra suave en el piso
  const sh = opts.shadowRGB || '40,30,60';
  const shadowMat = new THREE.MeshBasicMaterial({
    map: radialTexture([[0, `rgba(${sh},0.32)`], [0.5, `rgba(${sh},0.12)`], [1, `rgba(${sh},0)`]]),
    transparent: true, depthWrite: false, toneMapped: false
  });
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(2.9, 2.9), shadowMat);
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.002;
  scene.add(shadow);

  // Cámara y controles
  // 'tight': el búho (con aire arriba para el salto) llena el alto del lienzo.
  // HEADROOM es la fracción superior que queda libre: el hero la usa para
  // calcular cuánto se encima la cabeza sobre el titular.
  const tight = opts.framing === 'tight';
  const Y_MIN = -0.24, Y_MAX = 2.88, HALF_W = 1.34;
  const HEADROOM = tight ? 0.14 : 0.2;
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 100);
  const target = new THREE.Vector3(0, tight ? (Y_MIN + Y_MAX) / 2 : 1.25, 0);
  camera.position.set(0, tight ? target.y + 0.22 : 1.7, 6.6);
  const controls = new OrbitControls(camera, canvas);
  controls.target.copy(target);
  controls.enableZoom = false;
  controls.enablePan = false;
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.minPolarAngle = 1.1;
  controls.maxPolarAngle = 1.72;
  controls.autoRotateSpeed = 1.4;
  if (coarse) {
    controls.enabled = false;
    canvas.style.touchAction = 'pan-y';
  }
  controls.update();

  function fit() {
    const w = container.clientWidth || 1, h = container.clientHeight || 1;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    const tan = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const d = tight
      ? Math.max((Y_MAX - Y_MIN) / 2 / tan, HALF_W / (tan * camera.aspect))
      : Math.max(6.4, 6.2 / camera.aspect);
    const dir = camera.position.clone().sub(controls.target).normalize();
    camera.position.copy(controls.target).addScaledVector(dir, d);
    camera.updateProjectionMatrix();
    controls.update();
  }
  fit();
  controls.saveState();
  const ro = new ResizeObserver(fit);
  ro.observe(container);

  // Mirada que sigue al cursor
  const ndc = new THREE.Vector2();
  let lastMove = -1e9;
  const ray = new THREE.Raycaster();
  const look = { yaw: 0, pitch: 0 };
  const gaze = new THREE.Vector2();
  function onMove(e) {
    const r = canvas.getBoundingClientRect();
    if (!r.width) return;
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -(((e.clientY - r.top) / r.height) * 2 - 1));
    ndc.clampScalar(-1.6, 1.6);
    lastMove = performance.now();
  }
  window.addEventListener('pointermove', onMove, { passive: true });

  // Toque o clic corto: saluda
  let down = null;
  canvas.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY, t: performance.now() }; onMove(e); canvas.style.cursor = 'grabbing'; });
  canvas.addEventListener('pointerup', (e) => {
    canvas.style.cursor = 'grab';
    if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 6 && performance.now() - down.t < 450) wave();
    down = null;
  });

  let hopStart = -1e9, pulseStart = -1e9;
  function wave() {
    const now = performance.now();
    pulseStart = now;
    if (!reduce) hopStart = now;
  }

  let blinkAt = performance.now() + 2500;
  const clock = new THREE.Clock();
  const headPos = new THREE.Vector3();
  const tmp = new THREE.Vector3();
  let running = false, raf = 0, visible = true;

  function frame() {
    raf = 0;
    if (!running) return;
    const now = performance.now();
    const t = clock.getElapsedTime();

    // flotar y saltar
    let lift = reduce ? 0 : Math.sin(t * 1.6) * 0.045;
    const hp = (now - hopStart) / 750;
    let flap = 0;
    if (hp >= 0 && hp < 1) {
      lift += Math.sin(Math.PI * hp) * 0.38;
      flap = Math.sin(hp * Math.PI * 6) * 0.55 * (1 - hp);
    }
    rig.position.y = lift;
    shadow.scale.setScalar(1 - lift * 0.6);
    shadowMat.opacity = 1 - lift * 1.2;

    // alas
    const sway = reduce ? 0 : Math.sin(t * 1.6 + 0.6) * 0.035;
    for (const w of wings) w.pivot.rotation.z = w.side * (0.12 + sway + Math.max(0, flap));

    // mirar
    rig.localToWorld(headPos.set(0, 1.55, 0));
    let yawT = 0, pitchT = 0;
    if (now - lastMove < 2500) {
      ray.setFromCamera(ndc, camera);
      const dist = camera.position.distanceTo(headPos) - 1.6;
      ray.ray.at(dist, tmp);
      tmp.sub(headPos);
      yawT = Math.atan2(tmp.x, tmp.z);
      pitchT = -Math.atan2(tmp.y, Math.hypot(tmp.x, tmp.z));
    } else {
      tmp.copy(camera.position).sub(headPos);
      yawT = Math.atan2(tmp.x, tmp.z) * 0.15;
      pitchT = 0;
    }
    yawT = THREE.MathUtils.clamp(yawT, -0.7, 0.7);
    pitchT = THREE.MathUtils.clamp(pitchT, -0.3, 0.3);
    const k = reduce ? 0.2 : 0.08;
    look.yaw += (yawT - look.yaw) * k;
    look.pitch += (pitchT - look.pitch) * k;
    rig.rotation.set(look.pitch * 0.6, look.yaw, 0, 'YXZ');

    // pupilas
    const gx = THREE.MathUtils.clamp((yawT - look.yaw) * 0.5 + (now - lastMove < 2500 ? ndc.x * 0.04 : 0), -0.055, 0.055);
    const gy = THREE.MathUtils.clamp((now - lastMove < 2500 ? ndc.y * 0.035 : 0) - (pitchT - look.pitch) * 0.3, -0.05, 0.05);
    gaze.x += (gx - gaze.x) * 0.2;
    gaze.y += (gy - gaze.y) * 0.2;

    // parpadeo y brillo
    let eyeY = 1;
    if (!reduce) {
      if (now > blinkAt) {
        const bp = (now - blinkAt) / 160;
        eyeY = bp < 1 ? 1 - Math.sin(Math.PI * bp) * 0.88 : 1;
        if (bp >= 1) blinkAt = now + 2600 + Math.random() * 2600;
      }
      if (hp >= 0 && hp < 1) eyeY = Math.min(eyeY, 1 - Math.sin(Math.PI * hp) * 0.45);
    }
    const pp = (now - pulseStart) / 900;
    glowMat.emissiveIntensity = 0.6 + (pp >= 0 && pp < 1 ? Math.sin(Math.PI * pp) * 1.2 : 0);
    for (const e of eyes) {
      e.group.scale.y = eyeY;
      e.pupil.position.x = gaze.x;
      e.pupil.position.y = gaze.y;
    }

    controls.update();
    renderer.render(scene, camera);
    raf = requestAnimationFrame(frame);
  }

  function start() {
    if (running || !visible || document.hidden) return;
    running = true;
    raf = requestAnimationFrame(frame);
  }
  function stop() {
    running = false;
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
  }
  const io = new IntersectionObserver((en) => { visible = en[0].isIntersecting; visible ? start() : stop(); });
  io.observe(container);
  const onVis = () => (document.hidden ? stop() : start());
  document.addEventListener('visibilitychange', onVis);
  renderer.render(scene, camera);
  start();

  return {
    headroom: HEADROOM,
    wave,
    setAutoRotate(on) { controls.autoRotate = !!on; },
    reset() { controls.reset(); fit(); look.yaw = 0; look.pitch = 0; },
    renderOnce() { controls.update(); renderer.render(scene, camera); },
    get canvas() { return canvas; },
    dispose() {
      stop();
      io.disconnect();
      ro.disconnect();
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('pointermove', onMove);
      controls.dispose();
      renderer.dispose();
      canvas.remove();
    }
  };
}
