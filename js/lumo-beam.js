// ============================================================
// joan — Haz de luz de Lumo (WebGL / Three.js)
// Canvas propio, fijo y a pantalla completa, con cámara ortográfica en PÍXELES
// (así origen y destino van en coordenadas de viewport). Dibuja un haz
// volumétrico aditivo con turbulencia (ruido fbm), una onda de choque y chispas
// GPU en el impacto, y aplica BLOOM real (EffectComposer + UnrealBloomPass).
//
// Mezcla con la página vía CSS `mix-blend-mode: screen`: el fondo negro del
// render queda invisible (screen con negro = sin cambio) y solo la luz se suma.
// Así se evita el clásico problema de UnrealBloomPass con fondos transparentes.
//
// El stage se crea perezosamente (primer disparo) y solo renderiza mientras hay
// algún disparo vivo; en reposo no consume GPU. Reutilizable: `fire()` acepta
// cualquier origen/destino en píxeles, no está atado al hero.
// ============================================================

import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

// Tiempos (ms). impactMs = CHARGE + TRAVEL (lo que el scroll espera).
const CHARGE = 90;     // carga antes de que el haz salga (Lumo flarea los ojos)
const TRAVEL = 165;    // viaje del frente del haz hasta el botón
const BEAM_FADE = 220; // desvanecido del haz tras el impacto
const RING = 440;      // onda de choque
const SPARKS = 640;    // chispas
const FLASH = 280;     // destello de impacto
const MUZZLE = 190;    // fogonazo en la boca/cabeza
export const IMPACT_MS = CHARGE + TRAVEL;

const coarse = matchMedia('(pointer: coarse)').matches;

// ---- GLSL compartido ------------------------------------------------------
const NOISE = `
  float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453); }
  float vnoise(vec2 p){
    vec2 i=floor(p), f=fract(p);
    vec2 u=f*f*(3.0-2.0*f);
    return mix(mix(hash(i),hash(i+vec2(1.0,0.0)),u.x),
               mix(hash(i+vec2(0.0,1.0)),hash(i+vec2(1.0,1.0)),u.x),u.y);
  }
  float fbm(vec2 p){ float a=0.0,w=0.5; for(int i=0;i<4;i++){ a+=w*vnoise(p); p*=2.0; w*=0.5; } return a; }
`;
const QUAD_VERT = `
  varying vec2 vUv;
  void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }
`;

// Haz: perfil fino a lo ancho + glow, frente que viaja con cola, y turbulencia.
const BEAM_FRAG = `
  precision highp float;
  varying vec2 vUv;
  uniform float uProgress, uTime, uFade;
  uniform vec3 uColorCore, uColorEdge;
  ${NOISE}
  void main(){
    float along = vUv.x;
    float d = abs(vUv.y - 0.5) * 2.0;
    float dist = uProgress - along;
    if (dist < 0.0) discard;
    float bolt = exp(-dist*dist*55.0);
    float tail = clamp(1.0 - dist*1.35, 0.0, 1.0);
    float envA = max(bolt, tail*0.55);
    float core = exp(-d*d*16.0);
    float glow = pow(1.0 - d, 2.2);
    float n = fbm(vec2(along*9.0 - uTime*3.2, vUv.y*5.0 + uTime*0.6));
    float turb = 0.6 + 0.75*n;
    float I = (core*1.3 + glow*0.7) * turb * envA * uFade;
    vec3 col = mix(uColorEdge, uColorCore, clamp(core*1.2, 0.0, 1.0));
    col += uColorCore * bolt * 0.8;
    gl_FragColor = vec4(col * I * 2.3, 1.0);
  }
`;

const RING_FRAG = `
  precision highp float;
  varying vec2 vUv;
  uniform float uT;
  uniform vec3 uColor;
  void main(){
    float r = length(vUv - 0.5) * 2.0;
    float rad = mix(0.06, 1.0, uT);
    float thick = mix(0.16, 0.015, uT);
    float ring = smoothstep(thick, 0.0, abs(r - rad));
    gl_FragColor = vec4(uColor * ring * (1.0 - uT) * 3.0, 1.0);
  }
`;

const FLASH_FRAG = `
  precision highp float;
  varying vec2 vUv;
  uniform float uI;
  uniform vec3 uColor;
  void main(){
    float r = length(vUv - 0.5) * 2.0;
    float g = exp(-r*r*5.0);
    gl_FragColor = vec4(mix(uColor, vec3(1.0), g*g) * g * uI * 3.2, 1.0);
  }
`;

const SPARK_VERT = `
  attribute vec2 aVel;
  attribute float aSeed;
  uniform float uT, uPx;
  varying float vA;
  void main(){
    float tt = uT * 0.64;
    vec2 g = vec2(0.0, 900.0);
    vec2 pos = position.xy + aVel*tt + 0.5*g*tt*tt;
    vA = clamp(1.0 - uT, 0.0, 1.0);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 0.0, 1.0);
    gl_PointSize = (1.2 + aSeed*2.6) * (1.0 - uT*0.6) * uPx * 2.0;
  }
`;
const SPARK_FRAG = `
  precision highp float;
  varying float vA;
  uniform vec3 uColor;
  void main(){
    float r = length(gl_PointCoord - 0.5) * 2.0;
    float g = smoothstep(1.0, 0.0, r);
    gl_FragColor = vec4(uColor * g * vA * 3.0, 1.0);
  }
`;

