/**
 * Lighting Studio — vocabulary, presets and validation.
 *
 * Everything here is plain data and math with no Three.js dependency, so the
 * MCP command layer, the skills catalog and tests can use it on hosts that
 * never load three. The Three-bound rig, preview and UI live in
 * lighting-studio.js, which re-exports all of this.
 */

// ─── Vocabulary ─────────────────────────────────────────────────────────────

export const ROLES = ['key', 'fill', 'rim'];
export const ROLE_LABELS = { key: 'Key', fill: 'Fill', rim: 'Rim' };
/** Handle colours on the dial and in the preview overlay. */
export const ROLE_COLORS = { key: '#ffcf70', fill: '#86c1ff', rim: '#f4f4f5' };

/** Elevation shortcuts under the dial. */
export const ELEVATION_PRESETS = [
  { id: 'low', label: 'Low', value: -15, tip: 'Below the subject — underlight' },
  { id: 'eye', label: 'Eye', value: 12,  tip: 'Roughly eye level' },
  { id: '45',  label: '45°', value: 45,  tip: 'The classic 45° high key' },
  { id: 'top', label: 'Top', value: 80,  tip: 'Almost directly overhead' },
];

/** Gel swatches. `color: null` means no gel — the colour comes from Kelvin. */
export const GELS = [
  { id: 'none',    label: 'No gel',  color: null },
  { id: 'cto',     label: 'CTO (warm)', color: '#ffb066' },
  { id: 'straw',   label: 'Straw',   color: '#ffe08a' },
  { id: 'ctb',     label: 'CTB (cool)', color: '#8fb8ff' },
  { id: 'cyan',    label: 'Cyan',    color: '#3fd9ff' },
  { id: 'green',   label: 'Green',   color: '#62ff8a' },
  { id: 'magenta', label: 'Magenta', color: '#ff4fd8' },
  { id: 'red',     label: 'Red',     color: '#ff4a4a' },
];

/** Projected patterns (cookies) a spot can carry. */
export const GOBOS = [
  { id: 'none',   label: 'None' },
  { id: 'louver', label: 'Louver' },
  { id: 'window', label: 'Window' },
  { id: 'dapple', label: 'Dapple' },
  { id: 'dots',   label: 'Dots' },
];

export const LIMITS = {
  azimuth:   { min: 0,    max: 359.9 },
  elevation: { min: -30,  max: 90 },
  intensity: { min: 0,    max: 12 },
  spread:    { min: 4,    max: 160 },
  softness:  { min: 0,    max: 1 },
  kelvin:    { min: 1800, max: 12000 },
  reach:     { min: 0.4,  max: 3 },
  ambient:   { min: 0,    max: 1.5 },
};

export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const DEG = Math.PI / 180;

/** Any angle → [0, 360). */
export function wrapDeg(d) {
  const r = d % 360;
  return r < 0 ? r + 360 : r;
}

/** Where a light sits around the subject, as a photographer would name it. */
export function azimuthZone(az, role) {
  const a = wrapDeg(az);
  const d = a > 180 ? 360 - a : a;           // 0 (front) … 180 (behind)
  if (d <= 22.5)  return 'Front';
  if (d <= 67.5)  return 'Front ¾';
  if (d <= 112.5) return 'Side';
  if (d <= 157.5) return 'Kicker';
  return role === 'rim' ? 'Back rim' : 'Back';
}

/** Which side of frame a light comes from. */
export function azimuthSide(az) {
  const a = wrapDeg(az);
  if (a < 8 || a > 352 || Math.abs(a - 180) < 8) return '';
  return a < 180 ? 'camera right' : 'camera left';
}

export function elevationZone(el) {
  if (el < 0)  return 'Low';
  if (el < 38) return 'Eye';
  if (el < 65) return 'High';
  return 'Top';
}

export function spreadZone(s) {
  if (s < 16) return 'Snoot';
  if (s < 40) return 'Spot';
  if (s < 80) return 'Flood';
  return 'Wash';
}

export function softnessZone(p) {
  if (p < 0.2)  return 'Hard';
  if (p < 0.55) return 'Medium';
  return 'Soft';
}

