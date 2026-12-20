/**
 * DialKit-inspired controls — physical-feeling input widgets for Three.js,
 * WebGL, animation curves, and timelines. Themed via the same CSS variables
 * as the rest of Ghost Panel, so they automatically pick up Liquid Glass styling.
 *
 * Reference: https://joshpuckett.me/dialkit
 *
 * Widgets:
 *   - createDial        — rotary knob, drag in an arc to change value
 *   - createCurveEditor — bezier easing/animation curve editor with control points
 *   - createTimeline    — scrubber with play/pause + loop + onUpdate(time)
 *   - createStepper     — discrete +/- buttons for ints / enums
 *   - createXYPad       — 2D position field (e.g. mouse-look or audio pan)
 *   - createRange       — dual-handle [min, max] band slider
 *   - createAngle       — rotary degree picker (Shift snaps to 15°)
 *   - createSeed        — integer field with a "roll" randomize button
 *   - createMonitor     — read-only live sparkline of a sampled value
 *   - createSpring      — physics spring editor (duration + bounce) with preview
 *   - createAnchor      — transform-origin / 9-point position picker
 *   - createGradient    — multi-stop linear-gradient editor
 */

import { icons } from './icons.js';
import { clamp } from './utils.js';

// ─── Math utils ──────────────────────────────────────────────────────────
const lerp  = (a, b, t)   => a + (b - a) * t;
const tau   = Math.PI * 2;

/** Number of decimal places implied by a step value (e.g. 0.01 → 2). */
function decimalsFor(step) {
  const str = String(step);
  const i = str.indexOf('.');
  return i < 0 ? 0 : str.length - i - 1;
}

/** Coerce any CSS color string to a `#rrggbb` hex a native color input accepts.
 *  Handles #rgb / #rrggbb and falls back to black for anything exotic. */
function hexNormalize(c) {
  if (typeof c !== 'string') return '#000000';
  let s = c.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(s)) return s.toLowerCase();
  if (/^#[0-9a-fA-F]{3}$/.test(s)) {
    return ('#' + s[1] + s[1] + s[2] + s[2] + s[3] + s[3]).toLowerCase();
  }
  return '#000000';
}

/** Linear-interpolate two hex colors in sRGB. t in [0,1]. */
function hexLerp(a, b, t) {
  const pa = hexNormalize(a), pb = hexNormalize(b);
  const na = parseInt(pa.slice(1), 16), nb = parseInt(pb.slice(1), 16);
  const ar = (na >> 16) & 255, ag = (na >> 8) & 255, ab = na & 255;
  const br = (nb >> 16) & 255, bg = (nb >> 8) & 255, bb = nb & 255;
  const r = Math.round(lerp(ar, br, t));
  const g = Math.round(lerp(ag, bg, t));
  const bl = Math.round(lerp(ab, bb, t));
  return '#' + [r, g, bl].map(v => v.toString(16).padStart(2, '0')).join('');
}

function rowEl(label, tooltip) {
  const el = document.createElement('div');
  el.className = 'dui-row dui-row-block';
  if (tooltip) el.dataset.tooltip = tooltip;
  if (label !== null && label !== undefined) {
    const lbl = document.createElement('label');
    lbl.textContent = label;
    el.appendChild(lbl);
  }
  return el;
}

// ─── DIAL ────────────────────────────────────────────────────────────────
/**
 * Rotary knob. Drag tangentially around the center (or just up/down) to
 * change value. Hold Shift for fine adjustment.
 *
 * opts: { min, max, step, value, onChange, tooltip, size, suffix }
 */
export function createDial(label, opts = {}) {
  const {
    min = 0, max = 1, step = 0.01, value = 0.5,
    onChange = () => {},
    tooltip, size = 56, suffix = '',
    arc = 270, // total sweep degrees (e.g. 270 = ~3/4 circle)
  } = opts;

  const wrap = rowEl(label, tooltip);
  wrap.classList.add('dui-dial-row');

  // Container for dial + value
  const right = document.createElement('div');
  right.className = 'dui-dial-wrap';

  // SVG knob
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const r = size / 2;
  const inset = 6;
  const trackR = r - inset;
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('width', size); svg.setAttribute('height', size);
  svg.setAttribute('viewBox', `0 0 ${size} ${size}`);
  svg.classList.add('dui-dial-svg');

  // Background ring track
  const tBg = document.createElementNS(SVG_NS, 'circle');
  tBg.setAttribute('cx', r); tBg.setAttribute('cy', r); tBg.setAttribute('r', trackR);
  tBg.setAttribute('fill', 'none');
  tBg.setAttribute('class', 'dui-dial-track-bg');
  svg.appendChild(tBg);

  // Filled progress arc (drawn as <path>)
  const arcPath = document.createElementNS(SVG_NS, 'path');
  arcPath.setAttribute('class', 'dui-dial-track-fill');
  arcPath.setAttribute('fill', 'none');
  svg.appendChild(arcPath);

  // Knob body
  const knob = document.createElementNS(SVG_NS, 'circle');
  knob.setAttribute('cx', r); knob.setAttribute('cy', r);
  knob.setAttribute('r', trackR - 6);
  knob.setAttribute('class', 'dui-dial-knob');
  svg.appendChild(knob);

  // Indicator line on the knob
  const indicator = document.createElementNS(SVG_NS, 'line');
  indicator.setAttribute('class', 'dui-dial-indicator');
  svg.appendChild(indicator);

  right.appendChild(svg);

  // Value display
  const valEl = document.createElement('span');
  valEl.className = 'dui-dial-value';
  right.appendChild(valEl);

  wrap.appendChild(right);

  // ── State ──
  let current = clamp(parseFloat(value), min, max);

  // Convert value → angle (in radians, 0 at the bottom)
  const sweep = (arc * Math.PI) / 180;
  const startAngle = (Math.PI * 1.5) - sweep / 2; // bottom-center anchor

  function valueToAngle(v) {
    const t = (v - min) / (max - min);
    return startAngle + t * sweep;
  }
  function angleToValue(angle) {
    let a = angle - startAngle;
    // Normalize into [0, 2π) range relative to startAngle
    while (a < 0) a += tau;
    while (a > tau) a -= tau;
    const t = clamp(a / sweep, 0, 1);
    return lerp(min, max, t);
  }

  const decimals = decimalsFor(step);

  function update(fire = true) {
    current = Math.round(clamp(current, min, max) / step) * step;
    const a = valueToAngle(current);
    // Indicator line from center to edge
    const cx = r, cy = r;
    const ex = cx + Math.cos(a) * (trackR - 4);
    const ey = cy + Math.sin(a) * (trackR - 4);
    const ix = cx + Math.cos(a) * (trackR - 18);
    const iy = cy + Math.sin(a) * (trackR - 18);
    indicator.setAttribute('x1', ix); indicator.setAttribute('y1', iy);
    indicator.setAttribute('x2', ex); indicator.setAttribute('y2', ey);

    // Progress arc
    const a0 = startAngle;
    const a1 = a;
    const largeArc = (a1 - a0) > Math.PI ? 1 : 0;
    const sx = cx + Math.cos(a0) * trackR;
    const sy = cy + Math.sin(a0) * trackR;
    const ex2 = cx + Math.cos(a1) * trackR;
    const ey2 = cy + Math.sin(a1) * trackR;
    arcPath.setAttribute('d', `M ${sx} ${sy} A ${trackR} ${trackR} 0 ${largeArc} 1 ${ex2} ${ey2}`);

    valEl.textContent = current.toFixed(decimals) + suffix;
    if (fire) onChange(current);
  }
  update(false);

  // ── Drag interaction ──
  // Vertical drag: 100px = full range. Hold Shift = 5× finer.
  let dragging = false, startY = 0, startValue = 0;
  svg.addEventListener('pointerdown', (e) => {
    dragging = true;
    startY = e.clientY;
    startValue = current;
    svg.setPointerCapture(e.pointerId);
    svg.classList.add('dui-dial-dragging');
  });
  svg.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const dy = startY - e.clientY; // up = increase
    const sensitivity = (max - min) / (e.shiftKey ? 500 : 100);
    current = startValue + dy * sensitivity;
    update();
  });
  svg.addEventListener('pointerup', (e) => {
    dragging = false;
    svg.releasePointerCapture(e.pointerId);
    svg.classList.remove('dui-dial-dragging');
  });
  // Double-click to reset to mid-range
  svg.addEventListener('dblclick', () => {
    current = (min + max) / 2; update();
  });
  // Scroll wheel for fine adjustment
  svg.addEventListener('wheel', (e) => {
    e.preventDefault();
    const delta = -Math.sign(e.deltaY) * step * (e.shiftKey ? 1 : 5);
    current = current + delta;
    update();
  }, { passive: false });

  return {
    element: wrap,
    getValue: () => current,
    setValue: (v) => { current = parseFloat(v); update(false); },
    dispose: () => wrap.remove(),
  };
}