// Aditivo puro (sumar rgb, ignorar alpha): el fondo negro + luz = luz.
function additive(material) {
  material.transparent = true;
  material.depthTest = false;
  material.depthWrite = false;
  material.blending = THREE.CustomBlending;
  material.blendEquation = THREE.AddEquation;
  material.blendSrc = THREE.OneFactor;
  material.blendDst = THREE.OneFactor;
  material.side = THREE.DoubleSide;
  return material;
}

// ---- Stage (singleton perezoso) ------------------------------------------
let renderer, scene, camera, composer, bloom, canvas;
let ok = null;            // null = sin intentar, true/false = resultado
const shots = [];
let raf = 0;

function sizeAll() {
  const w = window.innerWidth, h = window.innerHeight;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  renderer.setPixelRatio(dpr);
  renderer.setSize(w, h, false);
  camera.right = w;
  camera.bottom = h;
  camera.updateProjectionMatrix();
  composer.setPixelRatio(dpr);
  composer.setSize(w, h);
}

function ensure() {
  if (ok !== null) return ok;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    renderer.setClearColor(0x000000, 1);
    renderer.toneMapping = THREE.NoToneMapping;
    canvas = renderer.domElement;
    canvas.className = 'lumo-beam-gl';
    document.body.appendChild(canvas);

    scene = new THREE.Scene();
    // Ortográfica en píxeles de viewport, y hacia abajo (top=0, bottom=h).
    const w = window.innerWidth, h = window.innerHeight;
    camera = new THREE.OrthographicCamera(0, w, 0, h, -1000, 1000);

    composer = new EffectComposer(renderer);
    composer.addPass(new RenderPass(scene, camera));
    bloom = new UnrealBloomPass(new THREE.Vector2(w, h),
      coarse ? 0.8 : 1.15,   // strength
      0.55,                  // radius
      0.15);                 // threshold
    composer.addPass(bloom);
    composer.addPass(new OutputPass());

    sizeAll();
    window.addEventListener('resize', sizeAll, { passive: true });
    ok = true;
  } catch (e) {
    ok = false;
  }
  return ok;
}

function loop() {
  raf = 0;
  const now = performance.now();
  for (let i = shots.length - 1; i >= 0; i--) {
    if (!shots[i].update(now)) {
      scene.remove(shots[i].group);
      shots[i].dispose();
      shots.splice(i, 1);
    }
  }
  composer.render();          // si no queda nada, renderea un cuadro negro (limpio)
  if (shots.length) raf = requestAnimationFrame(loop);
}

