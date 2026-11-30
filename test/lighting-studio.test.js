import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  PRESETS, PRESETS_BY_ID, ROLES, LIMITS, GELS,
  wrapDeg, azimuthZone, elevationZone, spreadZone, softnessZone, kelvinZone,
  kelvinToRGB, kelvinToHex, lightColorHex, lightingRatio, describeLight,
  lightPosition, anglesFromPosition, headingFrom,
  defaultState, presetToState, sanitizeLightPatch, activeRoles,
  stateToRig, normalizeUserRig, userRigId, cleanRigName, isUserRigId,
} from '../lighting-presets.js';
import { attachLightingStudio, LightRig } from '../lighting-studio.js';
import { Panel } from '../panel.js';
import { UndoStack } from '../undo-stack.js';
import { runCommand, CommandError } from '../mcp-commands.js';

const near = (a, b, eps = 1e-6) => Math.abs(a - b) < eps;

describe('lighting vocabulary', () => {
  it('wraps angles into [0, 360)', () => {
    expect(wrapDeg(370)).toBe(10);
    expect(wrapDeg(-30)).toBe(330);
    expect(wrapDeg(0)).toBe(0);
  });

  it('names azimuths the way a photographer would', () => {
    expect(azimuthZone(0)).toBe('Front');
    expect(azimuthZone(315)).toBe('Front ¾');
    expect(azimuthZone(90)).toBe('Side');
    expect(azimuthZone(225)).toBe('Kicker');
    expect(azimuthZone(162, 'rim')).toBe('Back rim');
    expect(azimuthZone(180, 'key')).toBe('Back');
    expect(describeLight('rim', { azimuth: 162 })).toBe('Rim · 162° · Back rim');
  });

  it('names elevation, spread, softness and temperature', () => {
    expect(elevationZone(-15)).toBe('Low');
    expect(elevationZone(34)).toBe('Eye');
    expect(elevationZone(45)).toBe('High');
    expect(elevationZone(80)).toBe('Top');
    expect(spreadZone(10)).toBe('Snoot');
    expect(spreadZone(24)).toBe('Spot');
    expect(spreadZone(60)).toBe('Flood');
    expect(spreadZone(120)).toBe('Wash');
    expect(softnessZone(0.1)).toBe('Hard');
    expect(softnessZone(0.9)).toBe('Soft');
    expect(kelvinZone(1900)).toBe('Candle');
    expect(kelvinZone(3200)).toBe('Tungsten');
    expect(kelvinZone(5600)).toBe('Daylight');
  });

  it('converts Kelvin to a black-body colour', () => {
    const warm = kelvinToRGB(2000);
    const day = kelvinToRGB(6600);
    const cool = kelvinToRGB(10000);
    expect(warm.r).toBe(1);
    expect(warm.b).toBeLessThan(0.3);               // candle: very little blue
    expect(day.r).toBeGreaterThan(0.95);
    expect(day.b).toBeGreaterThan(0.9);             // ~6600K is near-white
    expect(cool.b).toBe(1);
    expect(cool.r).toBeLessThan(0.9);               // blue sky: red falls off
    expect(kelvinToHex(6600)).toMatch(/^#f[0-9a-f]f[0-9a-f]f[0-9a-f]$/);
  });

  it('lets a gel override the Kelvin colour', () => {
    expect(lightColorHex({ kelvin: 3200, gel: '#ff00aa' })).toBe('#ff00aa');
    expect(lightColorHex({ kelvin: 3200, gel: null })).toBe(kelvinToHex(3200));
  });

  it('reports the key:fill ratio only when there is a fill', () => {
    const s = defaultState();
    s.lights.key.intensity = 4; s.lights.fill.intensity = 1;
    expect(lightingRatio(s)).toBe('4:1');
    s.lights.fill.intensity = 2.5;
    expect(lightingRatio(s)).toBe('1.6:1');
    s.count = 1;
    expect(lightingRatio(s)).toBeNull();
  });
});

describe('spherical placement', () => {
  const target = { x: 1, y: 0.5, z: -2 };

  it('round-trips angles through a world position', () => {
    for (const [az, el, front] of [[0, 0, 0], [315, 40, 30], [162, -20, -75], [90, 85, 200]]) {
      const p = lightPosition({ azimuth: az, elevation: el, distance: 5 }, target, front);
      const back = anglesFromPosition(p, target, front);
      expect(near(back.distance, 5)).toBe(true);
      expect(near(back.elevation, el, 1e-6)).toBe(true);
      expect(near(wrapDeg(back.azimuth - az + 180) - 180, 0, 1e-6)).toBe(true);
    }
  });

  it('puts azimuth 0 on the camera side and 90 on camera right', () => {
    const camera = new THREE.PerspectiveCamera();
    camera.position.set(6, 3, 4);
    camera.lookAt(target.x, target.y, target.z);
    camera.updateMatrixWorld();
    const front = headingFrom(camera.position, target);

    const toCam = new THREE.Vector3().subVectors(camera.position, new THREE.Vector3(target.x, target.y, target.z)).setY(0).normalize();
    const camRight = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion).setY(0).normalize();
    const dir = (az) => {
      const p = lightPosition({ azimuth: az, elevation: 0, distance: 1 }, target, front);
      return new THREE.Vector3(p.x - target.x, 0, p.z - target.z).normalize();
    };
    expect(dir(0).dot(toCam)).toBeCloseTo(1, 6);
    expect(dir(90).dot(camRight)).toBeCloseTo(1, 6);
    expect(dir(180).dot(toCam)).toBeCloseTo(-1, 6);
  });
});