// ─── CURVE EDITOR ────────────────────────────────────────────────────────
/**
 * Cubic-bezier easing/animation curve editor with two draggable control
 * points. Sample the curve with handle.sample(t) (t in [0..1]).
 *
 * opts: { value: [x1, y1, x2, y2], onChange, tooltip, height }
 *        Default value is the CSS ease-in-out curve (.42, 0, .58, 1).
 */
export function createCurveEditor(label, opts = {}) {
  const {
    value = [0.42, 0, 0.58, 1],
    onChange = () => {},
    tooltip,
    height = 120,
  } = opts;

  const wrap = rowEl(label, tooltip);
  wrap.classList.add('dui-curve-row');

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'dui-curve');
  // dialkit convention: equal-scale axes with [0,1] centered in [-0.5, 1.5].
  // 4-unit span on each side so curves with overshoot (back-out, elastic,
  // anticipate) render fully without clipping. The 45° identity diagonal
  // is the only orientation cue the user needs.
  svg.setAttribute('viewBox', `0 0 200 200`);
  svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
  svg.style.height = `${height}px`;
  svg.style.width = '100%';

  // Coordinate helpers — normalized (nx, ny) where (0,0) → bottom-left of the
  // [0,1] window, (1,1) → top-right. The viewport extends from -0.5..1.5.
  const VIEW = 200;
  const PAD = 10;
  const INNER = VIEW - PAD * 2;
  const UNIT = INNER / 2;       // half the inner span = 1 unit in normalized space
  const toSvg = (nx, ny) => [PAD + (nx + 0.5) * UNIT, PAD + (1.5 - ny) * UNIT];

  // Faint grid at quarter divisions of the [0,1] window. Mirrors dialkit's
  // alpha 0.08 grid + 0.15 reference midline density.
  const gridG = document.createElementNS(SVG_NS, 'g');
  gridG.setAttribute('class', 'dui-curve-grid');
  for (let i = 0; i <= 4; i++) {
    const [vx] = toSvg(i / 4, 0);
    const [, vy] = toSvg(0, i / 4);
    const [, vy1] = toSvg(0, 0);
    const [, vy2] = toSvg(0, 1);
    const [vx1] = toSvg(0, 0);
    const [vx2] = toSvg(1, 0);
    const v = document.createElementNS(SVG_NS, 'line');
    v.setAttribute('x1', vx); v.setAttribute('x2', vx);
    v.setAttribute('y1', vy1); v.setAttribute('y2', vy2);
    gridG.appendChild(v);
    const h = document.createElementNS(SVG_NS, 'line');
    h.setAttribute('x1', vx1); h.setAttribute('x2', vx2);
    h.setAttribute('y1', vy); h.setAttribute('y2', vy);
    gridG.appendChild(h);
  }
  svg.appendChild(gridG);

  // Dashed identity diagonal (linear reference). Renders at 45° because
  // the viewport is equal-scale.
  const diag = document.createElementNS(SVG_NS, 'line');
  diag.setAttribute('class', 'dui-curve-diag');
  {
    const [x1, y1] = toSvg(0, 0);
    const [x2, y2] = toSvg(1, 1);
    diag.setAttribute('x1', x1); diag.setAttribute('y1', y1);
    diag.setAttribute('x2', x2); diag.setAttribute('y2', y2);
  }
  svg.appendChild(diag);

  // Curve path
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('class', 'dui-curve-path');
  path.setAttribute('fill', 'none');
  svg.appendChild(path);

  // Control point lines
  const line1 = document.createElementNS(SVG_NS, 'line');
  const line2 = document.createElementNS(SVG_NS, 'line');
  line1.setAttribute('class', 'dui-curve-handle-line');
  line2.setAttribute('class', 'dui-curve-handle-line');
  svg.appendChild(line1); svg.appendChild(line2);

  // Anchor points (fixed) + control points (draggable)
  const cp1 = document.createElementNS(SVG_NS, 'circle');
  const cp2 = document.createElementNS(SVG_NS, 'circle');
  cp1.setAttribute('class', 'dui-curve-cp');
  cp2.setAttribute('class', 'dui-curve-cp');
  cp1.setAttribute('r', '4');
  cp2.setAttribute('r', '4');
  svg.appendChild(cp1); svg.appendChild(cp2);

  wrap.appendChild(svg);

  // State: control points in normalized 0..1 space (x can be 0..1, y can be -0.5..1.5)
  let pts = [...value];

  function pxToNorm(px, py) {
    // Inverse of toSvg(): pixel-in-bbox → normalized (nx, ny) in the [0,1]
    // window. Output is allowed to extend past [0,1] for overshoot drags.
    const r = svg.getBoundingClientRect();
    const sx = ((px - r.left) / r.width)  * VIEW;
    const sy = ((py - r.top)  / r.height) * VIEW;
    return [
      (sx - PAD) / UNIT - 0.5,
      1.5 - (sy - PAD) / UNIT,
    ];
  }

  function update(fire = true) {
    // Anchor points fixed at normalized (0,0) and (1,1).
    const A  = toSvg(0, 0);
    const B  = toSvg(1, 1);
    const C1 = toSvg(pts[0], pts[1]);
    const C2 = toSvg(pts[2], pts[3]);

    path.setAttribute('d',
      `M ${A[0]} ${A[1]} C ${C1[0]} ${C1[1]}, ${C2[0]} ${C2[1]}, ${B[0]} ${B[1]}`);

    line1.setAttribute('x1', A[0]); line1.setAttribute('y1', A[1]);
    line1.setAttribute('x2', C1[0]); line1.setAttribute('y2', C1[1]);
    line2.setAttribute('x1', B[0]); line2.setAttribute('y1', B[1]);
    line2.setAttribute('x2', C2[0]); line2.setAttribute('y2', C2[1]);

    cp1.setAttribute('cx', C1[0]); cp1.setAttribute('cy', C1[1]);
    cp2.setAttribute('cx', C2[0]); cp2.setAttribute('cy', C2[1]);

    if (fire) onChange([...pts]);
  }
  update(false);

  function dragPoint(circle, idx) {
    let active = false;
    circle.addEventListener('pointerdown', (e) => {
      active = true;
      circle.setPointerCapture(e.pointerId);
      circle.classList.add('dui-curve-cp-dragging');
    });
    circle.addEventListener('pointermove', (e) => {
      if (!active) return;
      const [nx, ny] = pxToNorm(e.clientX, e.clientY);
      pts[idx]     = clamp(nx, 0, 1);
      pts[idx + 1] = clamp(ny, -0.5, 1.5);
      update();
    });
    circle.addEventListener('pointerup', (e) => {
      active = false;
      circle.releasePointerCapture(e.pointerId);
      circle.classList.remove('dui-curve-cp-dragging');
    });
  }
  dragPoint(cp1, 0);
  dragPoint(cp2, 2);

  /** Sample the cubic-bezier curve at t in [0, 1] */
  function sample(t) {
    // For a 1D cubic bezier from (0,0) to (1,1) with control points
    // (pts[0], pts[1]) and (pts[2], pts[3]) — we want y(t) when x(t) = t.
    // Solve x(t)=t for parameter u, then evaluate y(u). For most curves a
    // few Newton iterations are enough.
    const x1 = pts[0], y1 = pts[1], x2 = pts[2], y2 = pts[3];
    const bx = (u) => 3*(1-u)*(1-u)*u*x1 + 3*(1-u)*u*u*x2 + u*u*u;
    const by = (u) => 3*(1-u)*(1-u)*u*y1 + 3*(1-u)*u*u*y2 + u*u*u;
    const dbx = (u) => 3*(1-u)*(1-u)*x1 + 6*(1-u)*u*(x2-x1) + 3*u*u*(1-x2);
    let u = t;
    for (let i = 0; i < 8; i++) {
      const x = bx(u) - t;
      if (Math.abs(x) < 1e-5) break;
      const d = dbx(u);
      if (Math.abs(d) < 1e-6) break;
      u -= x / d;
      u = clamp(u, 0, 1);
    }
    return by(u);
  }

  return {
    element: wrap,
    getValue: () => [...pts],
    setValue: (v) => { pts = [...v]; update(false); },
    sample,
    dispose: () => wrap.remove(),
  };
}