export function kelvinZone(k) {
  if (k < 2300) return 'Candle';
  if (k < 3600) return 'Tungsten';
  if (k < 4800) return 'Warm white';
  if (k < 6200) return 'Daylight';
  if (k < 8000) return 'Overcast';
  return 'Blue sky';
}

/**
 * Black-body colour for a temperature in Kelvin, as sRGB 0–1. Tanner Helland's
 * fit — accurate to a few percent across 1000–40000 K, which is far better than
 * the eye can tell on a key light.
 */
export function kelvinToRGB(kelvin) {
  const t = clamp(kelvin, 1000, 40000) / 100;
  let r, g, b;
  if (t <= 66) {
    r = 255;
    g = 99.4708025861 * Math.log(t) - 161.1195681661;
    b = t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
  } else {
    r = 329.698727446 * Math.pow(t - 60, -0.1332047592);
    g = 288.1221695283 * Math.pow(t - 60, -0.0755148492);
    b = 255;
  }
  return { r: clamp(r, 0, 255) / 255, g: clamp(g, 0, 255) / 255, b: clamp(b, 0, 255) / 255 };
}

export function kelvinToHex(kelvin) {
  const { r, g, b } = kelvinToRGB(kelvin);
  const h = (v) => Math.round(v * 255).toString(16).padStart(2, '0');
  return `#${h(r)}${h(g)}${h(b)}`;
}

/** The colour a light actually emits: its gel if it has one, else its Kelvin. */
export function lightColorHex(light) {
  return light?.gel || kelvinToHex(light?.kelvin ?? 5600);
}

/** "4:1", "1.5:1" — the key-to-fill lighting ratio. Null when it's meaningless. */
export function lightingRatio(state) {
  if (!state || state.count < 2) return null;
  const k = state.lights.key.intensity;
  const f = state.lights.fill.intensity;
  if (!(f > 0.001)) return k > 0 ? '∞:1' : null;
  const r = k / f;
  const s = r >= 10 ? r.toFixed(0) : r.toFixed(1).replace(/\.0$/, '');
  return `${s}:1`;
}

/** One-line description of a light: "Rim · 162° · Back rim". */
export function describeLight(role, light) {
  const az = Math.round(wrapDeg(light.azimuth));
  return `${ROLE_LABELS[role]} · ${az}° · ${azimuthZone(light.azimuth, role)}`;
}

// ─── Spherical placement ────────────────────────────────────────────────────
//
// `front` is the world-space heading (degrees, measured with atan2(x, z) around
// the subject) that counts as azimuth 0 — normally the camera's heading, so a
// light at 0° shines from behind the lens and 90° comes from camera right.

/** World position of a light from its angles. Plain {x,y,z} in and out. */
export function lightPosition({ azimuth, elevation, distance }, target = { x: 0, y: 0, z: 0 }, front = 0) {
  const phi = (front + azimuth) * DEG;
  const el = elevation * DEG;
  const horiz = Math.cos(el) * distance;
  return {
    x: target.x + Math.sin(phi) * horiz,
    y: target.y + Math.sin(el) * distance,
    z: target.z + Math.cos(phi) * horiz,
  };
}

/** Inverse of lightPosition — used when the user moves a rig light by hand. */
export function anglesFromPosition(pos, target = { x: 0, y: 0, z: 0 }, front = 0) {
  const dx = pos.x - target.x, dy = pos.y - target.y, dz = pos.z - target.z;
  const distance = Math.hypot(dx, dy, dz);
  if (distance < 1e-9) return { azimuth: 0, elevation: 0, distance: 0 };
  const elevation = Math.asin(clamp(dy / distance, -1, 1)) / DEG;
  const heading = Math.atan2(dx, dz) / DEG;
  return { azimuth: wrapDeg(heading - front), elevation, distance };
}

/** Heading (deg) of `from` as seen around `target` — what counts as "front". */
export function headingFrom(from, target) {
  return Math.atan2(from.x - target.x, from.z - target.z) / DEG;
}

