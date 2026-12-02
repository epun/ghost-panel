/**
 * Lighting Studio — a photographer's lighting rig for Three.js scenes.
 *
 * The plain Lighting skill lists whatever lights the host made and gives each
 * an intensity slider. That answers "how bright is light 3", not the question
 * people actually ask a lighting tool: "make this look like a Rembrandt
 * portrait", "where is the rim coming from", "warm it up". This module answers
 * those in the vocabulary photographers and cinematographers use:
 *
 *   • A rig of up to three lights — Key, Fill, Rim — placed on a sphere around
 *     the subject. Each light has an azimuth (0° = from the camera, 180° =
 *     straight behind the subject, positive = camera right), an elevation
 *     (Low / Eye / 45° / Top), a beam spread, softness, intensity, colour
 *     temperature in Kelvin, an optional gel, and an optional gobo.
 *   • A top-down dial showing where every light sits around the subject, with
 *     draggable light handles.
 *   • A live 3D preview (key sphere + cube) rendered offscreen, so a setup can
 *     be auditioned before it touches the scene.
 *   • Two libraries of presets — Studio rigs and Cinema looks — with rendered
 *     thumbnails, a hover card and a description line.
 *
 * Nothing here writes the host scene until the rig is Live (picking a preset
 * turns it on). Live adds one group of SpotLights + a hemisphere ambient to the
 * scene, registers the lights in the outliner, and — by default — mutes the
 * host's own lights so a preset reads the way it was designed. Turning Live off
 * removes the group and restores every muted light exactly.
 *
 * Every edit is a whole-state snapshot on the shared undo stack, so Cmd+Z works
 * for the dial, the presets and the sliders alike — and undo restores the
 * light that was edited, not whichever light happens to be selected now.
 *
 * The rig is two-way: move a rig light with the gizmo, or change its intensity
 * in the contextual Light folder, and the studio adopts the edit on the next
 * `update()` tick.
 */
import * as THREE from 'three';
import { log } from './log.js';

import {
  ROLES, ROLE_LABELS, ROLE_COLORS, ELEVATION_PRESETS, GELS, GOBOS,
  LIMITS, wrapDeg, azimuthZone, azimuthSide, elevationZone, spreadZone,
  softnessZone, kelvinZone, kelvinToRGB, kelvinToHex, lightColorHex, lightingRatio,
  describeLight, lightPosition, anglesFromPosition, headingFrom, PRESETS, PRESETS_BY_ID,
  stateToRig, normalizeUserRig, cleanRigName,
  MODES, defaultState, cloneState, statesEqual, activeRoles, presetToState,
  sanitizeLightPatch, clamp, DEG, defaultLight,
} from './lighting-presets.js';

export * from './lighting-presets.js';

// ─── Gobo textures ──────────────────────────────────────────────────────────

const _goboCache = new Map();

/** A projected-pattern texture for SpotLight.map. White passes light. */
function goboTexture(id) {
  if (!id || id === 'none' || typeof document === 'undefined') return null;
  if (_goboCache.has(id)) return _goboCache.get(id);
  const size = 256;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  let g = null;
  try { g = c.getContext('2d'); } catch { /* no 2D canvas (jsdom) */ }
  if (!g) { _goboCache.set(id, null); return null; }
  g.fillStyle = '#000';
  g.fillRect(0, 0, size, size);
  g.fillStyle = '#fff';
  if (id === 'louver') {
    g.save();
    g.translate(size / 2, size / 2);
    g.rotate(-12 * DEG);
    for (let y = -size; y < size; y += 26) g.fillRect(-size, y, size * 2, 15);
    g.restore();
  } else if (id === 'window') {
    const m = 30, bar = 14, half = size / 2;
    g.fillRect(m, m, half - m - bar / 2, half - m - bar / 2);
    g.fillRect(half + bar / 2, m, half - m - bar / 2, half - m - bar / 2);
    g.fillRect(m, half + bar / 2, half - m - bar / 2, half - m - bar / 2);
    g.fillRect(half + bar / 2, half + bar / 2, half - m - bar / 2, half - m - bar / 2);
  } else if (id === 'dapple') {
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    g.filter = 'blur(4px)';
    for (let i = 0; i < 70; i++) {
      g.beginPath();
      g.ellipse(rnd() * size, rnd() * size, 6 + rnd() * 20, 4 + rnd() * 14, rnd() * Math.PI, 0, Math.PI * 2);
      g.fill();
    }
    g.filter = 'none';
  } else if (id === 'dots') {
    for (let y = 16; y < size; y += 32) {
      for (let x = 16; x < size; x += 32) {
        g.beginPath(); g.arc(x, y, 9, 0, Math.PI * 2); g.fill();
      }
    }
  }
  const tex = new THREE.CanvasTexture(c);
  if ('colorSpace' in tex) tex.colorSpace = THREE.SRGBColorSpace;
  _goboCache.set(id, tex);
  return tex;
}

// ─── The rig ────────────────────────────────────────────────────────────────

/**
 * Three SpotLights + a hemisphere ambient in one group. Stateless apart from
 * the Three objects: `apply(state, frame)` writes everything every time, and
 * reports what it wrote so external edits can be detected.
 */
export class LightRig {
  constructor({ name = 'Lighting Studio' } = {}) {
    this.group = new THREE.Group();
    this.group.name = name;
    // Keep the scene scanner from re-registering our lights under new names.
    this.group.userData.__duiIgnore = true;
    this.group.userData.ghostPanelLightingRig = true;
    this.lights = {};
    for (const role of ROLES) {
      const l = new THREE.SpotLight(0xffffff, 1);
      l.name = `${ROLE_LABELS[role]} Light`;
      l.decay = 0;           // intensity independent of distance — studio units
      l.distance = 0;
      l.shadow.mapSize.set(1024, 1024);
      l.shadow.bias = -0.0004;
      l.shadow.normalBias = 0.02;
      l.userData.lightingRole = role;
      this.group.add(l);
      this.group.add(l.target);
      this.lights[role] = l;
    }
    this.ambient = new THREE.HemisphereLight(0xdfe6f2, 0x202024, 0.2);
    this.ambient.name = 'Studio Ambient';
    this.group.add(this.ambient);
    /** role → what apply() last wrote, for external-edit detection. */
    this.written = {};
  }

  /**
   * @param {object} state  lighting state
   * @param {{target:{x,y,z}, radius:number, front:number}} frame
   * @param {{shadows?: boolean}} [opts]
   */
  apply(state, frame, opts = {}) {
    const roles = activeRoles(state.count);
    const baseDist = Math.max(frame.radius * 4.5, 1.2);
    for (const role of ROLES) {
      const l = this.lights[role];
      const cfg = state.lights[role];
      const on = roles.includes(role);
      l.visible = on;
      const dist = baseDist * (cfg.reach ?? 1);
      const p = lightPosition({ azimuth: cfg.azimuth, elevation: cfg.elevation, distance: dist }, frame.target, frame.front);
      l.position.set(p.x, p.y, p.z);
      l.target.position.set(frame.target.x, frame.target.y, frame.target.z);
      l.target.updateMatrixWorld();
      l.intensity = on ? cfg.intensity : 0;
      l.angle = clamp(cfg.spread / 2, 1, 89) * DEG;
      l.penumbra = clamp(cfg.softness, 0, 1);
      l.color.set(lightColorHex(cfg));
      const map = goboTexture(cfg.gobo);
      if (l.map !== map) l.map = map;
      const shadows = opts.shadows !== false && state.shadows && role === 'key' && on;
      l.castShadow = shadows;
      l.shadow.radius = 1 + cfg.softness * 6;
      l.shadow.camera.near = Math.max(0.05, dist * 0.05);
      l.shadow.camera.far = dist * 4;
      this.written[role] = {
        position: { x: p.x, y: p.y, z: p.z },
        intensity: l.intensity,
        angle: l.angle,
        penumbra: l.penumbra,
        baseDist,
      };
    }
    this.ambient.intensity = state.ambient;
    this.ambient.color.set(state.sky);
    this.ambient.groundColor.set(state.ground);
  }