// ─── TIMELINE ────────────────────────────────────────────────────────────
/**
 * Scrubbable timeline with play/pause/loop. Calls onUpdate(time) each frame
 * while playing, and onChange(time) whenever the playhead moves (drag or
 * programmatic).
 *
 * opts: { duration, value, loop, onChange, onUpdate, tooltip, keyframes }
 *        keyframes: array of numbers in [0, duration] to render as marks
 */
export function createTimeline(label, opts = {}) {
  const {
    duration = 1.0,
    value = 0,
    loop = true,
    onChange = () => {},
    onUpdate = () => {},
    tooltip,
    keyframes = [],
  } = opts;

  const wrap = rowEl(label, tooltip);
  wrap.classList.add('dui-timeline-row');

  // Container for transport + bar
  const inner = document.createElement('div');
  inner.className = 'dui-timeline-inner';

  // Play / pause button
  const playBtn = document.createElement('button');
  playBtn.className = 'dui-timeline-play';
  playBtn.dataset.tooltip = 'Play / pause';
  playBtn.innerHTML = icons.play;
  inner.appendChild(playBtn);

  // Bar track
  const bar = document.createElement('div');
  bar.className = 'dui-timeline-bar';
  inner.appendChild(bar);

  const fill = document.createElement('div');
  fill.className = 'dui-timeline-fill';
  bar.appendChild(fill);

  // Keyframe ticks
  keyframes.forEach(kf => {
    const tick = document.createElement('div');
    tick.className = 'dui-timeline-keyframe';
    tick.style.left = `${(kf / duration) * 100}%`;
    bar.appendChild(tick);
  });

  // Playhead
  const playhead = document.createElement('div');
  playhead.className = 'dui-timeline-playhead';
  bar.appendChild(playhead);

  // Time readout
  const timeEl = document.createElement('span');
  timeEl.className = 'dui-timeline-time';
  inner.appendChild(timeEl);

  wrap.appendChild(inner);

  // State
  let currentTime = clamp(value, 0, duration);
  let playing = false;
  let lastFrame = 0;
  let looping = loop;

  function render() {
    const t = currentTime / duration;
    fill.style.width = `${t * 100}%`;
    playhead.style.left = `${t * 100}%`;
    timeEl.textContent = `${currentTime.toFixed(2)}s`;
  }
  render();

  function setTime(t, fire = true) {
    currentTime = clamp(t, 0, duration);
    render();
    if (fire) onChange(currentTime);
  }

  // Playback loop
  function tick(now) {
    if (!playing) return;
    if (lastFrame === 0) lastFrame = now;
    const dt = (now - lastFrame) / 1000;
    lastFrame = now;
    currentTime += dt;
    if (currentTime >= duration) {
      if (looping) currentTime = currentTime % duration;
      else { currentTime = duration; pause(); }
    }
    render();
    onUpdate(currentTime);
    onChange(currentTime);
    requestAnimationFrame(tick);
  }

  function play() {
    if (playing) return;
    playing = true;
    playBtn.innerHTML = icons.pause;
    lastFrame = 0;
    requestAnimationFrame(tick);
  }
  function pause() {
    playing = false;
    playBtn.innerHTML = icons.play;
  }
  playBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    playing ? pause() : play();
  });

  // Scrub by clicking/dragging on the bar
  let scrubbing = false;
  function scrubFromEvent(e) {
    const r = bar.getBoundingClientRect();
    const t = clamp((e.clientX - r.left) / r.width, 0, 1);
    setTime(t * duration);
  }
  bar.addEventListener('pointerdown', (e) => {
    scrubbing = true;
    bar.setPointerCapture(e.pointerId);
    scrubFromEvent(e);
  });
  bar.addEventListener('pointermove', (e) => {
    if (scrubbing) scrubFromEvent(e);
  });
  bar.addEventListener('pointerup', (e) => {
    scrubbing = false;
    bar.releasePointerCapture(e.pointerId);
  });

  return {
    element: wrap,
    getValue: () => currentTime,
    setValue: (t) => setTime(t, false),
    play, pause,
    isPlaying: () => playing,
    setLoop: (v) => { looping = v; },
    dispose: () => { pause(); wrap.remove(); },
  };
}