describe('presets', () => {
  it('have unique ids, both libraries, and in-range values', () => {
    expect(new Set(PRESETS.map(p => p.id)).size).toBe(PRESETS.length);
    expect(PRESETS.filter(p => p.mode === 'studio').length).toBeGreaterThanOrEqual(12);
    expect(PRESETS.filter(p => p.mode === 'cinema').length).toBeGreaterThanOrEqual(12);
    for (const p of PRESETS) {
      expect(p.name && p.subtitle && p.tag && p.description, p.id).toBeTruthy();
      expect([1, 2, 3]).toContain(p.count);
      for (const role of activeRoles(p.count)) {
        const l = p[role];
        expect(l, `${p.id}.${role}`).toBeTruthy();
        // sanitize() is the identity for a well-formed preset light.
        const clean = sanitizeLightPatch(l);
        for (const k of ['elevation', 'intensity', 'spread', 'softness', 'kelvin']) {
          expect(clean[k], `${p.id}.${role}.${k}`).toBe(l[k]);
        }
      }
    }
  });

  it('carries the studio rigs from the reference design', () => {
    for (const id of ['softbox', 'rembrandt', 'chiaroscuro', 'rim-backlit', 'ring-flash', 'high-key',
      'split-side', 'butterfly', 'optical-snoot', 'strip-rim', 'cross-gelled', 'underlit', 'gobo-louver']) {
      expect(PRESETS_BY_ID[id]?.mode, id).toBe('studio');
    }
    expect(PRESETS_BY_ID['rim-backlit'].subtitle).toBe('Twin edge halos');
    expect(PRESETS_BY_ID['rim-backlit'].tag).toBe('Contour');
  });

  it('folds into a state without touching view settings', () => {
    const base = { ...defaultState(), mode: 'cinema', subject: 'cube', active: 'rim', shadows: false };
    const s = presetToState(PRESETS_BY_ID['split-side'], base);
    expect(s.preset).toBe('split-side');
    expect(s.count).toBe(1);
    expect(s.mode).toBe('cinema');
    expect(s.subject).toBe('cube');
    expect(s.shadows).toBe(false);
    expect(s.active).toBe('key');                   // rim isn't part of a 1-point rig
    expect(s.lights.key.azimuth).toBe(270);
    expect(s.lights.key.gobo).toBe('none');
  });
});

describe('sanitizeLightPatch', () => {
  it('clamps numbers and wraps azimuth', () => {
    expect(sanitizeLightPatch({ azimuth: -90, elevation: 200, intensity: -1, kelvin: 99999 }))
      .toEqual({ azimuth: 270, elevation: LIMITS.elevation.max, intensity: 0, kelvin: LIMITS.kelvin.max });
  });

  it('refuses non-numbers instead of writing NaN into a light', () => {
    expect(() => sanitizeLightPatch({ intensity: 'bright' })).toThrow(/finite number/);
    expect(() => sanitizeLightPatch({ azimuth: NaN })).toThrow(/finite number/);
  });

  it('resolves gel ids and rejects junk', () => {
    expect(sanitizeLightPatch({ gel: 'cto' }).gel).toBe(GELS.find(g => g.id === 'cto').color);
    expect(sanitizeLightPatch({ gel: '#AABBCC' }).gel).toBe('#aabbcc');
    expect(sanitizeLightPatch({ gel: 'none' }).gel).toBeNull();
    expect(() => sanitizeLightPatch({ gel: 'orange-ish' })).toThrow(/gel must be/);
    expect(() => sanitizeLightPatch({ gobo: 'stars' })).toThrow(/gobo must be one of/);
  });
});