// ─── Presets ────────────────────────────────────────────────────────────────
//
// Pure data. `count` is how many of key/fill/rim the setup uses; the others keep
// sensible values so raising the count later doesn't produce a 0-intensity
// light. Azimuth: 0 = from camera, positive = camera right, 180 = behind.

const L = (azimuth, elevation, intensity, spread, softness, kelvin = 5600, extra = {}) =>
  ({ azimuth, elevation, intensity, spread, softness, kelvin, ...extra });

export const PRESETS = [
  // ── Studio rigs ──
  {
    id: 'softbox', mode: 'studio', name: 'Softbox', subtitle: 'Feathered 45° wrap', tag: 'Soft',
    description: 'Large diffused key feathered across the subject from 45°, a soft fill opposite and a gentle rim — even, flattering falloff.',
    count: 3, ambient: 0.22, backdrop: '#2a2a2e',
    key: L(315, 40, 3.2, 90, 0.95), fill: L(45, 12, 1.1, 100, 1), rim: L(160, 32, 1.5, 50, 0.6, 6200),
  },
  {
    id: 'rembrandt', mode: 'studio', name: 'Rembrandt', subtitle: 'High 45° sculpted', tag: 'Sculpt',
    description: 'A high key from 45° that leaves a small triangle of light on the shadow side. Minimal fill keeps a sculpted, painterly falloff.',
    count: 2, ambient: 0.06, backdrop: '#1a1714',
    key: L(318, 48, 3.8, 45, 0.4, 4800), fill: L(50, 5, 0.45, 100, 1, 5200), rim: L(170, 30, 1.2, 40, 0.5),
  },
  {
    id: 'chiaroscuro', mode: 'studio', name: 'Chiaroscuro', subtitle: 'Snooted obsidian', tag: 'Contrast',
    description: 'One tightly snooted hard light against near-black. Deep shadows carry the form; only the planes that face the light survive.',
    count: 1, ambient: 0.015, backdrop: '#050505',
    key: L(285, 30, 5.5, 18, 0.12, 3800), fill: L(60, 5, 0.3, 90, 1), rim: L(170, 30, 1, 40, 0.5),
  },
  {
    id: 'rim-backlit', mode: 'studio', name: 'Rim backlit', subtitle: 'Twin edge halos', tag: 'Contour',
    description: 'Crisp rear edge-carving backlight separating the silhouette cleanly against a deep dark background.',
    count: 3, ambient: 0.03, backdrop: '#060608',
    key: L(150, 24, 4.2, 40, 0.5, 6500), fill: L(10, 0, 0.25, 100, 1), rim: L(210, 24, 4.2, 40, 0.5, 6500),
  },
  {
    id: 'ring-flash', mode: 'studio', name: 'Ring flash', subtitle: 'Coaxial halo shadow', tag: 'Beauty',
    description: 'An on-axis ring around the lens: flat, nearly shadowless front light with a thin even halo shadow behind the subject.',
    count: 2, ambient: 0.12, backdrop: '#2b2b30',
    key: L(0, 3, 3.2, 70, 0.3, 5800), fill: L(180, 55, 0.6, 70, 0.8), rim: L(180, 30, 1, 40, 0.5),
  },
  {
    id: 'high-key', mode: 'studio', name: 'High key', subtitle: 'White cyclorama', tag: 'Bright',
    description: 'Everything bright and low-contrast: big soft key and fill, a strong wash from behind and a white sweep. Commerce and catalogue light.',
    count: 3, ambient: 0.9, sky: '#ffffff', ground: '#e8e8e8', backdrop: '#f2f2f2',
    key: L(330, 30, 2.6, 110, 1), fill: L(30, 20, 2, 110, 1), rim: L(180, 50, 2.4, 120, 1),
  },
  {
    id: 'split-side', mode: 'studio', name: 'Split side', subtitle: '90° half-shadow', tag: 'Drama',
    description: 'A single light at exactly 90° splits the subject down the middle — one half lit, one half in shadow.',
    count: 1, ambient: 0.03, backdrop: '#0b0b0d',
    key: L(270, 8, 4.2, 50, 0.35), fill: L(60, 5, 0.3, 90, 1), rim: L(170, 30, 1, 40, 0.5),
  },
  {
    id: 'butterfly', mode: 'studio', name: 'Butterfly', subtitle: 'Overhead dish', tag: 'Glamour',
    description: 'A beauty dish high and straight on, with a reflector underneath to lift the shadows. Symmetric, glossy, glamorous.',
    count: 2, ambient: 0.1, backdrop: '#1d1d22',
    key: L(0, 58, 3.6, 55, 0.5, 5600), fill: L(0, -25, 0.8, 90, 1), rim: L(180, 30, 1, 40, 0.5),
  },
  {
    id: 'optical-snoot', mode: 'studio', name: 'Optical snoot', subtitle: 'Projected beam', tag: 'Effect',
    description: 'A focusing spot throws a hard-edged pool of light — the rest of the frame falls away to black.',
    count: 2, ambient: 0.02, backdrop: '#050506',
    key: L(300, 35, 7.5, 9, 0.05, 5000), fill: L(60, 10, 0.15, 100, 1), rim: L(170, 30, 1, 40, 0.5),
  },
  {
    id: 'strip-rim', mode: 'studio', name: 'Strip rim', subtitle: 'Specular ribbons', tag: 'Contour',
    description: 'Two narrow strip boxes behind either shoulder draw long specular ribbons down each edge, with a dim front fill.',
    count: 3, ambient: 0.04, backdrop: '#08080a',
    key: L(20, 15, 1, 70, 0.9), fill: L(125, 18, 3.2, 28, 0.2, 7000), rim: L(235, 18, 3.2, 28, 0.2, 7000),
  },
  {
    id: 'cross-gelled', mode: 'studio', name: 'Cross-gelled', subtitle: 'Cool + warm kick', tag: 'Color',
    description: 'A warm amber key crossed with a cool blue fill from the opposite side, and a warm kicker cutting the edge.',
    count: 3, ambient: 0.04, backdrop: '#0c0c12',
    key: L(300, 25, 3, 45, 0.4, 5600, { gel: '#ff9a3c' }),
    fill: L(70, 10, 1.6, 70, 0.7, 5600, { gel: '#4fa8ff' }),
    rim: L(150, 30, 2.6, 40, 0.4, 5600, { gel: '#ff7a3c' }),
  },
  {
    id: 'underlit', mode: 'studio', name: 'Underlit', subtitle: 'Low floor rake', tag: 'Horror',
    description: 'Light from below the subject, raking up from the floor. Familiar shadows land in unfamiliar places.',
    count: 2, ambient: 0.02, backdrop: '#070707',
    key: L(10, -28, 4.2, 55, 0.3, 4000), fill: L(180, 40, 0.4, 60, 0.6), rim: L(170, 30, 1, 40, 0.5),
  },
  {
    id: 'gobo-louver', mode: 'studio', name: 'Gobo louver', subtitle: 'Slatted shadow', tag: 'Texture',
    description: 'A hard spot through a louvered gobo lays parallel bars of light and shadow across the subject and the floor.',
    count: 2, ambient: 0.04, backdrop: '#0c0c0e',
    key: L(300, 40, 5.5, 42, 0.1, 5200, { gobo: 'louver' }), fill: L(60, 10, 0.4, 100, 1), rim: L(170, 30, 1, 40, 0.5),
  },

  // ── Cinema looks ──
  {
    id: 'film-noir', mode: 'cinema', name: 'Film noir', subtitle: 'Venetian blinds', tag: 'Noir',
    description: 'Hard, high side light through window blinds. Black shadows, bright slashes — the detective-office look.',
    count: 1, ambient: 0.02, backdrop: '#060606',
    key: L(290, 35, 5.2, 38, 0.08, 4300, { gobo: 'louver' }), fill: L(60, 5, 0.3, 90, 1), rim: L(170, 30, 1, 40, 0.5),
  },
  {
    id: 'golden-hour', mode: 'cinema', name: 'Golden hour', subtitle: 'Low warm sun', tag: 'Warm',
    description: 'A sun barely above the horizon: long warm light raking from the side, cool skylight filling the shadows, a hot edge behind.',
    count: 3, ambient: 0.22, sky: '#8fb0ff', ground: '#3a2414', backdrop: '#2b1d14',
    key: L(250, 7, 4, 100, 0.35, 2600), fill: L(70, 35, 0.6, 120, 1, 9000), rim: L(165, 10, 2.2, 60, 0.5, 2400),
  },
  {
    id: 'moonlight', mode: 'cinema', name: 'Moonlight', subtitle: 'Cool top-back', tag: 'Night',
    description: 'Day-for-night: a cool soft source high behind the subject, a hint of blue fill, and the rest left to the dark.',
    count: 3, ambient: 0.08, sky: '#1c2a55', ground: '#05060a', backdrop: '#070a14',
    key: L(150, 55, 2, 80, 0.6, 9500), fill: L(0, 20, 0.2, 100, 1, 10000), rim: L(210, 30, 2.6, 50, 0.5, 11000),
  },
  {
    id: 'neon-dusk', mode: 'cinema', name: 'Neon dusk', subtitle: 'Magenta & cyan', tag: 'Neon',
    description: 'Signage light: a magenta key from one side, an electric cyan edge from the other, violet bounce in between.',
    count: 3, ambient: 0.05, sky: '#2a1040', ground: '#06040a', backdrop: '#0a0612',
    key: L(285, 14, 3.2, 60, 0.5, 5600, { gel: '#ff3fb4' }),
    fill: L(25, 0, 0.35, 100, 1, 5600, { gel: '#7a4dff' }),
    rim: L(110, 20, 3.6, 45, 0.4, 5600, { gel: '#2fd9ff' }),
  },
  {
    id: 'teal-orange', mode: 'cinema', name: 'Teal & orange', subtitle: 'Blockbuster grade', tag: 'Grade',
    description: 'Warm skin-tone key against a teal fill — complementary colours that make subjects pop off the background.',
    count: 3, ambient: 0.08, sky: '#2f6b6a', ground: '#141010', backdrop: '#0e1a1c',
    key: L(315, 30, 3, 55, 0.5, 5600, { gel: '#ffa860' }),
    fill: L(60, 10, 1.3, 90, 0.9, 5600, { gel: '#3fb8b0' }),
    rim: L(170, 30, 2, 45, 0.5, 5600, { gel: '#ffb070' }),
  },
  {
    id: 'candlelight', mode: 'cinema', name: 'Candlelight', subtitle: 'Low practical glow', tag: 'Warm',
    description: 'One very warm, soft source just below eye level, as if from a candle on the table. Fast falloff into darkness.',
    count: 1, ambient: 0.02, backdrop: '#0a0604',
    key: L(330, -5, 3, 120, 0.8, 1900), fill: L(60, 5, 0.3, 90, 1), rim: L(170, 30, 1, 40, 0.5),
  },
  {
    id: 'overcast', mode: 'cinema', name: 'Overcast', subtitle: 'Soft sky dome', tag: 'Soft',
    description: 'A cloudy sky: a huge soft source overhead, cool and directionless, with a bright ambient bounce.',
    count: 2, ambient: 0.7, sky: '#cfd8e6', ground: '#6b6f75', backdrop: '#9aa3ad',
    key: L(0, 80, 1.6, 150, 1, 6800), fill: L(0, 20, 0.8, 130, 1, 7000), rim: L(170, 30, 1, 40, 0.5),
  },
  {
    id: 'interrogation', mode: 'cinema', name: 'Interrogation', subtitle: 'Single hard top', tag: 'Drama',
    description: 'A bare bulb straight overhead. Eyes fall into shadow; the floor gets a hard pool of light.',
    count: 1, ambient: 0.01, backdrop: '#050505',
    key: L(0, 85, 6, 38, 0.1, 3400), fill: L(60, 5, 0.3, 90, 1), rim: L(170, 30, 1, 40, 0.5),
  },
  {
    id: 'silhouette', mode: 'cinema', name: 'Silhouette', subtitle: 'Backlit eclipse', tag: 'Contour',
    description: 'A strong wide source directly behind the subject and nothing in front — only the outline reads.',
    count: 1, ambient: 0, backdrop: '#cdd3dc',
    key: L(180, 12, 6, 120, 0.8, 6500), fill: L(60, 5, 0.3, 90, 1), rim: L(170, 30, 1, 40, 0.5),
  },
  {
    id: 'firelight', mode: 'cinema', name: 'Firelight', subtitle: 'Warm low side', tag: 'Warm',
    description: 'A campfire off to the side and below: deep orange key, cold night fill from the far side.',
    count: 2, ambient: 0.03, sky: '#101a33', ground: '#1a0c04', backdrop: '#0b0705',
    key: L(255, -10, 3.6, 100, 0.7, 1800), fill: L(90, 10, 0.3, 100, 1, 9000), rim: L(170, 30, 1, 40, 0.5),
  },
  {
    id: 'day-exterior', mode: 'cinema', name: 'Day exterior', subtitle: 'Hard sun + sky', tag: 'Day',
    description: 'Midday sun: a hard, slightly warm key from high up, with a big blue sky filling everything it misses.',
    count: 2, ambient: 0.5, sky: '#a8c8ff', ground: '#5a4a3a', backdrop: '#7fa6d9',
    key: L(300, 55, 4.5, 120, 0.05, 5500), fill: L(60, 40, 0.9, 140, 1, 9000), rim: L(170, 30, 1, 40, 0.5),
  },
  {
    id: 'dappled-forest', mode: 'cinema', name: 'Dappled forest', subtitle: 'Leaf-break gobo', tag: 'Texture',
    description: 'Sun broken up by foliage: patchy, organic pools of light with a faint green bounce in the shadows.',
    count: 2, ambient: 0.12, sky: '#9ec79a', ground: '#1d2a14', backdrop: '#13200f',
    key: L(300, 50, 4.2, 60, 0.25, 5200, { gobo: 'dapple' }),
    fill: L(60, 20, 0.6, 100, 1, 5600, { gel: '#a6ff9a' }), rim: L(170, 30, 1, 40, 0.5),
  },
  {
    id: 'window-light', mode: 'cinema', name: 'Window light', subtitle: 'Cross-frame gobo', tag: 'Natural',
    description: 'Daylight through a paned window: soft-edged rectangles of light with the frame\'s cross falling across the scene.',
    count: 2, ambient: 0.1, backdrop: '#1b1d22',
    key: L(270, 25, 4, 50, 0.3, 5800, { gobo: 'window' }), fill: L(90, 10, 0.35, 100, 1, 6500), rim: L(170, 30, 1, 40, 0.5),
  },
];