// ─── STEPPER ─────────────────────────────────────────────────────────────
/**
 * Stepper — −/+ buttons around a value display. Great for discrete ints
 * like "subdivisions" or stepping through enum values.
 */
export function createStepper(label, opts = {}) {
  const {
    min = 0, max = 100, step = 1, value = 0,
    onChange = () => {}, tooltip, suffix = '',
  } = opts;
  const wrap = rowEl(label, tooltip);
  wrap.classList.add('dui-stepper-row');

  const inner = document.createElement('div');
  inner.className = 'dui-stepper';

  const minus = document.createElement('button');
  minus.className = 'dui-stepper-btn';
  minus.innerHTML = '−';
  const plus = document.createElement('button');
  plus.className = 'dui-stepper-btn';
  plus.innerHTML = '+';
  const display = document.createElement('span');
  display.className = 'dui-stepper-value';

  inner.appendChild(minus);
  inner.appendChild(display);
  inner.appendChild(plus);
  wrap.appendChild(inner);

  let current = clamp(value, min, max);
  function update(fire = true) {
    current = clamp(current, min, max);
    display.textContent = current + suffix;
    if (fire) onChange(current);
  }
  update(false);

  minus.addEventListener('click', (e) => { e.stopPropagation(); current -= step; update(); });
  plus.addEventListener('click',  (e) => { e.stopPropagation(); current += step; update(); });

  return {
    element: wrap,
    getValue: () => current,
    setValue: (v) => { current = v; update(false); },
    dispose: () => wrap.remove(),
  };
}

// ─── XY PAD ──────────────────────────────────────────────────────────────
/**
 * 2D position field — drag a dot around a square area. Great for camera-
 * look offsets, audio pan, joystick-style input, etc.
 *
 * opts: { value: { x, y }, onChange, size, tooltip }
 */
export function createXYPad(label, opts = {}) {
  const {
    value = { x: 0.5, y: 0.5 },
    onChange = () => {},
    size = 120, tooltip,
  } = opts;

  const wrap = rowEl(label, tooltip);
  wrap.classList.add('dui-xypad-row');

  const pad = document.createElement('div');
  pad.className = 'dui-xypad';
  pad.style.width = `${size}px`;
  pad.style.height = `${size}px`;
  // Crosshair lines
  const hLine = document.createElement('div');
  hLine.className = 'dui-xypad-h';
  const vLine = document.createElement('div');
  vLine.className = 'dui-xypad-v';
  const dot = document.createElement('div');
  dot.className = 'dui-xypad-dot';
  pad.appendChild(hLine); pad.appendChild(vLine); pad.appendChild(dot);

  wrap.appendChild(pad);

  let current = { x: value.x, y: value.y };
  function update(fire = true) {
    current.x = clamp(current.x, 0, 1);
    current.y = clamp(current.y, 0, 1);
    dot.style.left = `${current.x * 100}%`;
    dot.style.top  = `${(1 - current.y) * 100}%`;
    hLine.style.top = `${(1 - current.y) * 100}%`;
    vLine.style.left = `${current.x * 100}%`;
    if (fire) onChange({ ...current });
  }
  update(false);

  let dragging = false;
  function setFromEvent(e) {
    const r = pad.getBoundingClientRect();
    current.x = clamp((e.clientX - r.left) / r.width, 0, 1);
    current.y = clamp(1 - (e.clientY - r.top) / r.height, 0, 1);
    update();
  }
  pad.addEventListener('pointerdown', (e) => {
    dragging = true;
    pad.setPointerCapture(e.pointerId);
    setFromEvent(e);
  });
  pad.addEventListener('pointermove', (e) => { if (dragging) setFromEvent(e); });
  pad.addEventListener('pointerup', (e) => {
    dragging = false;
    pad.releasePointerCapture(e.pointerId);
  });

  return {
    element: wrap,
    getValue: () => ({ ...current }),
    setValue: (v) => { current = { ...v }; update(false); },
    dispose: () => wrap.remove(),
  };
}

// ─── RANGE ─────────────────────────────────────────────────────────────────
/**
 * Dual-handle range slider. Drag either handle, or grab the band between them
 * to move both ends together. Clicking the empty track moves the nearest
 * handle. Value is a `[lo, hi]` tuple kept sorted (lo ≤ hi).
 *
 * opts: { min, max, step, value: [lo, hi], onChange, tooltip, suffix }
 */