describe('LightRig', () => {
  it('places, colours and shapes the spots from a state', () => {
    const rig = new LightRig();
    const s = presetToState(PRESETS_BY_ID['cross-gelled']);
    const frame = { target: { x: 0, y: 1, z: 0 }, radius: 1, front: 0 };
    rig.apply(s, frame);
    const key = rig.lights.key;
    const back = anglesFromPosition(key.position, frame.target, 0);
    expect(back.azimuth).toBeCloseTo(300, 6);
    expect(back.elevation).toBeCloseTo(25, 6);
    expect(back.distance).toBeCloseTo(4.5, 6);
    expect(key.angle).toBeCloseTo((45 / 2) * Math.PI / 180, 6);
    expect('#' + key.color.getHexString()).toBe('#ff9a3c');
    expect(key.castShadow).toBe(true);
    expect(rig.lights.fill.castShadow).toBe(false);
    expect(rig.group.userData.__duiIgnore).toBe(true);   // scanner must skip it
  });

  it('switches off the lights the count excludes', () => {
    const rig = new LightRig();
    const s = presetToState(PRESETS_BY_ID['split-side']);
    rig.apply(s, { target: { x: 0, y: 0, z: 0 }, radius: 1, front: 0 });
    expect(rig.lights.key.intensity).toBeGreaterThan(0);
    expect(rig.lights.fill.intensity).toBe(0);
    expect(rig.lights.rim.visible).toBe(false);
  });

  it('reads back edits made to the lights by other tools', () => {
    const rig = new LightRig();
    const s = presetToState(PRESETS_BY_ID.softbox);
    const frame = { target: { x: 0, y: 0, z: 0 }, radius: 1, front: 0 };
    rig.apply(s, frame);
    expect(rig.readExternalEdits(s, frame)).toBeNull();
    rig.lights.rim.position.set(0, 0, -9);           // dragged straight behind
    rig.lights.key.intensity = 7;
    const edits = rig.readExternalEdits(s, frame);
    expect(edits.rim.azimuth).toBeCloseTo(180, 6);
    expect(edits.rim.elevation).toBeCloseTo(0, 6);
    expect(edits.rim.reach).toBeCloseTo(2, 6);
    expect(edits.key).toEqual({ intensity: 7 });
  });
});

// ── The mounted studio ──────────────────────────────────────────────────────

/** Just enough of SceneObjectManager for the studio: register, remove, events. */
function fakeObjectManager(scene, camera) {
  const listeners = {};
  const om = {
    scene, camera, objects: {}, activeName: null, _listeners: listeners,
    on(ev, cb) { (listeners[ev] ||= []).push(cb); },
    emit(ev, ...a) { (listeners[ev] || []).forEach(cb => cb(...a)); },
    register(name, object) { om.objects[name] = { object, kind: 'mesh' }; },
    registerLight(name, light) { om.objects[name] = { object: light, kind: 'light' }; om.emit('register', name, light); },
    remove(name) {
      const e = om.objects[name];
      if (!e) return;
      e.object.parent?.remove(e.object);
      delete om.objects[name];
      om.emit('remove', name, e.object);
    },
    getObject: (n) => om.objects[n]?.object || null,
    getNames: () => Object.keys(om.objects),
    has: (n) => !!om.objects[n],
    kindOf: (n) => om.objects[n]?.kind || null,
  };
  return om;
}