export const PRESETS_BY_ID = Object.fromEntries(PRESETS.map(p => [p.id, p]));

export const MODES = [
  { id: 'studio', label: 'Studio', subtitle: 'Key sphere & studio rig', heading: 'Studio rigs' },
  { id: 'cinema', label: 'Cinema', subtitle: 'Motivated looks for film', heading: 'Cinema looks' },
];

// ─── State ──────────────────────────────────────────────────────────────────

export function defaultLight(role) {
  const base = { gel: null, gobo: 'none', reach: 1 };
  if (role === 'key')  return { ...L(315, 40, 3.2, 90, 0.95), ...base };
  if (role === 'fill') return { ...L(45, 12, 1.1, 100, 1), ...base };
  return { ...L(160, 32, 1.5, 50, 0.6, 6200), ...base };
}

export function defaultState() {
  return {
    enabled: false,
    mode: 'studio',
    count: 3,
    active: 'key',
    subject: 'both',             // preview subject: 'both' | 'sphere' | 'cube'
    preset: 'softbox',
    muteSceneLights: true,
    shadows: true,
    followSelection: true,
    followCamera: false,
    ambient: 0.22,
    sky: '#dfe6f2',
    ground: '#202024',
    backdrop: '#2a2a2e',
    lights: { key: defaultLight('key'), fill: defaultLight('fill'), rim: defaultLight('rim') },
  };
}