  /**
   * Edits made to the live lights since the last apply(), as light patches.
   * Returns { role: patch } for roles that changed, or null.
   */
  readExternalEdits(state, frame) {
    let out = null;
    for (const role of activeRoles(state.count)) {
      const l = this.lights[role];
      const w = this.written[role];
      if (!w) continue;
      const patch = {};
      const moved = Math.hypot(l.position.x - w.position.x, l.position.y - w.position.y, l.position.z - w.position.z);
      if (moved > 1e-4) {
        const a = anglesFromPosition(l.position, frame.target, frame.front);
        patch.azimuth = a.azimuth;
        patch.elevation = clamp(a.elevation, LIMITS.elevation.min, LIMITS.elevation.max);
        patch.reach = clamp(a.distance / w.baseDist, LIMITS.reach.min, LIMITS.reach.max);
      }
      if (Math.abs(l.intensity - w.intensity) > 1e-6) patch.intensity = clamp(l.intensity, 0, LIMITS.intensity.max);
      if (Math.abs(l.angle - w.angle) > 1e-6) patch.spread = clamp((l.angle / DEG) * 2, LIMITS.spread.min, LIMITS.spread.max);
      if (Math.abs(l.penumbra - w.penumbra) > 1e-6) patch.softness = clamp(l.penumbra, 0, 1);
      if (Object.keys(patch).length) (out ||= {})[role] = patch;
    }
    return out;
  }

  dispose() {
    this.group.parent?.remove(this.group);
    for (const role of ROLES) this.lights[role].shadow?.map?.dispose?.();
  }
}

// ─── Offscreen preview renderer ─────────────────────────────────────────────

export const PREVIEW_W = 320;
export const PREVIEW_H = 240;

let _previewer;          // undefined = not built, null = unavailable
let _previewRefs = 0;
const _thumbCache = new Map();   // preset id → data URL

/** The preview's own frame: camera at heading 0, subject at the origin. */
const PREVIEW_FRAME = { target: { x: 0, y: 0.45, z: 0 }, radius: 0.78, front: 0 };

function getPreviewer() {
  if (_previewer !== undefined) return _previewer;
  _previewer = null;
  try {
    const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true, alpha: false });
    renderer.setPixelRatio(1);
    renderer.setSize(PREVIEW_W, PREVIEW_H, false);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    if ('outputColorSpace' in renderer) renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#111114');
    const camera = new THREE.PerspectiveCamera(32, PREVIEW_W / PREVIEW_H, 0.1, 100);
    camera.position.set(0, 1.15, 3.9);
    camera.lookAt(0, 0.42, 0);
    camera.updateMatrixWorld();

    const subjectMat = new THREE.MeshStandardMaterial({ color: 0xd9d4cc, roughness: 0.42, metalness: 0 });
    const sphere = new THREE.Mesh(new THREE.SphereGeometry(0.42, 64, 48), subjectMat);
    sphere.castShadow = sphere.receiveShadow = true;
    const cube = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.62, 0.62), subjectMat);
    cube.castShadow = cube.receiveShadow = true;
    cube.rotation.y = 32 * DEG;
    scene.add(sphere, cube);

    const floorMat = new THREE.MeshStandardMaterial({ color: 0x8a8a90, roughness: 0.92, metalness: 0 });
    const floor = new THREE.Mesh(new THREE.CircleGeometry(6, 64), floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    scene.add(floor);

    const rig = new LightRig({ name: 'Preview rig' });
    scene.add(rig.group);

    const layout = (subject) => {
      sphere.visible = subject !== 'cube';
      cube.visible = subject !== 'sphere';
      if (subject === 'both') {
        sphere.position.set(-0.36, 0.42, 0.05);
        cube.position.set(0.42, 0.31, -0.12);
      } else {
        sphere.position.set(0, 0.42, 0);
        cube.position.set(0, 0.31, 0);
      }
    };

    _previewer = {
      canvas: renderer.domElement,
      camera,
      rig,
      /** Render a state into the offscreen canvas. */
      render(state) {
        layout(state.subject || 'both');
        rig.apply(state, PREVIEW_FRAME);
        scene.background.set(state.backdrop || '#111114');
        // Tint the floor toward the backdrop so a white cyc reads as one sweep.
        floorMat.color.set(state.backdrop || '#111114').lerp(new THREE.Color(0x8a8a90), 0.5);
        renderer.render(scene, camera);
        return renderer.domElement;
      },
      /** Screen position (0–1) of each light, for the overlay dots. */
      project(state) {
        const out = {};
        const baseDist = Math.max(PREVIEW_FRAME.radius * 4.5, 1.2);
        for (const role of activeRoles(state.count)) {
          const cfg = state.lights[role];
          const p = lightPosition({ azimuth: cfg.azimuth, elevation: cfg.elevation, distance: baseDist * 0.55 },
            PREVIEW_FRAME.target, PREVIEW_FRAME.front);
          const v = new THREE.Vector3(p.x, p.y, p.z).project(camera);
          out[role] = { x: (v.x + 1) / 2, y: (1 - v.y) / 2, behind: Math.abs(wrapDeg(cfg.azimuth) - 180) < 90 };
        }
        return out;
      },
      dispose() {
        scene.traverse((n) => { n.geometry?.dispose?.(); });
        subjectMat.dispose(); floorMat.dispose();
        renderer.dispose();
      },
    };
  } catch (e) {
    log.warn('lighting-studio', 'WebGL preview unavailable — showing schematic previews only:', e);
    _previewer = null;
  }
  return _previewer;
}

/** Release the shared preview renderer (tests / teardown). */
export function disposeLightingPreviewer() {
  try { _previewer?.dispose(); } catch { /* context already gone */ }
  _previewer = undefined;
  _previewRefs = 0;
  _thumbCache.clear();
}

// ─── UI ─────────────────────────────────────────────────────────────────────

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/** A CSS-only stand-in thumbnail for when WebGL isn't available. */
function schematicThumb(preset) {
  const s = presetToState(preset);
  const k = s.lights.key;
  const x = 50 + Math.sin(k.azimuth * DEG) * 38;
  const y = 50 - Math.sin(k.elevation * DEG) * 38;
  return `radial-gradient(circle at ${x}% ${y}%, ${lightColorHex(k)} 0%, ${s.backdrop} 70%)`;
}

/**
 * Mount the Lighting Studio into a panel.
 *
 * @param {object} ui    Ghost Panel handle (needs objectManager with a scene)
 * @param {object} [opts]
 * @param {object} [opts.panel]      panel to mount into (default: the Inspector)
 * @param {boolean} [opts.collapsed] start collapsed (default true)
 * @param {string} [opts.title]      folder title (default 'Lighting Studio')
 * @returns the studio handle, also stored on `ui.lightingStudio`
 */