describe('attachLightingStudio', () => {
  let scene, camera, panel, ui, studio, sun, ambient, cube;

  beforeEach(() => {
    localStorage.clear();
    scene = new THREE.Scene();
    camera = new THREE.PerspectiveCamera();
    camera.position.set(0, 2, 8);
    cube = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), new THREE.MeshStandardMaterial());
    cube.position.set(0, 1, 0);
    sun = new THREE.DirectionalLight(0xffffff, 1.5);
    ambient = new THREE.AmbientLight(0xffffff, 0.4);
    scene.add(cube, sun, ambient);
    panel = new Panel({ title: 'Inspector' });
    const om = fakeObjectManager(scene, camera);
    om.register('Cube', cube);
    // Mirror createGhostPanel: the outliner's remove → "delete" undo entry.
    ui = { panel, objectManager: om, _undo: new UndoStack({ coalesceMs: 350 }) };
    om.on('remove', (name) => {
      if (ui._undo._suppress) return;
      ui._undo.push({ label: `delete ${name}`, undo: () => {}, redo: () => {} });
    });
    panel.ui = ui;
    studio = attachLightingStudio(ui, { panel, scene, camera });
  });

  afterEach(() => {
    studio?.dispose();
    panel.dispose();
    document.querySelectorAll('.dui-lstudio-card').forEach(el => el.remove());
  });

  it('mounts collapsed, exposes itself on ui, and leaves the scene alone until Live', () => {
    expect(ui.lightingStudio).toBe(studio);
    expect(studio.folder.element.classList.contains('dui-collapsed')).toBe(true);
    expect(scene.getObjectByName('Lighting Studio')).toBeUndefined();
    expect(sun.intensity).toBe(1.5);
    expect(document.querySelectorAll('.dui-lstudio-tile[data-preset]').length)
      .toBe(PRESETS.filter(p => p.mode === 'studio').length);
    expect(document.querySelector('.dui-lstudio-save')).toBeTruthy();
  });

  it('applies a preset: rig goes live, host lights mute, rig lights reach the outliner', () => {
    studio.applyPreset('rembrandt');
    expect(studio.getState().enabled).toBe(true);
    expect(scene.getObjectByName('Lighting Studio')).toBeTruthy();
    expect(sun.intensity).toBe(0);
    expect(ambient.intensity).toBe(0);
    expect(ui.objectManager.getNames()).toEqual(expect.arrayContaining(['Key Light', 'Fill Light']));
    expect(ui.objectManager.has('Rim Light')).toBe(false);          // 2-point rig
    expect(document.querySelector('[data-preset="rembrandt"]').classList.contains('dui-selected')).toBe(true);
    // Aimed at the cube, from the side of the camera.
    const a = anglesFromPosition(studio.rig.lights.key.position, cube.position, headingFrom(camera.position, cube.position));
    expect(a.azimuth).toBeCloseTo(318, 4);
  });

  it('undo of a preset restores the host lights and removes the rig', () => {
    studio.applyPreset('chiaroscuro');
    expect(sun.intensity).toBe(0);
    ui._undo.undo();
    expect(studio.getState().enabled).toBe(false);
    expect(sun.intensity).toBe(1.5);
    expect(ambient.intensity).toBe(0.4);
    expect(scene.getObjectByName('Lighting Studio')).toBeUndefined();
    expect(ui.objectManager.has('Key Light')).toBe(false);
    ui._undo.redo();
    expect(sun.intensity).toBe(0);
    expect(ui.objectManager.has('Key Light')).toBe(true);
  });

  it('does not leave outliner "delete" entries behind when the rig unregisters lights', () => {
    studio.applyPreset('softbox');
    studio.setEnabled(false);
    expect(ui._undo._past.map(c => c.label)).toEqual(['Lighting: Softbox', 'Lighting: live off']);
  });

  it('drives the active light from the Folder sliders, with undo restoring that light', () => {
    studio.applyPreset('softbox');
    const intensity = studio.folder.get('Intensity');
    // The path set_control takes: setValue + the committed handler.
    intensity.setValue(7);
    intensity._onChange(7);
    expect(studio.rig.lights.key.intensity).toBe(7);

    studio.selectLight('rim');
    expect(intensity.getValue()).toBe(PRESETS_BY_ID.softbox.rim.intensity);  // sliders follow the selection
    ui._undo.undo();
    // Undo puts back the KEY's intensity even though Rim is selected now.
    expect(studio.getState().lights.key.intensity).toBe(PRESETS_BY_ID.softbox.key.intensity);
    expect(studio.getState().active).toBe('key');
  });

  it('formats slider readouts in lighting vocabulary', () => {
    studio.setLight('key', { elevation: 34, spread: 24, kelvin: 3200 });
    const text = (label) => [...studio.folder.body.querySelectorAll('.dui-slider')]
      .find(el => el.querySelector('.dui-slider-label')?.textContent === label)
      ?.querySelector('.dui-slider-value').textContent;
    expect(text('Light angle')).toBe('34° · Eye');
    expect(text('Beam spread')).toBe('24° · Spot');
    expect(text('Temperature')).toBe('3200 K · Tungsten');
    expect(document.querySelector('.dui-lstudio-caption').textContent).toBe('Key · 315° · Front ¾');
  });

  it('clicking a role excluded by the count switches it on', () => {
    studio.applyPreset('split-side');
    document.querySelector('.dui-lstudio-role[data-role="rim"]').click();
    expect(studio.getState().count).toBe(3);
    expect(studio.getState().active).toBe('rim');
    expect(ui.objectManager.has('Rim Light')).toBe(true);
  });

  it('elevation shortcuts and gel swatches edit the active light', () => {
    studio.applyPreset('softbox');
    document.querySelector('[data-elev="top"]').click();
    expect(studio.getState().lights.key.elevation).toBe(80);
    document.querySelector('[data-gel="ctb"]').click();
    expect(studio.getState().lights.key.gel).toBe(GELS.find(g => g.id === 'ctb').color);
    expect('#' + studio.rig.lights.key.color.getHexString()).toBe(GELS.find(g => g.id === 'ctb').color);
  });

  it('switches preset libraries without an undo step', () => {
    const before = ui._undo._past.length;
    document.querySelector('[data-mode="cinema"]').click();
    expect(studio.getState().mode).toBe('cinema');
    expect(document.querySelector('[data-preset="film-noir"]')).toBeTruthy();
    expect(document.querySelector('[data-preset="softbox"]')).toBeNull();
    expect(ui._undo._past.length).toBe(before);
  });

  it('adopts a gizmo move of a rig light on update()', () => {
    studio.applyPreset('softbox');
    const key = studio.rig.lights.key;
    key.position.y += 3;
    studio.update();
    const el = studio.getState().lights.key.elevation;
    expect(el).toBeGreaterThan(PRESETS_BY_ID.softbox.key.elevation);
    expect(key.position.y).toBeGreaterThan(0);                  // not snapped back
  });

  it('keeps a light the user re-lit while muted', () => {
    studio.applyPreset('softbox');
    sun.intensity = 0.7;                                        // user turned it back on
    studio.setEnabled(false);
    expect(sun.intensity).toBe(0.7);
    expect(ambient.intensity).toBe(0.4);
  });

  it('batches several edits into one undo step', () => {
    studio.batch('agent', (s) => {
      s.applyPreset('golden-hour');
      s.setLight('rim', { intensity: 5 });
      s.setAmbient(0.5);
    });
    expect(ui._undo._past.length).toBe(1);
    ui._undo.undo();
    expect(studio.getState().enabled).toBe(false);
    expect(studio.getState().ambient).toBe(defaultState().ambient);
  });

  it('dispose restores the scene and removes the folder', () => {
    studio.applyPreset('neon-dusk');
    studio.dispose();
    expect(sun.intensity).toBe(1.5);
    expect(scene.getObjectByName('Lighting Studio')).toBeUndefined();
    expect(panel.getFolder('Lighting Studio')).toBeUndefined();
    expect(ui.lightingStudio).toBeNull();
    studio = null;
  });

  describe('over MCP', () => {
    it('get_lighting describes the rig in words', () => {
      studio.applyPreset('rim-backlit');
      const d = runCommand(ui, 'get_lighting');
      expect(d.enabled).toBe(true);
      expect(d.preset).toBe('rim-backlit');
      expect(d.lights.rim.summary).toBe('Rim · 210° · Kicker');
      expect(d.presets.length).toBe(PRESETS.length);
    });

    it('set_lighting applies a preset plus edits as one undo step', () => {
      const d = runCommand(ui, 'set_lighting', { preset: 'film-noir', count: 2, role: 'fill', light: { intensity: 0.8, gel: 'ctb' } });
      expect(d.preset).toBe('film-noir');
      expect(d.count).toBe(2);
      expect(d.active).toBe('fill');
      expect(d.lights.fill.intensity).toBe(0.8);
      expect(ui._undo._past.length).toBe(1);
      runCommand(ui, 'undo');
      expect(studio.getState().enabled).toBe(false);
    });

    it('set_lighting refuses bad input with the fix in the message, changing nothing', () => {
      expect(() => runCommand(ui, 'set_lighting', { preset: 'moody' })).toThrow(/Known: softbox/);
      expect(() => runCommand(ui, 'set_lighting', { light: { intensity: 2 } })).toThrow(/needs `role`/);
      expect(() => runCommand(ui, 'set_lighting', { role: 'key', light: { intensity: 'lots' } })).toThrow(CommandError);
      expect(() => runCommand(ui, 'set_lighting', {})).toThrow(/Nothing to change/);
      expect(ui._undo._past.length).toBe(0);
      expect(studio.getState().enabled).toBe(false);
    });

    it('is refused on a read-only bridge', () => {
      expect(() => runCommand(ui, 'set_lighting', { preset: 'softbox' }, { readOnly: true })).toThrow(/read-only/);
    });
  });
});