// ---- Un disparo -----------------------------------------------------------
function makeShot(O, T, colorCore, colorEdge, impact) {
  const group = new THREE.Group();
  const t0 = performance.now();
  const dx = T.x - O.x, dy = T.y - O.y;
  const len = Math.hypot(dx, dy) || 1;
  const ang = Math.atan2(dy, dx);
  const dpr = Math.min(window.devicePixelRatio || 1, 2);

  // Haz: plano unitario escalado a (largo × ancho) y rotado a la dirección.
  const beamMat = additive(new THREE.ShaderMaterial({
    vertexShader: QUAD_VERT, fragmentShader: BEAM_FRAG,
    uniforms: {
      uProgress: { value: 0 }, uTime: { value: 0 }, uFade: { value: 1 },
      uColorCore: { value: colorCore }, uColorEdge: { value: colorEdge }
    }
  }));
  const beam = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), beamMat);
  beam.position.set((O.x + T.x) / 2, (O.y + T.y) / 2, 0);
  beam.rotation.z = ang;
  beam.scale.set(len, coarse ? 28 : 34, 1);   // delgado: sale de un LED pequeño
  group.add(beam);

  // Fogonazo en la cabeza y destello en el impacto.
  const flashMat = (extra) => additive(new THREE.ShaderMaterial({
    vertexShader: QUAD_VERT, fragmentShader: FLASH_FRAG,
    uniforms: { uI: { value: 0 }, uColor: { value: extra } }
  }));
  const muzzleMat = flashMat(colorEdge);
  const muzzle = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), muzzleMat);
  muzzle.position.set(O.x, O.y, 0); muzzle.scale.set(88, 88, 1);   // acorde al LED de la frente
  group.add(muzzle);

  // Impacto (solo si el haz choca con un elemento): destello, onda y chispas.
  // Sin impacto el disparo sigue de largo y nada estalla.
  let flashM = null, ringMat = null, ring = null, sparkMat = null, sparks = null;
  if (impact) {
    flashM = flashMat(colorCore);
    const flash = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), flashM);
    flash.position.set(T.x, T.y, 0); flash.scale.set(200, 200, 1);
    group.add(flash);

    // Onda de choque.
    ringMat = additive(new THREE.ShaderMaterial({
      vertexShader: QUAD_VERT, fragmentShader: RING_FRAG,
      uniforms: { uT: { value: 0 }, uColor: { value: colorEdge } }
    }));
    ring = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), ringMat);
    ring.position.set(T.x, T.y, 0); ring.scale.set(360, 360, 1);
    group.add(ring);

    // Chispas GPU.
    const N = coarse ? 26 : 48;
    const pos = new Float32Array(N * 3);
    const vel = new Float32Array(N * 2);
    const seed = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 240 + Math.random() * 520;      // px/s
      vel[i * 2] = Math.cos(a) * sp;
      vel[i * 2 + 1] = Math.sin(a) * sp - 180;    // sesgo hacia arriba al salir
      seed[i] = Math.random();
    }
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    sg.setAttribute('aVel', new THREE.BufferAttribute(vel, 2));
    sg.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
    sparkMat = additive(new THREE.ShaderMaterial({
      vertexShader: SPARK_VERT, fragmentShader: SPARK_FRAG,
      uniforms: { uT: { value: 0 }, uPx: { value: dpr }, uColor: { value: colorCore } }
    }));
    sparks = new THREE.Points(sg, sparkMat);
    sparks.position.set(T.x, T.y, 0);
    group.add(sparks);
  }

  const END = IMPACT_MS + (impact ? Math.max(BEAM_FADE, RING, SPARKS) : BEAM_FADE);
  function update(now) {
    const e = now - t0;
    if (e >= END) return false;
    beamMat.uniforms.uTime.value = e / 1000;
    // Haz: aparece al terminar la carga, viaja, y se desvanece tras el impacto.
    if (e < CHARGE) { beamMat.uniforms.uFade.value = 0; }
    else if (e < IMPACT_MS) {
      beamMat.uniforms.uProgress.value = (e - CHARGE) / TRAVEL;
      beamMat.uniforms.uFade.value = 1;
    } else {
      beamMat.uniforms.uProgress.value = 1;
      beamMat.uniforms.uFade.value = Math.max(0, 1 - (e - IMPACT_MS) / BEAM_FADE);
    }
    // Fogonazo de salida.
    muzzleMat.uniforms.uI.value = e < MUZZLE ? Math.sin(Math.PI * e / MUZZLE) : 0;
    // Impacto (destello, onda y chispas) solo si el haz choca con un elemento.
    if (impact) {
      const ie = e - IMPACT_MS;
      flashM.uniforms.uI.value = ie >= 0 && ie < FLASH ? Math.pow(1 - ie / FLASH, 2) : 0;
      ringMat.uniforms.uT.value = ie >= 0 ? Math.min(1, ie / RING) : 0;
      ring.visible = ie >= 0 && ie < RING;
      sparkMat.uniforms.uT.value = ie >= 0 ? Math.min(1, ie / SPARKS) : 0;
      sparks.visible = ie >= 0 && ie < SPARKS;
    }
    return true;
  }
  function dispose() {
    group.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) o.material.dispose();
    });
  }
  return { group, update, dispose };
}

// Punto donde el rayo O→T sale del viewport (para los disparos sin impacto,
// que no chocan con nada y siguen de largo hasta perderse fuera de pantalla).
function exitPoint(O, T) {
  const w = window.innerWidth, h = window.innerHeight;
  const dx = T.x - O.x, dy = T.y - O.y;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len, uy = dy / len;
  let tMax = Infinity;
  if (ux > 1e-4) tMax = Math.min(tMax, (w - O.x) / ux);
  else if (ux < -1e-4) tMax = Math.min(tMax, (0 - O.x) / ux);
  if (uy > 1e-4) tMax = Math.min(tMax, (h - O.y) / uy);
  else if (uy < -1e-4) tMax = Math.min(tMax, (0 - O.y) / uy);
  if (!isFinite(tMax) || tMax < len) tMax = len;   // origen fuera de cuadro: cae al punto del clic
  const d = tMax + 120;                            // un poco más allá del borde
  return { x: O.x + ux * d, y: O.y + uy * d };
}

// ---- API ------------------------------------------------------------------
export function fire(O, T, opts = {}) {
  if (!ensure()) return 0;
  const core = new THREE.Color(opts.colorCore || '#ffffff');
  const edge = new THREE.Color(opts.colorEdge || '#ff7a45');
  const impact = opts.impact !== false;
  const end = impact ? T : exitPoint(O, T);
  const shot = makeShot(O, end, core, edge, impact);
  scene.add(shot.group);
  shots.push(shot);
  if (!raf) raf = requestAnimationFrame(loop);
  return IMPACT_MS;
}

// Nota: el estado agresivo de Lumo ya NO usa un aura de rayos aquí; su look es un
// contraluz dramático resuelto en el propio modelo (js/lumo.js). Este módulo solo
// dibuja el haz transitorio de fire().