export function cloneState(s) {
  return {
    ...s,
    lights: {
      key: { ...s.lights.key },
      fill: { ...s.lights.fill },
      rim: { ...s.lights.rim },
    },
  };
}

export function statesEqual(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Which roles a light count switches on. */
export function activeRoles(count) {
  return ROLES.slice(0, clamp(Math.round(count) || 1, 1, 3));
}

/** Fold a preset into a state. Mode, subject and the option toggles survive. */
export function presetToState(preset, base = defaultState()) {
  const s = cloneState(base);
  s.preset = preset.id;
  s.count = preset.count ?? 3;
  s.ambient = preset.ambient ?? 0.15;
  s.sky = preset.sky ?? '#dfe6f2';
  s.ground = preset.ground ?? '#202024';
  s.backdrop = preset.backdrop ?? '#111114';
  for (const role of ROLES) {
    const src = preset[role] || defaultLight(role);
    s.lights[role] = {
      ...defaultLight(role),
      ...src,
      gel: src.gel ?? null,
      gobo: src.gobo ?? 'none',
      reach: src.reach ?? 1,
    };
  }
  if (!activeRoles(s.count).includes(s.active)) s.active = 'key';
  return s;
}

/**
 * Coerce a patch for one light to legal values. Throws on non-finite numbers
 * and unknown enum values — writing NaN into a light makes it vanish silently,
 * which is exactly the "looks wired but isn't" trap.
 */
export function sanitizeLightPatch(patch = {}) {
  const out = {};
  for (const key of ['azimuth', 'elevation', 'intensity', 'spread', 'softness', 'kelvin', 'reach']) {
    if (patch[key] === undefined) continue;
    const v = patch[key];
    if (typeof v !== 'number' || !Number.isFinite(v)) {
      throw new TypeError(`${key} must be a finite number (got ${JSON.stringify(v)}).`);
    }
    const lim = LIMITS[key];
    out[key] = key === 'azimuth' ? wrapDeg(v) : clamp(v, lim.min, lim.max);
  }
  if (patch.gel !== undefined) {
    if (patch.gel === null || patch.gel === 'none' || patch.gel === '') out.gel = null;
    else {
      const named = GELS.find(g => g.id === patch.gel);
      const hex = named ? named.color : String(patch.gel);
      if (!/^#[0-9a-f]{6}$/i.test(hex)) {
        throw new TypeError(`gel must be null, a #rrggbb colour, or one of: ${GELS.map(g => g.id).join(', ')}.`);
      }
      out.gel = hex.toLowerCase();
    }
  }
  if (patch.gobo !== undefined) {
    const g = patch.gobo === null ? 'none' : String(patch.gobo);
    if (!GOBOS.some(x => x.id === g)) {
      throw new TypeError(`gobo must be one of: ${GOBOS.map(x => x.id).join(', ')}.`);
    }
    out.gobo = g;
  }
  return out;
}

// ─── User rigs ──────────────────────────────────────────────────────────────
//
// A saved rig is a preset like any other — same shape, so the grid, the hover
// card, applyPreset() and the MCP tools treat it identically — plus
// `user: true` and an id in its own namespace so it can never shadow a
// built-in. Rigs come back from localStorage or a host's JSON, so everything
// read from outside goes through normalizeUserRig().

export const USER_RIG_PREFIX = 'user:';
export const RIG_NAME_MAX = 40;

const MODE_IDS = ['studio', 'cinema'];
const HEX = /^#[0-9a-f]{6}$/i;

export function isUserRigId(id) {
  return typeof id === 'string' && id.startsWith(USER_RIG_PREFIX);
}

/** "Rembrandt variation" → "user:rembrandt-variation-k3f9". */
export function userRigId(name, rand = Math.random) {
  const slug = String(name).toLowerCase().normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24) || 'rig';
  const tail = Math.floor(rand() * 36 ** 4).toString(36).padStart(4, '0');
  return `${USER_RIG_PREFIX}${slug}-${tail}`;
}