export function createRange(label, opts = {}) {
  const {
    min = 0, max = 1, step = 0.01,
    value = [min, max],
    onChange = () => {}, tooltip, suffix = '',
  } = opts;

  const wrap = rowEl(label, tooltip);
  wrap.classList.add('dui-range-row');

  const bar = document.createElement('div');
  bar.className = 'dui-range-bar';
  const band = document.createElement('div');
  band.className = 'dui-range-band';
  const hLo = document.createElement('div');
  hLo.className = 'dui-range-handle dui-range-lo';
  const hHi = document.createElement('div');
  hHi.className = 'dui-range-handle dui-range-hi';
  bar.appendChild(band); bar.appendChild(hLo); bar.appendChild(hHi);

  const valEl = document.createElement('span');
  valEl.className = 'dui-range-value';
  wrap.appendChild(bar); wrap.appendChild(valEl);

  const decimals = decimalsFor(step);
  const snap = (v) => Math.round(v / step) * step;
  const pct  = (v) => ((v - min) / (max - min || 1)) * 100;

  let lo = clamp(value[0], min, max);
  let hi = clamp(value[1], min, max);
  if (lo > hi) { const t = lo; lo = hi; hi = t; }

  function render(fire = true) {
    lo = clamp(snap(lo), min, max);
    hi = clamp(snap(hi), min, max);
    if (lo > hi) { const t = lo; lo = hi; hi = t; }
    const a = pct(lo), b = pct(hi);
    band.style.left = `${a}%`;
    band.style.width = `${b - a}%`;
    hLo.style.left = `${a}%`;
    hHi.style.left = `${b}%`;
    valEl.textContent = `${lo.toFixed(decimals)}${suffix} – ${hi.toFixed(decimals)}${suffix}`;
    if (fire) onChange([lo, hi]);
  }
  render(false);

  const valueAt = (clientX) => {
    const r = bar.getBoundingClientRect();
    const t = clamp((clientX - r.left) / (r.width || 1), 0, 1);
    return min + t * (max - min);
  };

  let mode = null, startX = 0, startLo = 0, startHi = 0;
  bar.addEventListener('pointerdown', (e) => {
    e.stopPropagation();
    bar.setPointerCapture?.(e.pointerId);
    if      (e.target === hLo)  mode = 'lo';
    else if (e.target === hHi)  mode = 'hi';
    else if (e.target === band) mode = 'band';
    else {
      const v = valueAt(e.clientX);
      if (Math.abs(v - lo) <= Math.abs(v - hi)) { lo = v; mode = 'lo'; }
      else { hi = v; mode = 'hi'; }
    }
    startX = e.clientX; startLo = lo; startHi = hi;
    render();
  });
  bar.addEventListener('pointermove', (e) => {
    if (!mode) return;
    if (mode === 'band') {
      const r = bar.getBoundingClientRect();
      const dv = ((e.clientX - startX) / (r.width || 1)) * (max - min);
      const w = startHi - startLo;
      let nlo = startLo + dv, nhi = startHi + dv;
      if (nlo < min) { nlo = min; nhi = min + w; }
      if (nhi > max) { nhi = max; nlo = max - w; }
      lo = nlo; hi = nhi; render();
    } else if (mode === 'lo') {
      lo = Math.min(valueAt(e.clientX), hi); render();
    } else if (mode === 'hi') {
      hi = Math.max(valueAt(e.clientX), lo); render();
    }
  });
  const end = (e) => { mode = null; try { bar.releasePointerCapture?.(e.pointerId); } catch {} };
  bar.addEventListener('pointerup', end);
  bar.addEventListener('pointercancel', end);

  return {
    element: wrap,
    getValue: () => [lo, hi],
    setValue: (v) => { lo = clamp(v[0], min, max); hi = clamp(v[1], min, max); render(false); },
    dispose: () => wrap.remove(),
  };
}

// ─── ANGLE ───────────────────────────────────────────────────────────────
/**
 * Rotary angle picker in degrees. Drag around the circle to set the angle;
 * hold Shift to snap to `snap`° increments (default 15°). 0° points up.
 *
 * opts: { value (deg), onChange, tooltip, size, snap }
 */
export function createAngle(label, opts = {}) {
  const {
    value = 0, onChange = () => {}, tooltip, size = 56, snap = 15,
  } = opts;

  const wrap = rowEl(label, tooltip);
  wrap.classList.add('dui-angle-row');

  const right = document.createElement('div');
  right.className = 'dui-angle-wrap';

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const r = size / 2, inset = 6, trackR = r - inset;
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('width', size); svg.setAttribute('height', size);
  svg.setAttribute('viewBox', `0 0 ${size} ${size}`);
  svg.classList.add('dui-angle-svg');

  const ring = document.createElementNS(SVG_NS, 'circle');
  ring.setAttribute('cx', r); ring.setAttribute('cy', r); ring.setAttribute('r', trackR);
  ring.setAttribute('fill', 'none'); ring.setAttribute('class', 'dui-angle-ring');
  svg.appendChild(ring);

  const hand = document.createElementNS(SVG_NS, 'line');
  hand.setAttribute('class', 'dui-angle-hand');
  svg.appendChild(hand);

  const hub = document.createElementNS(SVG_NS, 'circle');
  hub.setAttribute('cx', r); hub.setAttribute('cy', r); hub.setAttribute('r', 3);
  hub.setAttribute('class', 'dui-angle-hub');
  svg.appendChild(hub);

  right.appendChild(svg);
  const valEl = document.createElement('span');
  valEl.className = 'dui-angle-value';
  right.appendChild(valEl);
  wrap.appendChild(right);

  const norm = (d) => ((d % 360) + 360) % 360;
  let deg = norm(value);

  function render(fire = true) {
    deg = norm(deg);
    const a = (deg - 90) * Math.PI / 180;    // 0° up, clockwise
    const ex = r + Math.cos(a) * (trackR - 4);
    const ey = r + Math.sin(a) * (trackR - 4);
    hand.setAttribute('x1', r); hand.setAttribute('y1', r);
    hand.setAttribute('x2', ex); hand.setAttribute('y2', ey);
    valEl.textContent = `${Math.round(deg)}°`;
    if (fire) onChange(deg);
  }
  render(false);

  let dragging = false;
  function setFromEvent(e) {
    const rect = svg.getBoundingClientRect();
    const cx = rect.left + rect.width / 2, cy = rect.top + rect.height / 2;
    let a = Math.atan2(e.clientY - cy, e.clientX - cx) * 180 / Math.PI + 90;
    a = norm(a);
    if (e.shiftKey && snap) a = Math.round(a / snap) * snap;
    deg = a; render();
  }
  svg.addEventListener('pointerdown', (e) => {
    dragging = true; svg.setPointerCapture(e.pointerId);
    svg.classList.add('dui-angle-dragging'); setFromEvent(e);
  });
  svg.addEventListener('pointermove', (e) => { if (dragging) setFromEvent(e); });
  svg.addEventListener('pointerup', (e) => {
    dragging = false; try { svg.releasePointerCapture(e.pointerId); } catch {}
    svg.classList.remove('dui-angle-dragging');
  });
  svg.addEventListener('wheel', (e) => {
    e.preventDefault();
    deg += -Math.sign(e.deltaY) * (e.shiftKey ? 1 : (snap || 5));
    render();
  }, { passive: false });

  return {
    element: wrap,
    getValue: () => deg,
    setValue: (v) => { deg = norm(parseFloat(v)); render(false); },
    dispose: () => wrap.remove(),
  };
}

