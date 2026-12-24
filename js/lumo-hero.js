/* ============================================================
   joan — Lumo en el hero
   Monta el búho 3D (js/lumo.js) centrado al pie del hero, con la
   cabeza un poco encimada sobre la promesa (H1).
   Three.js y lumo.js llegan por el import map de index.html, así el
   ?v= del deploy también versiona lumo.js.
   Si no hay WebGL o falla la carga, la capa se oculta y el hero
   queda como texto, sin huecos.
   ============================================================ */
const ref = (name) => document.querySelector('[data-ref="' + name + '"]');

const hero = ref('hero');
const box = ref('lumo');        // capa posicionada (main.js le aplica el parallax)
const slot = ref('lumoSlot');   // recibe el canvas; entra con el resto del hero
const stage = ref('wordmark');
const foot = ref('heroFoot');
const title = hero && hero.querySelector('.hero-title');

// Mismo corte que css/styles.css: hero apilado en pantallas angostas o verticales
const STACK = window.matchMedia('(max-width: 900px), (orientation: portrait)');
const REDUCED = window.matchMedia('(prefers-reduced-motion: reduce)');

let lumo = null;

function cssVar(name, fallback) {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}

/* Medidas con offsetTop (no con getBoundingClientRect) para que el
   parallax del scroll y la entrada del hero no muevan el cálculo. */
function layout() {
  if (!hero || !box || !stage || !foot || !title) return;
  const hh = hero.offsetHeight;
  const hw = hero.clientWidth;
  const cs = getComputedStyle(hero);
  const padX = parseFloat(cs.paddingLeft) || 0;
  const fs = parseFloat(getComputedStyle(title).fontSize) || 40;
  const headroom = lumo ? lumo.headroom : 0.14;

  const titleBottom = stage.offsetTop + title.offsetTop + title.offsetHeight;
  const stacked = STACK.matches;
  // La cabeza (top + headroom·alto) apenas roza el titular: el borde de la
  // caja del H1 ya trae ~0.2em de interlineado bajo "necesita."
  const overlap = fs * 0.12;
  let top, h, w;

  if (stacked) {
    // Apilado (móvil/vertical): el búho se para completo sobre el filete
    // inferior, entre la promesa y el pie. Aquí NO se recorta.
    const bottom = foot.offsetTop + 12;
    top = (titleBottom - overlap - headroom * bottom) / (1 - headroom);
    h = Math.max(220, bottom - top);
    top = bottom - h;
    w = Math.min(h * 0.96, hw - padX * 2);
  } else {
    // Escritorio: posición y escala originales del búho.
    const BLEED = 0.25;
    const WIDTH = 0.576;
    const HEIGHT = 0.936;
    w = Math.min(hw * WIDTH, hh * HEIGHT);
    h = w / 0.96;
    top = hh * (1 + BLEED) - h;
    // Seguridad: la cabeza no debe subir por encima del titular (como mucho lo besa).
    const headMax = titleBottom - overlap;
    if (top + headroom * h < headMax) top = headMax - headroom * h;
  }

  box.style.top = top + 'px';
  box.style.height = h + 'px';
  box.style.width = w + 'px';
  // Columna central reservada en el pie (.hero-foot). En escritorio el búho se
  // sale por abajo y a la altura del pie solo pasan sus patas (angostas): basta
  // reservar la franja central para no aplastar la descripción ni los botones.
  const lane = stacked ? w : w * 0.56;
  hero.style.setProperty('--lumo-w', Math.round(lane) + 'px');
}

function webglOk() {
  try {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') || c.getContext('webgl'));
  } catch (e) {
    return false;
  }
}

/* Haz de luz WebGL: Lumo dispara un haz volumétrico (js/lumo-beam.js, Three.js)
   desde su cabeza hacia un destino, que puede ser un elemento (se apunta a su
   centro) o un punto {x,y} en píxeles (un click libre dentro de la escena). Aquí
   se calculan origen (cabeza de Lumo) y destino y se delega el render al stage
   superpuesto. Devuelve los ms hasta el impacto (0 si no dispara), que main.js usa
   para esperar el scroll de "Ver soluciones". Se desactiva con reduced-motion, sin
   WebGL (Lumo oculto), o si Lumo no está a la vista. */