/** Tidy a rig name: trimmed, single-spaced, bounded. Empty → null. */
export function cleanRigName(name) {
  const s = String(name ?? '').replace(/\s+/g, ' ').trim().slice(0, RIG_NAME_MAX);
  return s || null;
}

/** "3 pt · Front ¾ key, High" — the tile subtitle for a saved rig. */
export function summarizeRig(state) {
  const k = state.lights.key;
  return `${state.count} pt · ${azimuthZone(k.azimuth, 'key')} key, ${elevationZone(k.elevation)}`;
}

/** "magenta", "CTO", or the hex for a custom colour. */
export function gelName(hex) {
  const g = GELS.find(x => x.color && x.color === String(hex).toLowerCase());
  if (!g) return hex;
  return g.id === 'cto' || g.id === 'ctb' ? g.id.toUpperCase() : g.label.toLowerCase();
}

/** The hover-card description: every light in words, plus where it came from. */
export function describeRig(state, basedOn) {
  const parts = activeRoles(state.count).map((role) => {
    const l = state.lights[role];
    const temp = l.gel ? `${gelName(l.gel)} gel` : `${Math.round(l.kelvin)} K`;
    const gobo = l.gobo && l.gobo !== 'none' ? `, ${l.gobo} gobo` : '';
    return `${describeLight(role, l)} at ${Math.round(l.elevation)}°, ${spreadZone(l.spread).toLowerCase()}, ${temp}${gobo}`;
  });
  const from = basedOn ? `Saved from ${basedOn}. ` : '';
  return `${from}${parts.join('; ')}.`;
}