// ─── SEED ──────────────────────────────────────────────────────────────────
/**
 * Integer seed field with a dice/roll button. Type a value directly or click
 * the roll button to pick a random integer in [min, max].
 *
 * opts: { value, min, max, onChange, tooltip }
 */
export function createSeed(label, opts = {}) {
  const {
    value = 0, min = 0, max = 999999, onChange = () => {}, tooltip,
  } = opts;

  const wrap = rowEl(label, tooltip);
  wrap.classList.add('dui-seed-row');

  const inner = document.createElement('div');
  inner.className = 'dui-seed';

  const input = document.createElement('input');
  input.type = 'text';
  input.inputMode = 'numeric';
  input.className = 'dui-seed-input';

  const roll = document.createElement('button');
  roll.type = 'button';
  roll.className = 'dui-seed-roll';
  roll.dataset.tooltip = 'Roll a random seed';
  roll.innerHTML = icons.arrowClockwise;

  inner.appendChild(input); inner.appendChild(roll);
  wrap.appendChild(inner);

  let current = Math.round(clamp(value, min, max));
  function render(fire = true) {
    current = Math.round(clamp(current, min, max));
    input.value = String(current);
    if (fire) onChange(current);
  }
  render(false);

  const randomSeed = () => Math.floor(min + Math.random() * (max - min + 1));

  function commit() {
    const n = parseInt(input.value, 10);
    if (!Number.isNaN(n)) { current = n; render(); }
    else render(false);
  }
  input.addEventListener('change', commit);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { commit(); input.blur(); }
  });
  roll.addEventListener('click', (e) => {
    e.stopPropagation();
    current = randomSeed(); render();
  });

  return {
    element: wrap,
    getValue: () => current,
    setValue: (v) => { current = Math.round(+v); render(false); },
    roll: () => { current = randomSeed(); render(); },
    dispose: () => wrap.remove(),
  };
}

// ─── MONITOR ─────────────────────────────────────────────────────────────
/**
 * Read-only live sparkline. Polls `sample()` every `interval` ms (or push
 * values manually via the handle's `push(v)`), plots a rolling `history`-point
 * line, and shows the latest value. Auto-scales when min/max aren't given.
 *
 * opts: { sample: () => number, min, max, interval, history, suffix,
 *         precision, tooltip }
 *
 * This control is read-only — it never emits onChange and is not undoable.
 */
export function createMonitor(label, opts = {}) {
  const {
    sample = null, min = null, max = null,
    interval = 250, history = 60, suffix = '', precision = 2, tooltip,
  } = opts;

  const wrap = rowEl(label, tooltip);
  wrap.classList.add('dui-monitor-row');

  const inner = document.createElement('div');
  inner.className = 'dui-monitor';

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'dui-monitor-svg');
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('viewBox', '0 0 100 100');
  const area = document.createElementNS(SVG_NS, 'polygon');
  area.setAttribute('class', 'dui-monitor-area');
  const poly = document.createElementNS(SVG_NS, 'polyline');
  poly.setAttribute('class', 'dui-monitor-line');
  poly.setAttribute('fill', 'none');
  svg.appendChild(area); svg.appendChild(poly);
  inner.appendChild(svg);

  const valEl = document.createElement('span');
  valEl.className = 'dui-monitor-value';
  inner.appendChild(valEl);
  wrap.appendChild(inner);

  const data = [];
  let last = 0;

  function render() {
    let lo = min, hi = max;
    if (lo == null || hi == null) {
      let dmin = Infinity, dmax = -Infinity;
      for (const v of data) { if (v < dmin) dmin = v; if (v > dmax) dmax = v; }
      if (lo == null) lo = isFinite(dmin) ? dmin : 0;
      if (hi == null) hi = isFinite(dmax) ? dmax : 1;
    }
    const span = (hi - lo) || 1;
    const n = data.length;
    const pts = data.map((v, i) => {
      const x = n > 1 ? (i / (n - 1)) * 100 : 0;
      const y = clamp(100 - ((v - lo) / span) * 100, 0, 100);
      return `${x.toFixed(2)},${y.toFixed(2)}`;
    });
    poly.setAttribute('points', pts.join(' '));
    area.setAttribute('points', pts.length ? `0,100 ${pts.join(' ')} 100,100` : '');
    valEl.textContent = `${last.toFixed(precision)}${suffix}`;
  }

  function push(v) {
    if (typeof v !== 'number' || Number.isNaN(v)) return;
    last = v;
    data.push(v);
    while (data.length > history) data.shift();
    render();
  }
  render();

  let timer = null;
  if (typeof sample === 'function') {
    timer = setInterval(() => { try { push(sample()); } catch {} }, interval);
  }

  return {
    element: wrap,
    push,
    getValue: () => last,
    setValue: () => {},          // read-only
    dispose: () => { if (timer) clearInterval(timer); wrap.remove(); },
  };
}

// ─── SPRING ────────────────────────────────────────────────────────────────
/**
 * Physics spring editor. Two handles — duration (seconds) and bounce (0 = no
 * overshoot, →1 = very springy) — drive a live preview of the step response.
 * `sample(t)` returns the normalized position at time t (seconds).
 *
 * opts: { value: { duration, bounce }, onChange, tooltip, height }
 */