describe('roles', () => {
  it('are key, fill, rim in count order', () => {
    expect(ROLES).toEqual(['key', 'fill', 'rim']);
    expect(activeRoles(1)).toEqual(['key']);
    expect(activeRoles(2)).toEqual(['key', 'fill']);
    expect(activeRoles(5)).toEqual(['key', 'fill', 'rim']);
  });
});

// ── Saved rigs ──────────────────────────────────────────────────────────────

describe('user rig data', () => {
  it('namespaces ids so a saved rig can never shadow a built-in', () => {
    const id = userRigId('Rembrandt', () => 0.5);
    expect(id).toMatch(/^user:rembrandt-[0-9a-z]{4}$/);
    expect(isUserRigId(id)).toBe(true);
    expect(isUserRigId('rembrandt')).toBe(false);
    expect(userRigId('  ✨  ', () => 0)).toMatch(/^user:rig-/);
  });

  it('cleans names', () => {
    expect(cleanRigName('  Moody   key  ')).toBe('Moody key');
    expect(cleanRigName('   ')).toBeNull();
    expect(cleanRigName('x'.repeat(80))).toHaveLength(40);
  });

  it('captures every light and round-trips through JSON', () => {
    const s = presetToState(PRESETS_BY_ID['cross-gelled']);
    s.lights.rim.gobo = 'dots';
    const rig = stateToRig(s, { name: 'Club', basedOn: 'Cross-gelled' });
    expect(rig.user).toBe(true);
    expect(rig.tag).toBe('Mine');
    expect(rig.subtitle).toBe('3 pt · Front ¾ key, Eye');
    expect(rig.description).toMatch(/^Saved from Cross-gelled\. Key · 300°/);
    expect(rig.rim.gobo).toBe('dots');
    const back = normalizeUserRig(JSON.parse(JSON.stringify(rig)));
    expect(back).toEqual(rig);
    // A saved rig applies exactly like a built-in.
    expect(presetToState(back).lights).toEqual(presetToState(rig).lights);
  });

  it('names known gels in the description and keeps custom ones as hex', () => {
    const s = presetToState(PRESETS_BY_ID.softbox);
    s.lights.key.gel = GELS.find(g => g.id === 'magenta').color;
    s.lights.fill.gel = GELS.find(g => g.id === 'cto').color;
    s.lights.rim.gel = '#123456';
    const d = stateToRig(s, { name: 'Gels' }).description;
    expect(d).toContain('magenta gel');
    expect(d).toContain('CTO gel');
    expect(d).toContain('#123456 gel');
  });

  it('drops anything it cannot trust', () => {
    const good = stateToRig(defaultState(), { name: 'Ok' });
    expect(normalizeUserRig(null)).toBeNull();
    expect(normalizeUserRig({ ...good, id: 'softbox' })).toBeNull();          // not in the user namespace
    expect(normalizeUserRig({ ...good, mode: 'theatre' })).toBeNull();
    expect(normalizeUserRig({ ...good, name: '' })).toBeNull();
    expect(normalizeUserRig({ ...good, count: 7 })).toBeNull();
    expect(normalizeUserRig({ ...good, fill: undefined })).toBeNull();
    expect(normalizeUserRig({ ...good, key: { ...good.key, intensity: 'lots' } })).toBeNull();
    expect(normalizeUserRig({ ...good, key: { ...good.key, gobo: 'stars' } })).toBeNull();
    // Out-of-range numbers are clamped rather than dropped.
    expect(normalizeUserRig({ ...good, key: { ...good.key, intensity: 999 } }).key.intensity).toBe(LIMITS.intensity.max);
  });
});