const BEAM_CHARGE = 90;   // sincronizado con CHARGE de js/lumo-beam.js
const BEAM_IMPACT = 255;  // sincronizado con CHARGE + TRAVEL de js/lumo-beam.js
let beamMod = null, beamLoading = null;
function loadBeam() {
  if (beamMod) return Promise.resolve(beamMod);
  if (!beamLoading) beamLoading = import('lumo-beam').then((m) => (beamMod = m));
  return beamLoading;
}
function fireBeam(at, impact = true) {
  if (!box || box.hidden || !at || REDUCED.matches) return 0;
  const b = box.getBoundingClientRect();
  if (b.bottom <= 0 || b.top >= window.innerHeight) return 0; // Lumo fuera de cuadro
  // Destino: el centro de un elemento, o un punto {x,y} de un click libre.
  let T;
  if (typeof at.getBoundingClientRect === 'function') {
    const r = at.getBoundingClientRect();
    T = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  } else {
    T = { x: at.x, y: at.y };
  }
  // Origen: el LED central de la frente de Lumo; si no, cabeza o estimación por el box.
  let O;
  if (lumo && lumo.foreheadScreenPoint) O = lumo.foreheadScreenPoint();
  else if (lumo && lumo.headScreenPoint) O = lumo.headScreenPoint();
  else {
    const headroom = lumo ? lumo.headroom : 0.14;
    O = { x: b.left + b.width / 2, y: b.top + b.height * (headroom + 0.12) };
  }
  // Color del haz: azul vivo en el núcleo → acento (color de los ojos) en el borde.
  const opts = {
    colorCore: '#4ea2ff',
    colorEdge: cssVar('--accent', '#165fcd'),
    impact
  };
  if (lumo && lumo.charge) lumo.charge(BEAM_CHARGE);   // ojos flarean + leve retroceso
  loadBeam().then((m) => m.fire(O, T, opts)).catch(() => {});
  return BEAM_IMPACT;
}
// main.js (handler de anclas con Lenis) lo usa para disparar el haz y esperar el
// scroll hasta el impacto.
window.__lumoFireBeam = fireBeam;

// Estado agresivo: el look (contraluz dramático que recorta la silueta) lo resuelve
// el propio modelo en js/lumo.js, animado por su estado interno al emitir 'lumo:aggro'.
// Aquí ya no hace falta encender nada en el overlay.

async function mount() {
  if (!hero || !box || !slot) return;
  if (!webglOk()) { box.hidden = true; return; }
  try {
    const { createLumo } = await import('lumo');
    const accent = cssVar('--accent', '#165fcd');
    lumo = createLumo(slot, {
      framing: 'tight',
      colors: { orange: accent, orangeSoft: cssVar('--accent-soft', '#afcbf2') },
      shadowRGB: '30,55,100',
      label: 'Lumo, la mascota de joan: un búho robot 3D que te sigue con la mirada'
    });
    lumo.setTheme(document.documentElement.dataset.theme);
    const themeObserver = new MutationObserver(() => {
      lumo && lumo.setTheme(document.documentElement.dataset.theme);
    });
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    hero.classList.add('has-lumo');
    layout();
  } catch (e) {
    box.hidden = true;
  }
}

if (hero && box) {
  layout();
  new ResizeObserver(layout).observe(hero);
  if (STACK.addEventListener) STACK.addEventListener('change', layout);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(layout);

  // Precalienta el módulo WebGL al primer hover sobre los botones, para que el
  // primer disparo no espere a la descarga (el contexto GL se crea al disparar).
  const ctas = document.querySelector('.hero-ctas');
  if (ctas) ctas.addEventListener('pointerenter', () => { if (!REDUCED.matches) loadBeam(); }, { once: true });

  // Lumo dispara a donde hagas click dentro de la escena (el hero). El overlay es
  // pointer-events:none, así que no estorba enlaces ni botones. Si el click cae
  // sobre un elemento accionable, el haz ESTALLA ahí; si cae en vacío, el disparo
  // sigue su trayectoria y se va de la pantalla sin estallar.
  // Excepciones: el propio búho (ahí saluda), "Ver soluciones" (lo coordina
  // main.js con el scroll) y la barra de navegación.
  const ACTIONABLE = 'a[href], button, [role="button"], [data-cta], input, select, textarea, label, summary, [onclick]';
  let lastFire = 0;
  document.addEventListener('click', (e) => {
    if (e.detail === 0 || REDUCED.matches || !box || box.hidden) return; // teclado / sin Lumo
    const el = e.target;
    if (el.closest && (el.closest('[data-ref="lumo"]') ||
        el.closest('a.cta-fab[href^="#"]') || el.closest('.nav, .nav-sheet'))) return;
    const hr = hero.getBoundingClientRect();
    if (e.clientY < hr.top || e.clientY > hr.bottom) return;   // click fuera de la escena
    const now = performance.now();
    if (now - lastFire < 70) return;                            // antirrebote
    lastFire = now;
    const impact = !!(el.closest && el.closest(ACTIONABLE));    // ¿choca con algo?
    fireBeam({ x: e.clientX, y: e.clientY }, impact);
  });

  // Three.js pesa: se carga cuando la página ya pintó, sin competir con el preloader
  const start = () => (window.requestIdleCallback
    ? requestIdleCallback(mount, { timeout: 1500 })
    : setTimeout(mount, 300));
  if (document.readyState === 'complete') start();
  else window.addEventListener('load', start, { once: true });
}