export function createSpring(label, opts = {}) {
  const {
    value = { duration: 0.5, bounce: 0.2 },
    onChange = () => {}, tooltip, height = 84,
  } = opts;

  const wrap = rowEl(label, tooltip);
  wrap.classList.add('dui-spring-row');

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'dui-spring-svg');
  svg.setAttribute('viewBox', '0 0 200 100');
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.style.height = `${height}px`;
  svg.style.width = '100%';
  const target = document.createElementNS(SVG_NS, 'line');
  target.setAttribute('class', 'dui-spring-target');
  target.setAttribute('x1', 0); target.setAttribute('x2', 200);
  target.setAttribute('y1', 20); target.setAttribute('y2', 20);
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('class', 'dui-spring-path');
  path.setAttribute('fill', 'none');
  svg.appendChild(target); svg.appendChild(path);
  wrap.appendChild(svg);

  let cur = { duration: value.duration ?? 0.5, bounce: value.bounce ?? 0.2 };

  // Underdamped step response. bounce→0 is critically damped (no overshoot),
  // bounce→1 approaches an undamped oscillation.
  function response(t) {
    const wn = (2 * Math.PI) / Math.max(cur.duration, 1e-3);
    const zeta = clamp(1 - cur.bounce, 1e-4, 1);
    if (zeta < 1) {
      const wd = wn * Math.sqrt(1 - zeta * zeta);
      const e = Math.exp(-zeta * wn * t);
      return 1 - e * (Math.cos(wd * t) + (zeta * wn / wd) * Math.sin(wd * t));
    }
    const e = Math.exp(-wn * t);
    return 1 - e * (1 + wn * t);
  }

  function renderPreview() {
    const tView = Math.max(cur.duration * 2.4, 0.3);
    const N = 80;
    let d = '';
    for (let i = 0; i <= N; i++) {
      const x = (i / N) * 200;
      const t = (i / N) * tView;
      const p = response(t);
      const y = clamp(90 - p * 70, 2, 98);  // p=0 → y90 (bottom), p=1 → y20
      d += (i === 0 ? 'M' : 'L') + ` ${x.toFixed(2)} ${y.toFixed(2)} `;
    }
    path.setAttribute('d', d.trim());
  }

  const fields = document.createElement('div');
  fields.className = 'dui-spring-fields';
  function fire() {
    onChange({ duration: cur.duration, bounce: cur.bounce });
  }
  function field(name, key, mn, mx, stp) {
    const f = document.createElement('label');
    f.className = 'dui-spring-field';
    const t = document.createElement('span');
    t.className = 'dui-spring-field-label';
    t.textContent = name;
    const i = document.createElement('input');
    i.type = 'range'; i.min = mn; i.max = mx; i.step = stp;
    i.value = cur[key]; i.className = 'dui-spring-input';
    const n = document.createElement('span');
    n.className = 'dui-spring-num';
    n.textContent = (+cur[key]).toFixed(2);
    i.addEventListener('input', () => {
      cur[key] = parseFloat(i.value);
      n.textContent = cur[key].toFixed(2);
      renderPreview(); fire();
    });
    f.appendChild(t); f.appendChild(i); f.appendChild(n);
    return { el: f, input: i, num: n };
  }
  const fDur = field('Duration', 'duration', 0.1, 3, 0.05);
  const fBnc = field('Bounce', 'bounce', 0, 1, 0.01);
  fields.appendChild(fDur.el); fields.appendChild(fBnc.el);
  wrap.appendChild(fields);

  renderPreview();

  return {
    element: wrap,
    getValue: () => ({ duration: cur.duration, bounce: cur.bounce }),
    setValue: (v) => {
      if (typeof v?.duration === 'number') cur.duration = v.duration;
      if (typeof v?.bounce === 'number') cur.bounce = v.bounce;
      fDur.input.value = cur.duration; fDur.num.textContent = cur.duration.toFixed(2);
      fBnc.input.value = cur.bounce; fBnc.num.textContent = cur.bounce.toFixed(2);
      renderPreview();
    },
    sample: (t) => response(t),
    dispose: () => wrap.remove(),
  };
}

// ─── ANCHOR ────────────────────────────────────────────────────────────────
/**
 * Transform-origin / anchor picker. Nine snap points (corners, edges, center)
 * plus free drag anywhere in the pad. Hold Shift to snap to the thirds grid.
 * Value is `{ x, y }` in [0,1]; `cssValue()` returns e.g. "50% 50%".
 *
 * opts: { value: { x, y }, onChange, size, tooltip }
 */
export function createAnchor(label, opts = {}) {
  const {
    value = { x: 0.5, y: 0.5 }, onChange = () => {}, size = 96, tooltip,
  } = opts;

  const wrap = rowEl(label, tooltip);
  wrap.classList.add('dui-anchor-row');

  const pad = document.createElement('div');
  pad.className = 'dui-anchor';
  pad.style.width = `${size}px`;
  pad.style.height = `${size}px`;

  const dots = [];
  [0, 0.5, 1].forEach(py => [0, 0.5, 1].forEach(px => {
    const d = document.createElement('div');
    d.className = 'dui-anchor-dot';
    d.style.left = `${px * 100}%`;
    d.style.top = `${py * 100}%`;
    d.dataset.x = px; d.dataset.y = py;
    pad.appendChild(d); dots.push(d);
  }));

  const handle = document.createElement('div');
  handle.className = 'dui-anchor-handle';
  pad.appendChild(handle);
  wrap.appendChild(pad);

  const valEl = document.createElement('span');
  valEl.className = 'dui-anchor-value';
  wrap.appendChild(valEl);

  let cur = { x: clamp(value.x, 0, 1), y: clamp(value.y, 0, 1) };
  const cssValue = () => `${Math.round(cur.x * 100)}% ${Math.round(cur.y * 100)}%`;

  function render(fire = true) {
    handle.style.left = `${cur.x * 100}%`;
    handle.style.top = `${cur.y * 100}%`;
    dots.forEach(d => {
      const near = Math.abs(+d.dataset.x - cur.x) < 0.02 && Math.abs(+d.dataset.y - cur.y) < 0.02;
      d.classList.toggle('dui-anchor-dot-active', near);
    });
    valEl.textContent = cssValue();
    if (fire) onChange({ ...cur });
  }
  render(false);

  function setFromEvent(e) {
    const r = pad.getBoundingClientRect();
    let x = clamp((e.clientX - r.left) / (r.width || 1), 0, 1);
    let y = clamp((e.clientY - r.top) / (r.height || 1), 0, 1);
    if (e.shiftKey) { x = Math.round(x * 2) / 2; y = Math.round(y * 2) / 2; }
    cur = { x, y }; render();
  }

  let dragging = false;
  pad.addEventListener('pointerdown', (e) => {
    dragging = true; pad.setPointerCapture(e.pointerId);
    if (e.target.classList.contains('dui-anchor-dot')) {
      cur = { x: +e.target.dataset.x, y: +e.target.dataset.y }; render();
    } else {
      setFromEvent(e);
    }
  });
  pad.addEventListener('pointermove', (e) => { if (dragging) setFromEvent(e); });
  pad.addEventListener('pointerup', (e) => {
    dragging = false; try { pad.releasePointerCapture(e.pointerId); } catch {}
  });

  return {
    element: wrap,
    getValue: () => ({ ...cur }),
    setValue: (v) => { cur = { x: clamp(v.x, 0, 1), y: clamp(v.y, 0, 1) }; render(false); },
    cssValue,
    dispose: () => wrap.remove(),
  };
}