describe('saving your own rigs', () => {
  let scene, camera, panel, ui, studio, sun;
  const KEY = 'ghost-panel-lighting-rigs';

  function mount(opts = {}) {
    panel = new Panel({ title: 'Inspector' });
    const om = fakeObjectManager(scene, camera);
    ui = { panel, objectManager: om, _undo: new UndoStack({ coalesceMs: 350 }) };
    panel.ui = ui;
    studio = attachLightingStudio(ui, { panel, scene, camera, ...opts });
    return studio;
  }
  function unmount() {
    studio?.dispose();
    panel?.dispose();
    studio = null;
  }
  const stored = () => JSON.parse(localStorage.getItem(KEY) || '[]');
  const tile = (id) => document.querySelector(`.dui-lstudio-tile[data-preset="${id}"]`);

  beforeEach(() => {
    localStorage.clear();
    scene = new THREE.Scene();
    camera = new THREE.PerspectiveCamera();
    camera.position.set(0, 2, 8);
    sun = new THREE.DirectionalLight(0xffffff, 1.5);
    scene.add(sun);
    mount();
  });
  afterEach(() => {
    unmount();
    document.querySelectorAll('.dui-lstudio-card').forEach(el => el.remove());
  });

  it('saves the current lights as a selected tile in the current library', () => {
    studio.applyPreset('rembrandt');
    studio.setLight('key', { intensity: 6.5, gel: 'cto' });
    const rig = studio.saveRig('Warm Rembrandt');

    expect(rig.id).toMatch(/^user:warm-rembrandt-/);
    expect(rig.mode).toBe('studio');
    expect(rig.basedOn).toBe('Rembrandt');
    expect(rig.key.intensity).toBe(6.5);
    expect(studio.getState().preset).toBe(rig.id);
    const el = tile(rig.id);
    expect(el.classList.contains('dui-lstudio-tile-user')).toBe(true);
    expect(el.classList.contains('dui-selected')).toBe(true);
    expect(el.textContent).toContain('Warm Rembrandt');
    // The Save tile always stays last.
    expect(document.querySelector('.dui-lstudio-grid').lastElementChild.classList.contains('dui-lstudio-save')).toBe(true);
    expect(stored().map(r => r.id)).toEqual([rig.id]);
  });

  it('applies a saved rig exactly, and survives a remount', () => {
    studio.applyPreset('softbox');
    studio.setLight('rim', { azimuth: 200, elevation: 22, kelvin: 3100, gobo: 'window' });
    const rig = studio.saveRig('Window rim');
    studio.applyPreset('split-side');

    unmount();
    mount();
    expect(studio.presets.some(p => p.id === rig.id && p.user)).toBe(true);
    studio.applyPreset(rig.id);
    const rim = studio.getState().lights.rim;
    expect([rim.azimuth, rim.elevation, rim.kelvin, rim.gobo]).toEqual([200, 22, 3100, 'window']);
    expect(studio.getState().count).toBe(3);
    expect(studio.getState().enabled).toBe(true);
  });

  it('overwrites a rig saved under the same name, keeping its id', () => {
    const first = studio.saveRig('Mine');
    studio.setLight('key', { intensity: 9 });
    const second = studio.saveRig('mine');
    expect(second.id).toBe(first.id);
    expect(studio.rigs).toHaveLength(1);
    expect(studio.rigs[0].key.intensity).toBe(9);
  });

  it('save, rename and delete are each one undo step', () => {
    const rig = studio.saveRig('A');
    studio.renameRig(rig.id, 'B');
    studio.deleteRig(rig.id);
    expect(studio.rigs).toHaveLength(0);
    expect(stored()).toEqual([]);

    ui._undo.undo();                                   // undelete
    expect(studio.rigs.map(r => r.name)).toEqual(['B']);
    expect(studio.getState().preset).toBe(rig.id);    // reselected
    ui._undo.undo();                                   // unrename
    expect(studio.rigs.map(r => r.name)).toEqual(['A']);
    ui._undo.undo();                                   // unsave
    expect(studio.rigs).toHaveLength(0);
    expect(stored()).toEqual([]);
    ui._undo.redo();
    expect(stored().map(r => r.name)).toEqual(['A']);
  });

  it('deleting a rig leaves the scene lit as it was', () => {
    studio.applyPreset('chiaroscuro');
    const rig = studio.saveRig('Dark');
    const before = studio.rig.lights.key.intensity;
    tile(rig.id).querySelector('[data-del]').click();
    expect(tile(rig.id)).toBeNull();
    expect(studio.getState().enabled).toBe(true);
    expect(studio.rig.lights.key.intensity).toBe(before);
    expect(sun.intensity).toBe(0);
  });

  it('names a new rig inline: Enter saves, Escape cancels', () => {
    studio.applyPreset('butterfly');
    document.querySelector('.dui-lstudio-save').click();
    let input = document.querySelector('.dui-lstudio-name-input');
    expect(input.value).toBe('My Butterfly');           // suggested from the preset
    expect(document.activeElement).toBe(input);
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(document.querySelector('.dui-lstudio-name-input')).toBeNull();
    expect(studio.rigs).toHaveLength(0);

    document.querySelector('.dui-lstudio-save').click();
    input = document.querySelector('.dui-lstudio-name-input');
    input.value = 'Glam';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(studio.rigs.map(r => r.name)).toEqual(['Glam']);
    expect(document.querySelector('.dui-lstudio-name-input')).toBeNull();
  });

  it('typing a name does not reach the panel\'s keyboard shortcuts', () => {
    const seen = [];
    const onKey = (e) => seen.push(e.key);
    window.addEventListener('keydown', onKey);
    document.querySelector('.dui-lstudio-save').click();
    document.querySelector('.dui-lstudio-name-input')
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'g', bubbles: true }));
    window.removeEventListener('keydown', onKey);
    expect(seen).toEqual([]);
  });

  it('suggests a name that is not taken yet', () => {
    studio.applyPreset('softbox');
    studio.saveRig('My Softbox');
    studio.applyPreset('softbox');
    document.querySelector('.dui-lstudio-save').click();
    expect(document.querySelector('.dui-lstudio-name-input').value).toBe('My Softbox 2');
  });

  it('renames on double-click', () => {
    const rig = studio.saveRig('Old');
    tile(rig.id).dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    const input = document.querySelector('.dui-lstudio-name-input');
    expect(input.value).toBe('Old');
    input.value = 'New';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(studio.rigs.map(r => r.name)).toEqual(['New']);
    expect(studio.rigs[0].id).toBe(rig.id);
  });

  it('refuses a rename onto another rig\'s name', () => {
    const a = studio.saveRig('A');
    studio.saveRig('B');
    expect(() => studio.renameRig(a.id, 'b')).toThrow(/already a rig called/);
  });

  it('keeps each library separate', () => {
    studio.saveRig('Studio one');
    studio.setMode('cinema');
    const c = studio.saveRig('Cinema one');
    expect(c.mode).toBe('cinema');
    expect(tile(c.id)).toBeTruthy();
    expect(document.querySelectorAll('.dui-lstudio-tile-user')).toHaveLength(1);
  });

  it('ignores corrupt storage instead of failing to mount', () => {
    unmount();
    const good = stateToRig(defaultState(), { name: 'Survivor' });
    localStorage.setItem(KEY, JSON.stringify([{ id: 'user:x', name: 'Broken', mode: 'studio', count: 2, key: { intensity: NaN } }, good, 'junk']));
    mount();
    expect(studio.rigs.map(r => r.name)).toEqual(['Survivor']);
    unmount();
    localStorage.setItem(KEY, '{not json');
    expect(() => mount()).not.toThrow();
    expect(studio.rigs).toEqual([]);
  });

  it('can keep rigs in memory only, and reports changes to the host', () => {
    unmount();
    const seen = [];
    mount({ storageKey: false, onRigsChange: (rigs) => seen.push(rigs.map(r => r.name)) });
    studio.saveRig('Ephemeral');
    expect(localStorage.getItem(KEY)).toBeNull();
    expect(seen).toEqual([['Ephemeral']]);
  });

  it('exports and imports a library', () => {
    studio.saveRig('One');
    studio.saveRig('Two');
    const json = studio.exportRigs();
    unmount();
    localStorage.clear();
    mount();
    expect(studio.importRigs([...json, { nope: true }])).toBe(2);
    expect(studio.rigs.map(r => r.name)).toEqual(['One', 'Two']);
    expect(studio.importRigs(json)).toBe(2);           // same ids replace, no duplicates
    expect(studio.rigs).toHaveLength(2);
    ui._undo.undo();
    ui._undo.undo();
    expect(studio.rigs).toHaveLength(0);
  });

  describe('over MCP', () => {
    it('set_lighting save_as keeps the result, as one undo step with the edits', () => {
      const d = runCommand(ui, 'set_lighting', {
        preset: 'golden-hour', role: 'key', light: { kelvin: 2200 }, save_as: 'Late sun',
      });
      const saved = d.presets.find(p => p.user);
      expect(saved).toMatchObject({ name: 'Late sun', mode: 'cinema', tag: 'Mine' });
      expect(studio.rigs[0].key.kelvin).toBe(2200);
      expect(ui._undo._past).toHaveLength(1);
      runCommand(ui, 'undo');
      expect(studio.rigs).toHaveLength(0);
      expect(studio.getState().enabled).toBe(false);
    });

    it('applies a saved rig by its id', () => {
      const rig = studio.saveRig('Agent pick');
      studio.applyPreset('softbox');
      const d = runCommand(ui, 'set_lighting', { preset: rig.id });
      expect(d.preset).toBe(rig.id);
    });

    it('refuses an empty save_as', () => {
      expect(() => runCommand(ui, 'set_lighting', { save_as: '   ' })).toThrow(/non-empty rig name/);
      expect(studio.rigs).toHaveLength(0);
    });
  });
});