/** Capture a lighting state as a saved rig. */
export function stateToRig(state, { id, name, mode, basedOn, createdAt } = {}) {
  const clean = cleanRigName(name) || 'My rig';
  const s = cloneState(state);
  const rig = {
    id: id || userRigId(clean),
    user: true,
    mode: MODE_IDS.includes(mode) ? mode : (MODE_IDS.includes(s.mode) ? s.mode : 'studio'),
    name: clean,
    subtitle: summarizeRig(s),
    tag: 'Mine',
    description: describeRig(s, basedOn),
    count: s.count,
    ambient: s.ambient,
    sky: s.sky,
    ground: s.ground,
    backdrop: s.backdrop,
    basedOn: cleanRigName(basedOn),
    createdAt: createdAt || new Date().toISOString(),
  };
  for (const role of ROLES) {
    const { azimuth, elevation, intensity, spread, softness, kelvin, gel, gobo, reach } = s.lights[role];
    rig[role] = { azimuth, elevation, intensity, spread, softness, kelvin, gel: gel ?? null, gobo: gobo || 'none', reach: reach ?? 1 };
  }
  return rig;
}

/**
 * Validate a rig read from storage or a host. Returns a clean rig, or null if
 * it can't be trusted — a corrupt entry is dropped, it never reaches a light.
 */