// ─── GRADIENT ──────────────────────────────────────────────────────────────
/**
 * Multi-stop linear-gradient editor. Drag stops along the bar, double-click to
 * add a stop (color interpolated at that position), select a stop and edit its
 * color, or delete it (min two stops). `cssValue()` / the onChange payload's
 * `css` give a ready-to-use `linear-gradient(...)` string.
 *
 * opts: { value: { angle, stops: [{ color, pos }] }, onChange, tooltip }
 */
export function createGradient(label, opts = {}) {
  const {
    value = { angle: 90, stops: [{ color: '#000000', pos: 0 }, { color: '#ffffff', pos: 1 }] },
    onChange = () => {}, tooltip,
  } = opts;

  const wrap = rowEl(label, tooltip);
  wrap.classList.add('dui-gradient-row');

  const bar = document.createElement('div');
  bar.className = 'dui-gradient-bar';
  const stopsLayer = document.createElement('div');
  stopsLayer.className = 'dui-gradient-stops';
  bar.appendChild(stopsLayer);
  wrap.appendChild(bar);

  const ctl = document.createElement('div');
  ctl.className = 'dui-gradient-ctl';
  const colorInput = document.createElement('input');
  colorInput.type = 'color';
  colorInput.className = 'dui-gradient-color';
  colorInput.dataset.tooltip = 'Selected stop color';
  const removeBtn = document.createElement('button');
  removeBtn.type = 'button';
  removeBtn.className = 'dui-gradient-remove';
  removeBtn.innerHTML = icons.trash;
  removeBtn.dataset.tooltip = 'Remove selected stop';
  const angleWrap = document.createElement('label');
  angleWrap.className = 'dui-gradient-angle';
  const angleLbl = document.createElement('span');
  angleLbl.textContent = 'Angle';
  const angleInput = document.createElement('input');
  angleInput.type = 'number';
  angleInput.min = 0; angleInput.max = 360; angleInput.step = 1;
  angleInput.className = 'dui-gradient-angle-input';
  angleWrap.appendChild(angleLbl); angleWrap.appendChild(angleInput);
  ctl.appendChild(colorInput); ctl.appendChild(removeBtn); ctl.appendChild(angleWrap);
  wrap.appendChild(ctl);

  let stops = value.stops.map(s => ({ color: hexNormalize(s.color), pos: clamp(s.pos, 0, 1) }))
    .sort((a, b) => a.pos - b.pos);
  let angle = value.angle ?? 90;
  let sel = 0;

  const stopList = () => stops.map(s => `${s.color} ${(s.pos * 100).toFixed(1)}%`).join(', ');
  const cssValue = () => `linear-gradient(${angle}deg, ${stopList()})`;

  function sampleColor(p) {
    if (!stops.length) return '#000000';
    if (p <= stops[0].pos) return stops[0].color;
    if (p >= stops[stops.length - 1].pos) return stops[stops.length - 1].color;
    for (let i = 0; i < stops.length - 1; i++) {
      const a = stops[i], b = stops[i + 1];
      if (p >= a.pos && p <= b.pos) {
        const t = (p - a.pos) / ((b.pos - a.pos) || 1);
        return hexLerp(a.color, b.color, t);
      }
    }
    return stops[0].color;
  }

  function renderStops() {
    stopsLayer.innerHTML = '';
    stops.forEach((s, i) => {
      const h = document.createElement('div');
      h.className = 'dui-gradient-stop' + (i === sel ? ' dui-gradient-stop-sel' : '');
      h.style.left = `${s.pos * 100}%`;
      h.style.background = s.color;
      h.dataset.i = i;
      stopsLayer.appendChild(h);
    });
  }

  function render(fire = true) {
    stops.sort((a, b) => a.pos - b.pos);
    sel = clamp(sel, 0, stops.length - 1);
    bar.style.background = `linear-gradient(90deg, ${stopList()})`;
    renderStops();
    colorInput.value = hexNormalize(stops[sel].color);
    angleInput.value = String(angle);
    removeBtn.disabled = stops.length <= 2;
    if (fire) onChange({ angle, stops: stops.map(s => ({ ...s })), css: cssValue() });
  }
  render(false);

  // Select + drag stops.
  let dragI = null;
  stopsLayer.addEventListener('pointerdown', (e) => {
    const t = e.target.closest('.dui-gradient-stop');
    if (!t) return;
    e.stopPropagation();
    sel = +t.dataset.i; dragI = sel;
    stopsLayer.setPointerCapture(e.pointerId);
    render();
  });
  stopsLayer.addEventListener('pointermove', (e) => {
    if (dragI == null) return;
    const r = bar.getBoundingClientRect();
    const p = clamp((e.clientX - r.left) / (r.width || 1), 0, 1);
    const ref = stops[dragI];
    ref.pos = p;
    stops.sort((a, b) => a.pos - b.pos);
    sel = stops.indexOf(ref); dragI = sel;
    bar.style.background = `linear-gradient(90deg, ${stopList()})`;
    renderStops();
    onChange({ angle, stops: stops.map(s => ({ ...s })), css: cssValue() });
  });
  stopsLayer.addEventListener('pointerup', (e) => {
    dragI = null; try { stopsLayer.releasePointerCapture(e.pointerId); } catch {}
  });

  // Double-click the bar to add a stop.
  bar.addEventListener('dblclick', (e) => {
    const r = bar.getBoundingClientRect();
    const p = clamp((e.clientX - r.left) / (r.width || 1), 0, 1);
    const stop = { color: sampleColor(p), pos: p };
    stops.push(stop); stops.sort((a, b) => a.pos - b.pos);
    sel = stops.indexOf(stop);
    render();
  });

  colorInput.addEventListener('input', () => {
    stops[sel].color = hexNormalize(colorInput.value);
    render();
  });
  removeBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (stops.length <= 2) return;
    stops.splice(sel, 1);
    sel = clamp(sel, 0, stops.length - 1);
    render();
  });
  angleInput.addEventListener('input', () => {
    const n = parseInt(angleInput.value, 10);
    if (!Number.isNaN(n)) { angle = clamp(n, 0, 360); render(); }
  });

  return {
    element: wrap,
    getValue: () => ({ angle, stops: stops.map(s => ({ ...s })), css: cssValue() }),
    setValue: (v) => {
      if (Array.isArray(v?.stops)) {
        stops = v.stops.map(s => ({ color: hexNormalize(s.color), pos: clamp(s.pos, 0, 1) }))
          .sort((a, b) => a.pos - b.pos);
      }
      if (typeof v?.angle === 'number') angle = v.angle;
      render(false);
    },
    cssValue,
    dispose: () => wrap.remove(),
  };
}