export function attachLightingStudio(ui, opts = {}) {
  const om = ui?.objectManager;
  const scene = opts.scene || om?.scene || ui?._scene;
  const camera = opts.camera || om?.camera || ui?._camera;
  if (!scene?.add) return null;
  const host = opts.panel || ui.panel;
  if (!host?.addFolder) return null;

  const title = opts.title || 'Lighting Studio';
  const folder = host.addFolder(title, { collapsed: opts.collapsed !== false, autoUndo: false });
  folder.element.classList.add('dui-lstudio-folder');

  let state = defaultState();
  const rig = new LightRig();
  const muted = new Map();           // host light → its intensity before muting
  const registered = new Map();      // role → outliner name
  let front = null;                  // captured world heading for azimuth 0
  let frame = { target: { x: 0, y: 0, z: 0 }, radius: 1, front: 0 };
  let hoverPreset = null;
  let disposed = false;
  let usingPreviewer = false;
  let lastMuteScan = 0;
  let lastFrameAt = 0;
  const listeners = new Set();

  // ── Saved rigs ────────────────────────────────────────────────────────────
  //
  // The user's own presets. Persisted per origin in localStorage (pass
  // `storageKey: false` to keep them in memory only, or a string to share a
  // library between pages). `onRigsChange(rigs)` lets a host sync them
  // anywhere else — a project file, a server, a teammate.
  const storageKey = opts.storageKey === undefined ? 'ghost-panel-lighting-rigs' : opts.storageKey;
  let userRigs = loadRigs();
  /** null, or { id: null } while naming a new rig / { id } while renaming one. */
  let naming = null;
  const findPreset = (id) => (id && (userRigs.find(r => r.id === id) || PRESETS_BY_ID[id])) || null;
  const allPresets = () => [...PRESETS, ...userRigs];

  function loadRigs() {
    if (!storageKey) return [];
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey) || '[]');
      if (!Array.isArray(saved)) return [];
      const seen = new Set();
      return saved.map(normalizeUserRig).filter(r => r && !seen.has(r.id) && seen.add(r.id));
    } catch (e) {
      log.warn('lighting-studio', 'saved rigs unreadable — starting with none:', e);
      return [];
    }
  }

  const exportRigs = () => JSON.parse(JSON.stringify(userRigs));

  /** Swap the whole library. Library edits never touch the scene. */
  function setRigs(next) {
    userRigs = next;
    if (storageKey) {
      try { localStorage.setItem(storageKey, JSON.stringify(userRigs)); }
      catch (e) { log.warn('lighting-studio', 'could not save rigs to localStorage:', e); }
    }
    try { opts.onRigsChange?.(exportRigs()); }
    catch (e) { log.warn('lighting-studio', 'onRigsChange failed:', e); }
    if (!disposed) {
      renderPresets();
      queueThumbs();
      emit();
    }
  }

  // ── Frame (subject + front) ───────────────────────────────────────────────

  const isRigObject = (o) => {
    for (let p = o; p; p = p.parent) if (p === rig.group) return true;
    return false;
  };

  function boundsOf(objects) {
    const box = new THREE.Box3();
    const tmp = new THREE.Box3();
    objects.forEach((o) => {
      try {
        tmp.setFromObject(o);
        if (tmp.isEmpty()) return;
        const size = tmp.getSize(new THREE.Vector3());
        // Skip ground planes and backdrops — they'd put every light a mile away.
        if (Math.min(size.x, size.y, size.z) < 1e-3 && Math.max(size.x, size.z) > 4) return;
        box.union(tmp);
      } catch { /* object without geometry */ }
    });
    return box;
  }

  function subjectObjects() {
    if (!om) return [];
    const isSubject = (name) => {
      const kind = om.kindOf?.(name);
      const o = om.getObject?.(name);
      return o && kind !== 'light' && kind !== 'camera' && !o.isLight && !o.isCamera && !isRigObject(o);
    };
    if (state.followSelection && om.activeName && isSubject(om.activeName)) {
      return [om.getObject(om.activeName)];
    }
    return (om.getNames?.() || []).filter(isSubject).map(n => om.getObject(n));
  }

  function computeFrame() {
    const box = boundsOf(subjectObjects());
    let target = { x: 0, y: 0, z: 0 };
    let radius = 1;
    if (!box.isEmpty()) {
      const c = box.getCenter(new THREE.Vector3());
      const sphere = box.getBoundingSphere(new THREE.Sphere());
      target = { x: c.x, y: c.y, z: c.z };
      radius = clamp(sphere.radius, 0.05, 1e4);
    }
    if (front === null || state.followCamera) front = camera ? headingFrom(camera.position, target) : 0;
    return { target, radius, front };
  }

  /** Re-aim azimuth 0 at the current camera. */
  function reaim() {
    front = null;
    frame = computeFrame();
    syncScene();
    emit();
  }

  // ── Scene side ────────────────────────────────────────────────────────────

  function muteHostLights() {
    scene.traverse((n) => {
      if (!n.isLight || isRigObject(n) || muted.has(n)) return;
      muted.set(n, n.intensity);
      n.intensity = 0;
    });
  }

  function restoreHostLights() {
    muted.forEach((intensity, light) => {
      // Only restore what we zeroed — if the user re-lit it meanwhile, keep theirs.
      if (light.intensity === 0) light.intensity = intensity;
    });
    muted.clear();
  }

  function uniqueName(role) {
    const base = `${ROLE_LABELS[role]} Light`;
    if (!om?.has?.(base) || om.getObject(base) === rig.lights[role]) return base;
    let i = 2;
    while (om.has(`${base} ${i}`) && om.getObject(`${base} ${i}`) !== rig.lights[role]) i++;
    return `${base} ${i}`;
  }

  function syncRegistration(live) {
    if (!om?.registerLight) return;
    const want = live ? activeRoles(state.count) : [];
    for (const role of ROLES) {
      const name = registered.get(role);
      if (name && !want.includes(role)) {
        if (om.getObject?.(name) === rig.lights[role]) {
          // The outliner records om.remove() as a user "delete" (undo would
          // re-register the light outside the rig). This is the studio's own
          // bookkeeping — the studio's undo entry already covers it.
          const stack = ui?._undo;
          const prev = stack?._suppress;
          if (stack) stack._suppress = true;
          try { om.remove(name); } finally { if (stack) stack._suppress = prev; }
        }
        registered.delete(role);
      }
    }
    for (const role of want) {
      const l = rig.lights[role];
      if (l.parent !== rig.group) { rig.group.add(l); rig.group.add(l.target); }
      if (registered.has(role) && om.getObject?.(registered.get(role)) === l) continue;
      const name = uniqueName(role);
      om.registerLight(name, l);
      registered.set(role, name);
    }
  }

  /** Make the scene match `state`. Idempotent. */
  function syncScene() {
    if (disposed) return;
    if (state.enabled) {
      if (rig.group.parent !== scene) scene.add(rig.group);
      frame = computeFrame();
      // Registration (re-)adds lights to the group before apply positions them.
      syncRegistration(true);
      rig.apply(state, frame);
      if (state.muteSceneLights) muteHostLights(); else restoreHostLights();
    } else {
      syncRegistration(false);
      if (rig.group.parent) rig.group.parent.remove(rig.group);
      restoreHostLights();
    }
  }

  // ── State changes + undo ──────────────────────────────────────────────────

  function setStateInternal(next) {
    state = cloneState(next);
    syncScene();
    refreshUI();
    renderPreview();
    emit();
  }

  /**
   * Mutate the state through one funnel so every edit is undoable. `key`
   * coalesces drags (same key within the stack's window = one entry).
   */
  function commit(label, mutate, key) {
    const before = cloneState(state);
    const draft = cloneState(state);
    mutate(draft);
    if (statesEqual(before, draft)) return;
    const after = cloneState(draft);
    setStateInternal(after);
    // Inside a pointer gesture (slider drag, dial drag) the whole gesture is
    // one undo step, however long it takes — see beginGesture().
    if (gesture) { gesture.label ||= label; return; }
    pushUndo(label, before, after, key);
  }

  function pushUndo(label, before, after, key) {
    ui?._undo?.push?.({
      label: `Lighting: ${label}`,
      coalesceKey: key ? `lighting-studio:${key}` : undefined,
      undo: () => setStateInternal(before),
      redo: () => setStateInternal(after),
    });
  }

  /**
   * One undo entry per pointer gesture. Time-based coalescing alone splits a
   * slow drag (or a drag on a slow machine) into many steps; a gesture has a
   * real start and end, so use them. Typed values and API calls still fall
   * back to the stack's coalesce window via `key`.
   */
  let gesture = null;
  function beginGesture() {
    if (!gesture) gesture = { before: cloneState(state), label: null, ops: [] };
  }
  function endGesture() {
    if (!gesture) return;
    const g = gesture;
    gesture = null;
    const changed = !statesEqual(g.before, state);
    if (!g.label || (!changed && !g.ops.length)) return;
    if (!g.ops.length) { pushUndo(g.label, g.before, cloneState(state)); return; }
    // Library edits (save / delete / rename a rig) made inside the same
    // gesture or batch ride along in the one entry.
    const after = cloneState(state);
    const ops = g.ops;
    ui?._undo?.push?.({
      label: `Lighting: ${g.label}`,
      undo: () => { for (const op of [...ops].reverse()) op.undo(); setStateInternal(g.before); },
      redo: () => { for (const op of ops) op.redo(); setStateInternal(after); },
    });
  }

  /** Record a library edit: folded into an open gesture/batch, else its own step. */
  function recordOp(label, undo, redo) {
    if (gesture) { gesture.ops.push({ undo, redo }); gesture.label ||= label; return; }
    ui?._undo?.push?.({ label: `Lighting: ${label}`, undo, redo });
  }

  /**
   * Which light is being edited, which preview subject, which preset library:
   * view state, not scene state. Changing it shouldn't cost an undo step —
   * but every undo snapshot still carries it, so Cmd+Z returns you to the
   * light you were editing.
   */
  function uiOnly(mutate) {
    const draft = cloneState(state);
    mutate(draft);
    if (statesEqual(state, draft)) return;
    setStateInternal(draft);
  }

  const editLight = (role, patch, label, key) => commit(label, (s) => {
    Object.assign(s.lights[role], sanitizeLightPatch(patch));
  }, key);

  // ── DOM ───────────────────────────────────────────────────────────────────

  const top = document.createElement('div');
  top.className = 'dui-lstudio';
  top.innerHTML = `
    <div class="dui-lstudio-row">
      <div class="dui-lstudio-seg" data-group="mode">
        ${MODES.map(m => `<button class="dui-lstudio-segbtn" data-mode="${m.id}">${m.label}</button>`).join('')}
      </div>
      <span class="dui-lstudio-spacer"></span>
      <button class="dui-lstudio-live" data-act="live" data-tooltip="Drive the scene's lights. Off: audition in the preview only.">
        <span class="dui-lstudio-led"></span><span>Live</span>
      </button>
    </div>
    <div class="dui-lstudio-row dui-lstudio-sub">
      <span class="dui-lstudio-subtitle"></span>
      <span class="dui-lstudio-spacer"></span>
      <span class="dui-lstudio-ratio" data-tooltip="Key-to-fill lighting ratio"></span>
    </div>
    <div class="dui-lstudio-row">
      <div class="dui-lstudio-seg" data-group="count">
        ${[1, 2, 3].map(n => `<button class="dui-lstudio-segbtn" data-count="${n}" data-tooltip="${n}-point lighting">${n} pt</button>`).join('')}
      </div>
      <span class="dui-lstudio-spacer"></span>
      <div class="dui-lstudio-roles">
        ${ROLES.map(r => `<button class="dui-lstudio-role" data-role="${r}"><span class="dui-lstudio-dot" style="background:${ROLE_COLORS[r]}"></span>${ROLE_LABELS[r]}</button>`).join('')}
      </div>
    </div>
    <div class="dui-lstudio-stage">
      <div class="dui-lstudio-col">
        <div class="dui-lstudio-preview">
          <canvas class="dui-lstudio-canvas" width="${PREVIEW_W}" height="${PREVIEW_H}"></canvas>
          <svg class="dui-lstudio-overlay" viewBox="0 0 100 75" preserveAspectRatio="none"></svg>
        </div>
        <div class="dui-lstudio-seg dui-lstudio-seg-full" data-group="subject">
          <button class="dui-lstudio-segbtn" data-subject="both">Both</button>
          <button class="dui-lstudio-segbtn" data-subject="sphere">Sphere</button>
          <button class="dui-lstudio-segbtn" data-subject="cube">Cube</button>
        </div>
      </div>
      <div class="dui-lstudio-col">
        <svg class="dui-lstudio-dial" viewBox="-1.2 -1.2 2.4 2.4"
             data-tooltip="Top-down: camera at the bottom. Drag a light to orbit it; Shift-drag to raise or lower it."></svg>
        <div class="dui-lstudio-caption"></div>
        <div class="dui-lstudio-seg dui-lstudio-seg-full" data-group="elevation">
          ${ELEVATION_PRESETS.map(e => `<button class="dui-lstudio-segbtn" data-elev="${e.id}" data-tooltip="${e.tip}">${e.label}</button>`).join('')}
        </div>
      </div>
    </div>`;
  folder.addRaw(top);

  // Value controls go through the public Folder API, so set_control and
  // get_panel_state can drive them. They edit the ACTIVE light; undo is ours
  // (snapshot-based), so `undo: false` keeps the folder wrapper out of it.
  const act = () => state.lights[state.active];
  const sliders = {
    elevation: folder.addSlider('Light angle', {
      min: LIMITS.elevation.min, max: LIMITS.elevation.max, step: 1, value: act().elevation, undo: false,
      format: v => `${Math.round(v)}° · ${elevationZone(v)}`,
      tooltip: 'Elevation of the selected light above the subject',
      onChange: v => editLight(state.active, { elevation: v }, 'light angle', `${state.active}:elevation`),
    }).get('Light angle'),
    spread: folder.addSlider('Beam spread', {
      min: LIMITS.spread.min, max: LIMITS.spread.max, step: 1, value: act().spread, undo: false,
      format: v => `${Math.round(v)}° · ${spreadZone(v)}`,
      tooltip: 'Full cone angle of the beam',
      onChange: v => editLight(state.active, { spread: v }, 'beam spread', `${state.active}:spread`),
    }).get('Beam spread'),
    intensity: folder.addSlider('Intensity', {
      min: LIMITS.intensity.min, max: LIMITS.intensity.max, step: 0.05, value: act().intensity, undo: false,
      onChange: v => editLight(state.active, { intensity: v }, 'intensity', `${state.active}:intensity`),
    }).get('Intensity'),
    softness: folder.addSlider('Softness', {
      min: 0, max: 1, step: 0.01, value: act().softness, undo: false,
      format: v => `${v.toFixed(2)} · ${softnessZone(v)}`,
      tooltip: 'Edge falloff of the beam and the blur of its shadow',
      onChange: v => editLight(state.active, { softness: v }, 'softness', `${state.active}:softness`),
    }).get('Softness'),
    kelvin: folder.addSlider('Temperature', {
      min: LIMITS.kelvin.min, max: LIMITS.kelvin.max, step: 50, value: act().kelvin, undo: false,
      format: v => `${Math.round(v)} K · ${kelvinZone(v)}`,
      tooltip: 'Colour temperature. Ignored while a gel is on.',
      onChange: v => editLight(state.active, { kelvin: v }, 'temperature', `${state.active}:kelvin`),
    }).get('Temperature'),
    reach: folder.addSlider('Distance', {
      min: LIMITS.reach.min, max: LIMITS.reach.max, step: 0.05, value: act().reach, undo: false,
      format: v => `${v.toFixed(2)}×`,
      tooltip: 'Distance from the subject, relative to its size',
      onChange: v => editLight(state.active, { reach: v }, 'distance', `${state.active}:reach`),
    }).get('Distance'),
    ambient: folder.addSlider('Ambient', {
      min: LIMITS.ambient.min, max: LIMITS.ambient.max, step: 0.01, value: state.ambient, undo: false,
      tooltip: 'Sky/ground bounce that fills every shadow',
      onChange: v => commit('ambient', (s) => { s.ambient = clamp(v, LIMITS.ambient.min, LIMITS.ambient.max); }, 'ambient'),
    }).get('Ambient'),
  };

  const gelRow = document.createElement('div');
  gelRow.className = 'dui-lstudio-gels';
  gelRow.innerHTML = `<span class="dui-lstudio-label">Gel</span>
    ${GELS.map(g => `<button class="dui-lstudio-gel${g.color ? '' : ' dui-lstudio-gel-none'}" data-gel="${g.id}"
       data-tooltip="${esc(g.label)}" style="${g.color ? `background:${g.color}` : ''}"></button>`).join('')}
    <label class="dui-lstudio-gel dui-lstudio-gel-custom" data-tooltip="Custom gel colour">
      <input type="color" class="dui-lstudio-gel-input" value="#ffffff">
    </label>`;
  folder.addRaw(gelRow);

  const goboSelect = folder.addSelect('Gobo', {
    options: GOBOS.map(g => ({ value: g.id, label: g.label })), value: act().gobo, undo: false,
    tooltip: 'Pattern projected through the selected light',
    onChange: v => editLight(state.active, { gobo: v }, 'gobo'),
  }).get('Gobo');

  const presetsEl = document.createElement('div');
  presetsEl.className = 'dui-lstudio-presets';
  presetsEl.innerHTML = `
    <div class="dui-lstudio-presets-head">
      <span class="dui-lstudio-presets-title"></span>
      <span class="dui-lstudio-spacer"></span>
      <button class="dui-lstudio-link" data-act="reaim" data-tooltip="Make 0° point at the current camera">Re-aim</button>
    </div>
    <div class="dui-lstudio-grid"></div>
    <div class="dui-lstudio-desc"></div>`;
  folder.addRaw(presetsEl);

  const checks = {
    muteSceneLights: folder.addCheckbox('Mute scene lights', {
      value: state.muteSceneLights, undo: false,
      tooltip: 'While Live, silence the scene\'s own lights so the rig reads as designed',
      onChange: v => commit('mute scene lights', (s) => { s.muteSceneLights = !!v; }),
    }).get('Mute scene lights'),
    shadows: folder.addCheckbox('Key shadows', {
      value: state.shadows, undo: false,
      tooltip: 'Key light casts shadows (needs renderer.shadowMap.enabled on the host)',
      onChange: v => commit('key shadows', (s) => { s.shadows = !!v; }),
    }).get('Key shadows'),
    followSelection: folder.addCheckbox('Light selection', {
      value: state.followSelection, undo: false,
      tooltip: 'Aim the rig at the selected object instead of the whole scene',
      onChange: v => commit('light selection', (s) => { s.followSelection = !!v; }),
    }).get('Light selection'),
    followCamera: folder.addCheckbox('Follow camera', {
      value: state.followCamera, undo: false,
      tooltip: 'Keep 0° locked to the camera as it orbits — a camera-mounted rig',
      onChange: v => commit('follow camera', (s) => { s.followCamera = !!v; }),
    }).get('Follow camera'),
  };

  const $ = (sel) => top.querySelector(sel);
  const canvasEl = $('.dui-lstudio-canvas');
  const overlayEl = $('.dui-lstudio-overlay');
  const dialEl = $('.dui-lstudio-dial');
  const gridEl = presetsEl.querySelector('.dui-lstudio-grid');
  const descEl = presetsEl.querySelector('.dui-lstudio-desc');

  // ── Rendering the UI ──────────────────────────────────────────────────────

  function setActive(attr, value) {
    top.querySelectorAll(`[${attr}]`).forEach(b => b.classList.toggle('dui-active', b.getAttribute(attr) === String(value)));
  }

  function renderDial() {
    const roles = activeRoles(state.count);
    const pt = (light, r = 1) => {
      const rad = Math.cos(clamp(light.elevation, -89, 89) * DEG) * 0.88 * r;
      const a = wrapDeg(light.azimuth) * DEG;
      return { x: Math.sin(a) * rad, y: Math.cos(a) * rad };
    };
    let ticks = '';
    for (let i = 0; i < 24; i++) {
      const a = i * 15 * DEG;
      const r0 = i % 2 ? 1.03 : 0.98;
      ticks += `<line x1="${(Math.sin(a) * r0).toFixed(3)}" y1="${(Math.cos(a) * r0).toFixed(3)}" x2="${(Math.sin(a) * 1.1).toFixed(3)}" y2="${(Math.cos(a) * 1.1).toFixed(3)}" class="dui-lstudio-tick"/>`;
    }
    const lines = roles.map((role) => {
      const p = pt(state.lights[role]);
      const cls = role === state.active ? 'dui-lstudio-beam dui-active' : 'dui-lstudio-beam';
      return `<line x1="0" y1="0" x2="${p.x.toFixed(3)}" y2="${p.y.toFixed(3)}" class="${cls}"/>`;
    }).join('');
    const handles = roles.map((role) => {
      const l = state.lights[role];
      const p = pt(l);
      const activeCls = role === state.active ? ' dui-active' : '';
      const under = l.elevation < 0 ? ' dui-under' : '';
      return `<g class="dui-lstudio-handle${activeCls}${under}" data-role="${role}" transform="translate(${p.x.toFixed(3)} ${p.y.toFixed(3)})">
          <circle r="0.16" class="dui-lstudio-hit"/>
          <circle r="${role === state.active ? 0.105 : 0.08}" fill="${lightColorHex(l)}" stroke="${ROLE_COLORS[role]}" class="dui-lstudio-knob"/>
        </g>`;
    }).join('');
    dialEl.innerHTML = `
      <circle r="1" class="dui-lstudio-ring"/>
      <circle r="0.5" class="dui-lstudio-ring dui-lstudio-ring-inner"/>
      ${ticks}
      <path d="M -0.09 1.17 L 0.09 1.17 L 0 1.06 Z" class="dui-lstudio-cam"/>
      ${lines}
      <circle r="0.13" class="dui-lstudio-subject"/>
      ${handles}`;
  }

  function renderOverlay() {
    if (!usingPreviewer || !_previewer) { overlayEl.innerHTML = ''; return; }
    const pos = _previewer.project(state);
    overlayEl.innerHTML = Object.entries(pos).map(([role, p]) => {
      const x = clamp(p.x, 0.04, 0.96) * 100, y = clamp(p.y, 0.05, 0.95) * 75;
      const r = role === state.active ? 2.6 : 1.8;
      return `<circle cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" r="${r}" class="dui-lstudio-ovdot${role === state.active ? ' dui-active' : ''}${p.behind ? ' dui-behind' : ''}" style="fill:${lightColorHex(state.lights[role])};stroke:${ROLE_COLORS[role]}"/>`;
    }).join('');
  }

  function renderPresets() {
    const mode = MODES.find(m => m.id === state.mode) || MODES[0];
    presetsEl.querySelector('.dui-lstudio-presets-title').textContent = mode.heading;
    const list = allPresets().filter(p => p.mode === state.mode);
    const thumb = (p) => `<span class="dui-lstudio-thumb" style="background:${schematicThumb(p)}">${_thumbCache.has(p.id) ? `<img alt="" src="${_thumbCache.get(p.id)}">` : ''}</span>`;
    const nameField = (value) => `<input class="dui-lstudio-name-input" type="text" maxlength="40"
        value="${esc(value)}" placeholder="Name this rig" aria-label="Rig name" spellcheck="false">`;
    const tiles = list.map((p) => {
      if (naming?.id && naming.id === p.id) {
        return `<div class="dui-lstudio-tile dui-lstudio-naming" data-naming="${esc(p.id)}">${thumb(p)}${nameField(p.name)}</div>`;
      }
      const del = p.user
        ? `<span class="dui-lstudio-del" data-del="${esc(p.id)}" role="button" aria-label="Delete ${esc(p.name)}" data-tooltip="Delete this rig">×</span>`
        : '';
      return `
      <button class="dui-lstudio-tile${p.user ? ' dui-lstudio-tile-user' : ''}${p.id === state.preset ? ' dui-selected' : ''}" data-preset="${esc(p.id)}"
        ${p.user ? 'data-tooltip="Double-click to rename"' : ''}>
        ${thumb(p)}
        <span class="dui-lstudio-tile-text"><b>${esc(p.name)}</b><span>${esc(p.subtitle)}</span></span>
        <span class="dui-lstudio-check">✓</span>${del}
      </button>`;
    });
    tiles.push(naming && !naming.id
      ? `<div class="dui-lstudio-tile dui-lstudio-naming" data-naming="">${thumb({ ...stateToRig(state), id: '' })}${nameField(naming.value)}</div>`
      : `<button class="dui-lstudio-tile dui-lstudio-save" data-act="save" data-tooltip="Save the current lights as a rig of your own">
          <span class="dui-lstudio-plus">+</span><span>Save rig</span></button>`);
    gridEl.innerHTML = tiles.join('');
    if (naming) {
      const input = gridEl.querySelector('.dui-lstudio-name-input');
      if (input) { input.focus({ preventScroll: true }); input.select(); }
    }
    renderDesc();
  }

  function renderDesc() {
    const p = findPreset(hoverPreset) || findPreset(state.preset);
    descEl.textContent = p
      ? `${p.name} · ${p.subtitle} — ${p.description}`
      : 'Custom setup — pick a rig to start from, or shape the lights above.';
  }

  function refreshUI() {
    if (disposed) return;
    const mode = MODES.find(m => m.id === state.mode) || MODES[0];
    setActive('data-mode', state.mode);
    setActive('data-count', state.count);
    setActive('data-subject', state.subject);
    const roles = activeRoles(state.count);
    top.querySelectorAll('[data-role].dui-lstudio-role').forEach((b) => {
      const r = b.getAttribute('data-role');
      b.classList.toggle('dui-active', r === state.active);
      b.classList.toggle('dui-off', !roles.includes(r));
    });
    const l = act();
    const elev = ELEVATION_PRESETS.find(e => Math.abs(e.value - l.elevation) < 0.5);
    setActive('data-elev', elev ? elev.id : '');
    $('.dui-lstudio-live').classList.toggle('dui-on', state.enabled);
    $('.dui-lstudio-subtitle').textContent = mode.subtitle;
    const ratio = lightingRatio(state);
    $('.dui-lstudio-ratio').textContent = ratio ? `Key:Fill ${ratio}` : '';
    const side = azimuthSide(l.azimuth);
    const caption = $('.dui-lstudio-caption');
    caption.textContent = describeLight(state.active, l);
    caption.title = `${describeLight(state.active, l)}${side ? ` · ${side}` : ''} · ${Math.round(l.elevation)}° ${elevationZone(l.elevation)}`;

    sliders.elevation.setValue(l.elevation);
    sliders.spread.setValue(l.spread);
    sliders.intensity.setValue(l.intensity);
    sliders.softness.setValue(l.softness);
    sliders.kelvin.setValue(l.kelvin);
    sliders.reach.setValue(l.reach);
    sliders.ambient.setValue(state.ambient);
    goboSelect.setValue(l.gobo);
    sliders.kelvin.element.classList.toggle('dui-lstudio-dimmed', !!l.gel);
    gelRow.querySelectorAll('[data-gel]').forEach((b) => {
      const g = GELS.find(x => x.id === b.getAttribute('data-gel'));
      b.classList.toggle('dui-active', (g?.color || null) === (l.gel || null));
    });
    const custom = gelRow.querySelector('.dui-lstudio-gel-custom');
    const isCustom = !!l.gel && !GELS.some(g => g.color === l.gel);
    custom.classList.toggle('dui-active', isCustom);
    if (isCustom) { custom.style.background = l.gel; gelRow.querySelector('input').value = l.gel; }
    else custom.style.background = '';
    for (const [k, c] of Object.entries(checks)) c.setValue(!!state[k]);

    // Preset grid: rebuild only when the mode changed, else just move the check.
    if (gridEl.dataset.mode !== state.mode) {
      gridEl.dataset.mode = state.mode;
      renderPresets();
    } else {
      gridEl.querySelectorAll('[data-preset]').forEach(b => b.classList.toggle('dui-selected', b.dataset.preset === state.preset));
      renderDesc();
    }
    renderDial();
    renderOverlay();
  }

  // ── Preview + thumbnails ──────────────────────────────────────────────────

  const isExpanded = () => !folder.element.classList.contains('dui-collapsed');

  function ensurePreviewer() {
    if (usingPreviewer) return !!_previewer;
    if (!isExpanded()) return false;
    const p = getPreviewer();
    if (!p) return false;
    usingPreviewer = true;
    _previewRefs++;
    queueThumbs();
    return true;
  }

  let previewQueued = false;
  function renderPreview() {
    if (previewQueued || disposed) return;
    previewQueued = true;
    // A microtask, not rAF: rAF is paused in background tabs and headless
    // previews (see the outliner entry in AGENTS.md's pitfall ledger).
    queueMicrotask(() => {
      previewQueued = false;
      if (disposed || !ensurePreviewer()) return;
      try {
        const src = _previewer.render(state);
        const g = canvasEl.getContext('2d');
        g?.drawImage(src, 0, 0, canvasEl.width, canvasEl.height);
        top.querySelector('.dui-lstudio-preview').classList.add('dui-ready');
        renderOverlay();
      } catch (e) {
        log.warn('lighting-studio', 'preview render failed:', e);
      }
    });
  }

  let thumbTimer = null;
  function queueThumbs() {
    if (thumbTimer || !_previewer) return;
    // Re-read every step, so a rig saved mid-way joins the queue.
    const pendingNow = () => allPresets()
      .filter(p => !_thumbCache.has(p.id))
      // Current mode first so the visible grid fills in before the hidden one.
      .sort((a, b) => (a.mode === state.mode ? 0 : 1) - (b.mode === state.mode ? 0 : 1));
    const step = () => {
      thumbTimer = null;
      if (disposed || !_previewer) return;
      const batch = pendingNow().slice(0, 3);
      for (const p of batch) {
        try {
          const canvas = _previewer.render({ ...presetToState(p), subject: 'both' });
          _thumbCache.set(p.id, canvas.toDataURL('image/jpeg', 0.86));
          const thumb = gridEl.querySelector(`[data-preset="${p.id}"] .dui-lstudio-thumb`);
          if (thumb && !thumb.querySelector('img')) {
            const img = document.createElement('img');
            img.alt = '';
            img.src = _thumbCache.get(p.id);
            thumb.appendChild(img);
          }
        } catch (e) {
          log.debug('lighting-studio', 'thumbnail failed:', e);
        }
      }
      if (pendingNow().length) thumbTimer = setTimeout(step, 16);
      else renderPreview();            // the thumbs borrowed the renderer
    };
    thumbTimer = setTimeout(step, 30);
  }

  // ── Hover card (body-mounted) ─────────────────────────────────────────────

  let card = null;
  let hoverTimer = null;
  function showCard(tile, preset) {
    if (!card) {
      card = document.createElement('div');
      card.className = 'dui-lstudio-card';
      document.body.appendChild(card);
    }
    const src = _thumbCache.get(preset.id);
    card.innerHTML = `
      <div class="dui-lstudio-card-img" style="background:${schematicThumb(preset)}">${src ? `<img alt="" src="${src}">` : ''}</div>
      <div class="dui-lstudio-card-head"><b>${esc(preset.name)}</b><span class="dui-lstudio-pill">${esc(preset.tag)}</span></div>
      <p>${esc(preset.description)}</p>`;
    card.classList.add('dui-visible');
    const r = tile.getBoundingClientRect();
    const panelRect = folder.element.closest('.ghost-panel')?.getBoundingClientRect() || r;
    const cw = 260;
    const ch = card.offsetHeight || 240;
    let left = panelRect.left - cw - 12;
    if (left < 8) left = Math.min(window.innerWidth - cw - 8, panelRect.right + 12);
    const topPx = clamp(r.top - 20, 8, Math.max(8, window.innerHeight - ch - 8));
    card.style.left = `${Math.max(8, left)}px`;
    card.style.top = `${topPx}px`;
  }
  function hideCard() {
    clearTimeout(hoverTimer);
    card?.classList.remove('dui-visible');
  }

  // ── Events ────────────────────────────────────────────────────────────────

  top.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.mode) {
      uiOnly((s) => { s.mode = b.dataset.mode; });
    } else if (b.dataset.count) {
      commit(`${b.dataset.count}-point`, (s) => {
        s.count = +b.dataset.count;
        if (!activeRoles(s.count).includes(s.active)) s.active = 'key';
      });
    } else if (b.dataset.role) {
      studio.selectLight(b.dataset.role);
    } else if (b.dataset.subject) {
      uiOnly((s) => { s.subject = b.dataset.subject; });
    } else if (b.dataset.elev) {
      const e2 = ELEVATION_PRESETS.find(x => x.id === b.dataset.elev);
      if (e2) editLight(state.active, { elevation: e2.value }, `${e2.label} angle`);
    } else if (b.dataset.act === 'live') {
      studio.setEnabled(!state.enabled);
    }
  });

  gelRow.addEventListener('click', (e) => {
    const b = e.target.closest('[data-gel]');
    if (!b) return;
    const g = GELS.find(x => x.id === b.dataset.gel);
    editLight(state.active, { gel: g?.color ?? null }, g?.color ? `${g.label} gel` : 'remove gel');
  });
  gelRow.querySelector('input').addEventListener('input', (e) => {
    editLight(state.active, { gel: e.target.value }, 'custom gel', `${state.active}:gel`);
  });

  /** Suggest a name that isn't taken yet in this library. */
  function suggestName() {
    const base = findPreset(state.preset);
    const stem = base && !base.user ? `My ${base.name}` : 'My rig';
    const taken = new Set(userRigs.filter(r => r.mode === state.mode).map(r => r.name.toLowerCase()));
    if (!taken.has(stem.toLowerCase())) return stem;
    let i = 2;
    while (taken.has(`${stem} ${i}`.toLowerCase())) i++;
    return `${stem} ${i}`;
  }

  function startNaming(id = null) {
    hideCard();
    naming = { id, value: id ? findPreset(id)?.name || '' : suggestName() };
    renderPresets();
  }

  let finishing = false;
  function finishNaming(keep) {
    if (!naming || finishing) return;
    finishing = true;
    const input = gridEl.querySelector('.dui-lstudio-name-input');
    const value = cleanRigName(input?.value);
    const target = naming.id;
    naming = null;
    try {
      if (keep && value) {
        if (target) studio.renameRig(target, value);
        else studio.saveRig(value);
      }
    } catch (e) {
      log.warn('lighting-studio', e.message);
    } finally {
      finishing = false;
      if (!disposed) renderPresets();
    }
  }

  gridEl.addEventListener('keydown', (e) => {
    if (!e.target.classList?.contains('dui-lstudio-name-input')) return;
    // Typing a name must not trigger the panel's G / R / S / Shift+D shortcuts.
    e.stopPropagation();
    if (e.key === 'Enter') { e.preventDefault(); finishNaming(true); }
    else if (e.key === 'Escape') { e.preventDefault(); finishNaming(false); }
  });
  gridEl.addEventListener('focusout', (e) => {
    if (e.target.classList?.contains('dui-lstudio-name-input')) finishNaming(true);
  });

  gridEl.addEventListener('click', (e) => {
    if (e.target.closest('.dui-lstudio-naming')) return;
    const del = e.target.closest('[data-del]');
    if (del) { e.stopPropagation(); studio.deleteRig(del.dataset.del); return; }
    if (e.target.closest('[data-act="save"]')) { startNaming(); return; }
    const b = e.target.closest('[data-preset]');
    if (b) studio.applyPreset(b.dataset.preset);
  });
  gridEl.addEventListener('dblclick', (e) => {
    const b = e.target.closest('.dui-lstudio-tile-user[data-preset]');
    if (b && !e.target.closest('[data-del]')) startNaming(b.dataset.preset);
  });
  gridEl.addEventListener('pointerover', (e) => {
    const b = e.target.closest('[data-preset]');
    if (!b || b.dataset.preset === hoverPreset) return;
    hoverPreset = b.dataset.preset;
    renderDesc();
    clearTimeout(hoverTimer);
    const p = findPreset(hoverPreset);
    if (p) hoverTimer = setTimeout(() => showCard(b, p), 260);
  });
  gridEl.addEventListener('pointerleave', () => { hoverPreset = null; renderDesc(); hideCard(); });
  presetsEl.querySelector('[data-act="reaim"]').addEventListener('click', reaim);

  // Dial: drag a handle to orbit it (Shift: elevation). Click empty space to
  // swing the active light there.
  let drag = null;
  function dialPoint(e) {
    const r = dialEl.getBoundingClientRect();
    const s = 2.4 / Math.min(r.width || 1, r.height || 1);
    return { x: (e.clientX - r.left - r.width / 2) * s, y: (e.clientY - r.top - r.height / 2) * s };
  }
  function dialApply(e) {
    const p = dialPoint(e);
    const patch = {};
    if (drag.shift) {
      const rad = clamp(Math.hypot(p.x, p.y) / 0.88, 0, 1);
      patch.elevation = Math.round(Math.acos(rad) / DEG);
    } else {
      patch.azimuth = Math.round(wrapDeg(Math.atan2(p.x, p.y) / DEG));
    }
    editLight(drag.role, patch, drag.shift ? 'light angle' : 'orbit light');
  }
  dialEl.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const h = e.target.closest('[data-role]');
    const role = h ? h.getAttribute('data-role') : state.active;
    if (role !== state.active) uiOnly((s) => { s.active = role; });
    drag = { role, shift: e.shiftKey };
    try { dialEl.setPointerCapture(e.pointerId); } catch { /* jsdom */ }
    if (!h) dialApply(e);
  });
  dialEl.addEventListener('pointermove', (e) => { if (drag) dialApply(e); });
  const endDrag = (e) => {
    if (!drag) return;
    drag = null;
    try { dialEl.releasePointerCapture(e.pointerId); } catch { /* jsdom */ }
  };
  dialEl.addEventListener('pointerup', endDrag);
  dialEl.addEventListener('pointercancel', endDrag);

  // Expanding the folder is what spins up WebGL — a collapsed studio costs nothing.
  folder.body.addEventListener('pointerdown', beginGesture, true);
  window.addEventListener('pointerup', endGesture, true);
  window.addEventListener('pointercancel', endGesture, true);

  // Watched on the class, not the header click, so folder.expand() from code
  // (the skill, an agent) spins it up too.
  let expandObserver = null;
  if (typeof MutationObserver !== 'undefined') {
    expandObserver = new MutationObserver(() => { if (isExpanded()) renderPreview(); else hideCard(); });
    expandObserver.observe(folder.element, { attributes: true, attributeFilter: ['class'] });
  }

  // Selecting a rig light in the outliner makes it the edited light.
  const onSelect = (name) => {
    if (!name || disposed) return;
    for (const [role, n] of registered) {
      if (n === name && state.active !== role) uiOnly((s) => { s.active = role; });
    }
  };
  om?.on?.('change', onSelect);
  const offChange = () => {
    const list = om?._listeners?.change;
    if (Array.isArray(list)) om._listeners.change = list.filter(f => f !== onSelect);
  };

  // ── Public handle ─────────────────────────────────────────────────────────

  function emit() { listeners.forEach((cb) => { try { cb(studio.getState()); } catch (e) { log.debug('lighting-studio', 'listener failed:', e); } }); }

  const studio = {
    folder,
    rig,
    /** Built-in presets followed by the user's saved rigs. */
    get presets() { return allPresets(); },
    /** Just the user's saved rigs (plain JSON — safe to store or send). */
    get rigs() { return exportRigs(); },
    getState: () => cloneState(state),
    /** Replace the whole state (undoable). */
    setState(next = {}, label = 'set state') {
      commit(label, (s) => {
        const lights = s.lights;
        Object.assign(s, next);
        s.lights = lights;
        for (const role of ROLES) {
          if (next.lights?.[role]) Object.assign(s.lights[role], sanitizeLightPatch(next.lights[role]));
        }
      });
    },
    /** Apply a preset by id. Turns the rig Live. */
    applyPreset(id) {
      const p = findPreset(id);
      if (!p) throw new Error(`Unknown lighting preset "${id}". Known: ${allPresets().map(x => x.id).join(', ')}`);
      if (front === null) frame = computeFrame();
      commit(p.name, (s) => {
        const next = presetToState(p, s);
        Object.assign(s, next);
        s.mode = p.mode;
        s.enabled = true;
      });
      return studio.getState();
    },
    /**
     * Save the current lights as a rig of your own, in the current library
     * (or `mode`). Saving under a name that already exists in that library
     * overwrites it. The saved rig becomes the selected preset. Undoable.
     */
    saveRig(name, { mode } = {}) {
      const clean = cleanRigName(name);
      if (!clean) throw new Error('A saved rig needs a name.');
      const m = MODES.some(x => x.id === mode) ? mode : state.mode;
      const existing = userRigs.find(r => r.mode === m && r.name.toLowerCase() === clean.toLowerCase());
      const base = findPreset(state.preset);
      const basedOn = existing && base?.id === existing.id ? existing.basedOn : base?.name;
      const rig = stateToRig(state, { id: existing?.id, name: clean, mode: m, basedOn });
      const before = userRigs;
      const after = existing ? userRigs.map(r => (r.id === existing.id ? rig : r)) : [...userRigs, rig];
      const prevPreset = state.preset;
      const prevMode = state.mode;
      const apply = (rigs, preset, mode2) => {
        _thumbCache.delete(rig.id);         // overwritten rig → fresh thumbnail
        setRigs(rigs);
        uiOnly((s) => { s.preset = preset; s.mode = mode2; });
      };
      apply(after, rig.id, m);
      recordOp(`save rig "${clean}"`, () => apply(before, prevPreset, prevMode), () => apply(after, rig.id, m));
      return JSON.parse(JSON.stringify(rig));
    },
    /** Rename a saved rig. Undoable. */
    renameRig(id, name) {
      const rig = userRigs.find(r => r.id === id);
      if (!rig) throw new Error(`No saved rig "${id}".`);
      const clean = cleanRigName(name);
      if (!clean) throw new Error('A saved rig needs a name.');
      if (clean === rig.name) return JSON.parse(JSON.stringify(rig));
      if (userRigs.some(r => r.id !== id && r.mode === rig.mode && r.name.toLowerCase() === clean.toLowerCase())) {
        throw new Error(`There is already a rig called "${clean}".`);
      }
      const before = userRigs;
      const after = userRigs.map(r => (r.id === id ? { ...r, name: clean } : r));
      setRigs(after);
      recordOp(`rename rig "${clean}"`, () => setRigs(before), () => setRigs(after));
      return JSON.parse(JSON.stringify(after.find(r => r.id === id)));
    },
    /** Delete a saved rig. The scene keeps its current lights. Undoable. */
    deleteRig(id) {
      const rig = userRigs.find(r => r.id === id);
      if (!rig) throw new Error(`No saved rig "${id}". Saved: ${userRigs.map(r => r.id).join(', ') || 'none'}`);
      const before = userRigs;
      const after = userRigs.filter(r => r.id !== id);
      const wasSelected = state.preset === id;
      const apply = (rigs, selected) => {
        setRigs(rigs);
        if (wasSelected) uiOnly((s) => { s.preset = selected ? id : null; });
      };
      hideCard();
      apply(after, false);
      recordOp(`delete rig "${rig.name}"`, () => apply(before, true), () => apply(after, false));
    },
    /**
     * Add rigs from JSON (e.g. a teammate's exportRigs()). Entries that fail
     * validation are skipped; a matching id is replaced. Undoable.
     * @returns {number} how many rigs were imported
     */
    importRigs(list) {
      if (!Array.isArray(list)) throw new TypeError('importRigs expects an array of rigs.');
      const incoming = list.map(normalizeUserRig).filter(Boolean);
      if (!incoming.length) return 0;
      const ids = new Set(incoming.map(r => r.id));
      const before = userRigs;
      const after = [...userRigs.filter(r => !ids.has(r.id)), ...incoming];
      incoming.forEach(r => _thumbCache.delete(r.id));
      setRigs(after);
      recordOp(`import ${incoming.length} rig${incoming.length === 1 ? '' : 's'}`, () => setRigs(before), () => setRigs(after));
      return incoming.length;
    },
    exportRigs,
    /** Patch one light: { azimuth, elevation, intensity, spread, softness, kelvin, gel, gobo, reach }. */
    setLight(role, patch) {
      if (!ROLES.includes(role)) throw new Error(`Unknown light role "${role}". Use one of: ${ROLES.join(', ')}`);
      editLight(role, patch, `${ROLE_LABELS[role]} light`);
      return studio.getState();
    },
    setEnabled(on) { commit(on ? 'live on' : 'live off', (s) => { s.enabled = !!on; }); },
    setCount(n) {
      commit(`${n}-point`, (s) => {
        s.count = clamp(Math.round(n) || 1, 1, 3);
        if (!activeRoles(s.count).includes(s.active)) s.active = 'key';
      });
    },
    setMode(mode) {
      if (!MODES.some(m => m.id === mode)) throw new Error(`Unknown mode "${mode}". Use studio or cinema.`);
      uiOnly((s) => { s.mode = mode; });
    },
    /** Make a light the one the sliders edit. Picking one the count excludes switches it on. */
    selectLight(role) {
      if (!ROLES.includes(role)) throw new Error(`Unknown light role "${role}". Use one of: ${ROLES.join(', ')}`);
      if (activeRoles(state.count).includes(role)) uiOnly((s) => { s.active = role; });
      else commit(`add ${ROLE_LABELS[role]} light`, (s) => { s.active = role; s.count = ROLES.indexOf(role) + 1; });
    },
    setAmbient(v) {
      if (typeof v !== 'number' || !Number.isFinite(v)) throw new TypeError('ambient must be a finite number.');
      commit('ambient', (s) => { s.ambient = clamp(v, LIMITS.ambient.min, LIMITS.ambient.max); }, 'ambient');
    },
    reaim,
    /**
     * Run several edits as ONE undo step — e.g. an agent applying a preset and
     * then nudging the key. Nested batches fold into the outer one.
     */
    batch(label, fn) {
      const outer = !!gesture;
      beginGesture();
      try { fn(studio); }
      finally {
        if (!outer) {
          if (gesture && gesture.label) gesture.label = label;
          endGesture();
        }
      }
      return studio.getState();
    },
    /** Agent-friendly summary: angles plus the names a photographer would use. */
    describe() {
      const roles = activeRoles(state.count);
      const lights = {};
      for (const role of ROLES) {
        const l = state.lights[role];
        lights[role] = {
          on: roles.includes(role),
          ...l,
          color: lightColorHex(l),
          summary: describeLight(role, l),
          zones: {
            azimuth: azimuthZone(l.azimuth, role),
            side: azimuthSide(l.azimuth) || null,
            elevation: elevationZone(l.elevation),
            spread: spreadZone(l.spread),
            softness: softnessZone(l.softness),
            temperature: l.gel ? 'gel' : kelvinZone(l.kelvin),
          },
        };
      }
      return {
        enabled: state.enabled,
        mode: state.mode,
        count: state.count,
        active: state.active,
        preset: state.preset,
        ratio: lightingRatio(state),
        ambient: state.ambient,
        muteSceneLights: state.muteSceneLights,
        shadows: state.shadows,
        followSelection: state.followSelection,
        followCamera: state.followCamera,
        subject: state.enabled ? { target: frame.target, radius: frame.radius } : null,
        lights,
        presets: allPresets().map(p => ({ id: p.id, name: p.name, mode: p.mode, subtitle: p.subtitle, tag: p.tag, user: !!p.user })),
      };
    },
    /** Subscribe to state changes. Returns an unsubscribe function. */
    onChange(cb) { listeners.add(cb); return () => listeners.delete(cb); },
    /**
     * Per-frame tick (called from ui.update()). Follows the selection and the
     * camera, and adopts edits made to the rig lights by other tools.
     */
    update() {
      if (disposed || !state.enabled) return;
      const edits = rig.readExternalEdits(state, frame);
      if (edits) {
        // Adopt silently — the tool that made the edit already pushed undo.
        state = cloneState(state);
        for (const [role, patch] of Object.entries(edits)) Object.assign(state.lights[role], patch);
        refreshUI();
        renderPreview();
        emit();
      }
      const now = (typeof performance !== 'undefined' ? performance.now() : Date.now());
      // Subject bounds walk every registered object — ~10Hz is plenty to
      // follow a moving selection. Follow-camera is cheap and runs per frame.
      if (!edits && !state.followCamera && now - lastFrameAt < 100) return;
      lastFrameAt = now;
      const next = computeFrame();
      const moved = Math.hypot(next.target.x - frame.target.x, next.target.y - frame.target.y, next.target.z - frame.target.z) > 1e-4
        || Math.abs(next.radius - frame.radius) > 1e-4
        || Math.abs(next.front - frame.front) > 1e-3;
      if (moved || edits) { frame = next; rig.apply(state, frame); }
      if (state.muteSceneLights && now - lastMuteScan > 500) { lastMuteScan = now; muteHostLights(); }
    },
    dispose() {
      if (disposed) return;
      state = { ...state, enabled: false };
      syncScene();
      disposed = true;
      clearTimeout(thumbTimer);
      hideCard();
      card?.remove();
      offChange();
      expandObserver?.disconnect();
      endGesture();
      window.removeEventListener('pointerup', endGesture, true);
      window.removeEventListener('pointercancel', endGesture, true);
      listeners.clear();
      rig.dispose();
      host.removeFolder?.(title);
      if (usingPreviewer && --_previewRefs <= 0) disposeLightingPreviewer();
      if (ui?.lightingStudio === studio) ui.lightingStudio = null;
    },
  };

  refreshUI();
  if (isExpanded()) renderPreview();
  ui.lightingStudio = studio;
  return studio;
}
