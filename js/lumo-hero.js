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
  const padB = parseFloat(cs.paddingBottom) || 0;
  const padX = parseFloat(cs.paddingLeft) || 0;
  const fs = parseFloat(getComputedStyle(title).fontSize) || 40;
  const headroom = lumo ? lumo.headroom : 0.14;

  const titleBottom = stage.offsetTop + title.offsetTop + title.offsetHeight;
  const stacked = STACK.matches;
  // Escritorio: el búho baja hasta el borde del hero, entre la descripción
  // y los enlaces. Apilado: se para sobre el filete inferior.
  const bottom = stacked ? foot.offsetTop + 12 : hh - padB * 0.5;
  // La cabeza (top + headroom·alto) apenas roza el titular: el borde de la
  // caja del H1 ya trae ~0.2em de interlineado bajo "necesita."
  const overlap = fs * 0.12;
  let top = (titleBottom - overlap - headroom * bottom) / (1 - headroom);
  let h = Math.max(220, bottom - top);
  top = bottom - h;
  const maxW = stacked ? hw - padX * 2 : hw * 0.4;
  const w = Math.min(h * 0.96, maxW);

  box.style.top = top + 'px';
  box.style.height = h + 'px';
  box.style.width = w + 'px';
  hero.style.setProperty('--lumo-w', Math.round(w) + 'px');
}

function webglOk() {
  try {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') || c.getContext('webgl'));
  } catch (e) {
    return false;
  }
}

async function mount() {
  if (!hero || !box || !slot) return;
  if (!webglOk()) { box.hidden = true; return; }
  try {
    const { createLumo } = await import('lumo');
    const accent = cssVar('--accent', '#e5541f');
    lumo = createLumo(slot, {
      framing: 'tight',
      colors: { orange: accent, orangeSoft: cssVar('--accent-soft', '#ff7a45') },
      shadowRGB: '60,40,20',
      label: 'Lumo, la mascota de joan: un búho robot 3D que te sigue con la mirada'
    });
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

  // Three.js pesa: se carga cuando la página ya pintó, sin competir con el preloader
  const start = () => (window.requestIdleCallback
    ? requestIdleCallback(mount, { timeout: 1500 })
    : setTimeout(mount, 300));
  if (document.readyState === 'complete') start();
  else window.addEventListener('load', start, { once: true });
}