export function normalizeUserRig(raw) {
  try {
    if (!raw || typeof raw !== 'object' || !isUserRigId(raw.id)) return null;
    const name = cleanRigName(raw.name);
    if (!name || !MODE_IDS.includes(raw.mode)) return null;
    const count = Math.round(Number(raw.count));
    if (!(count >= 1 && count <= 3)) return null;
    const base = defaultState();
    for (const role of ROLES) {
      if (!raw[role] || typeof raw[role] !== 'object') return null;
      const patch = {};
      for (const k of ['azimuth', 'elevation', 'intensity', 'spread', 'softness', 'kelvin', 'reach', 'gel', 'gobo']) {
        if (raw[role][k] !== undefined) patch[k] = raw[role][k];
      }
      Object.assign(base.lights[role], sanitizeLightPatch(patch));
    }
    base.count = count;
    const ambient = Number(raw.ambient);
    base.ambient = Number.isFinite(ambient) ? clamp(ambient, LIMITS.ambient.min, LIMITS.ambient.max) : base.ambient;
    for (const k of ['sky', 'ground', 'backdrop']) if (HEX.test(raw[k])) base[k] = raw[k].toLowerCase();
    const rig = stateToRig(base, {
      id: raw.id, name, mode: raw.mode,
      basedOn: typeof raw.basedOn === 'string' ? raw.basedOn : undefined,
      createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : undefined,
    });
    // Keep the author's own description if there is one; regenerate otherwise.
    if (typeof raw.description === 'string' && raw.description.trim()) rig.description = raw.description.trim().slice(0, 400);
    return rig;
  } catch {
    return null;
  }
}
