import { describe, expect, it, vi } from 'vitest';
import {
  createRange, createAngle, createSeed, createMonitor, createSpring,
  createAnchor, createGradient,
} from '../dialkit.js';
import { Folder } from '../folder.js';

describe('createRange', () => {
  it('defaults to [min, max] and keeps the tuple sorted', () => {
    const h = createRange('r', { min: 0, max: 10 });
    expect(h.getValue()).toEqual([0, 10]);
    h.setValue([8, 2]);           // out of order
    expect(h.getValue()).toEqual([2, 8]);
  });

  it('clamps to range and snaps to step on setValue', () => {
    const h = createRange('r', { min: 0, max: 1, step: 0.1 });
    h.setValue([-5, 0.54]);
    const [lo, hi] = h.getValue();
    expect(lo).toBe(0);
    expect(hi).toBeCloseTo(0.5, 5);
  });
});

describe('createAngle', () => {
  it('normalizes degrees into [0, 360)', () => {
    const h = createAngle('a', { value: 370 });
    expect(h.getValue()).toBe(10);
    h.setValue(-90);
    expect(h.getValue()).toBe(270);
  });
});

describe('createSeed', () => {
  it('rolls integers within [min, max]', () => {
    const h = createSeed('s', { min: 5, max: 9 });
    for (let i = 0; i < 200; i++) {
      h.roll();
      const v = h.getValue();
      expect(Number.isInteger(v)).toBe(true);
      expect(v).toBeGreaterThanOrEqual(5);
      expect(v).toBeLessThanOrEqual(9);
    }
  });

  it('round-trips an explicit value', () => {
    const h = createSeed('s');
    h.setValue(4242);
    expect(h.getValue()).toBe(4242);
  });
});

describe('createMonitor', () => {
  it('tracks the latest pushed value and ignores non-numbers', () => {
    const h = createMonitor('m', { min: 0, max: 100 });
    h.push(42);
    expect(h.getValue()).toBe(42);
    h.push('nope');
    expect(h.getValue()).toBe(42);
    h.dispose();
  });

  it('polls a sample function on an interval and stops on dispose', () => {
    vi.useFakeTimers();
    let n = 0;
    const sample = vi.fn(() => ++n);
    const h = createMonitor('m', { sample, interval: 100 });
    vi.advanceTimersByTime(350);     // 3 ticks
    expect(sample).toHaveBeenCalledTimes(3);
    expect(h.getValue()).toBe(3);
    h.dispose();
    vi.advanceTimersByTime(500);     // no more ticks after dispose
    expect(sample).toHaveBeenCalledTimes(3);
    vi.useRealTimers();
  });
});

describe('createSpring', () => {
  it('starts near 0 and settles near 1', () => {
    const h = createSpring('sp', { value: { duration: 0.4, bounce: 0.2 } });
    expect(h.sample(0)).toBeCloseTo(0, 5);
    expect(h.sample(10)).toBeCloseTo(1, 2);   // fully settled far out
    expect(h.getValue()).toEqual({ duration: 0.4, bounce: 0.2 });
  });

  it('a bouncy spring overshoots past the target at least once', () => {
    const h = createSpring('sp', { value: { duration: 1, bounce: 0.8 } });
    let maxP = -Infinity;
    for (let t = 0; t <= 2; t += 0.02) maxP = Math.max(maxP, h.sample(t));
    expect(maxP).toBeGreaterThan(1);          // overshoot
  });
});

describe('createAnchor', () => {
  it('reports a CSS transform-origin and clamps setValue', () => {
    const h = createAnchor('an');
    expect(h.cssValue()).toBe('50% 50%');
    h.setValue({ x: 2, y: -1 });
    expect(h.getValue()).toEqual({ x: 1, y: 0 });
    expect(h.cssValue()).toBe('100% 0%');
  });
});

describe('createGradient', () => {
  it('emits a usable linear-gradient CSS string', () => {
    const h = createGradient('g', {
      value: { angle: 45, stops: [{ color: '#ff0000', pos: 0 }, { color: '#0000ff', pos: 1 }] },
    });
    const css = h.cssValue();
    expect(css).toContain('linear-gradient(45deg');
    expect(css).toContain('#ff0000 0.0%');
    expect(css).toContain('#0000ff 100.0%');
    expect(h.getValue().css).toBe(css);
  });

  it('normalizes incoming colors and keeps stops sorted by position', () => {
    const h = createGradient('g', {
      value: { angle: 90, stops: [{ color: '#FFF', pos: 1 }, { color: '#000', pos: 0 }] },
    });
    const { stops } = h.getValue();
    expect(stops[0].pos).toBe(0);
    expect(stops[0].color).toBe('#000000');     // #000 expanded + lowercased
    expect(stops[1].color).toBe('#ffffff');
  });
});

describe('Folder wiring for the new DialKit widgets', () => {
  it('exposes chainable add* methods whose handles round-trip values', () => {
    const f = new Folder('Controls');

    expect(f.addRange('R', { id: 'R', min: 0, max: 10, value: [2, 8] })).toBe(f);
    expect(f.addAngle('A', { id: 'A', value: 90 })).toBe(f);
    expect(f.addSeed('S', { id: 'S', value: 7 })).toBe(f);
    expect(f.addMonitor('M', { id: 'M' })).toBe(f);
    expect(f.addSpring('SP', { id: 'SP', value: { duration: 0.5, bounce: 0.3 } })).toBe(f);
    expect(f.addAnchor('AN', { id: 'AN', value: { x: 0, y: 1 } })).toBe(f);
    expect(f.addGradient('G', { id: 'G' })).toBe(f);

    expect(f.get('R').getValue()).toEqual([2, 8]);
    expect(f.get('A').getValue()).toBe(90);
    expect(f.get('S').getValue()).toBe(7);
    expect(f.get('AN').cssValue()).toBe('0% 100%');
    expect(f.get('G').getValue().css).toContain('linear-gradient');

    // Every handle must honor the control contract.
    for (const id of ['R', 'A', 'S', 'M', 'SP', 'AN', 'G']) {
      const h = f.get(id);
      expect(typeof h.getValue).toBe('function');
      expect(typeof h.setValue).toBe('function');
      expect(typeof h.dispose).toBe('function');
    }

    f.get('M').dispose();   // stop the monitor's timer
  });

  it('fires onChange through the Folder wrapper when a handle value is set via gesture', () => {
    const f = new Folder('Controls');
    const onChange = vi.fn();
    f.addSeed('Seed', { id: 'Seed', value: 1, onChange });
    f.get('Seed').roll();             // user-equivalent commit
    expect(onChange).toHaveBeenCalled();
    const arg = onChange.mock.calls.at(-1)[0];
    expect(Number.isInteger(arg)).toBe(true);
  });
});
