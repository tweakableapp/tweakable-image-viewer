// SPDX-License-Identifier: LicenseRef-Tweakable
// Copyright (c) Tweakable - https://tweakable.app/license
//==============================================================================
// Unit test for Resize's rules (resize.ts): the sizes offered, the name the
// resized file gets, and the Lanczos-3 resampling.
//==============================================================================

import { describe, expect, it } from 'vitest';

import { RESIZE_PERCENTS, resizeRgba, resizedFileName, resizedSize } from './resize';

/**
 * An image filled by `color(x, y)` ([r, g, b, a]).
 */
function image(width: number, height: number, color: (x: number, y: number) => number[]) {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) rgba.set(color(x, y), (y * width + x) * 4);
  }
  return rgba;
}

/**
 * The [r, g, b, a] of a pixel.
 */
function at(rgba: Uint8ClampedArray, width: number, x: number, y: number) {
  return [...rgba.subarray((y * width + x) * 4, (y * width + x) * 4 + 4)];
}

describe('resizedSize', () => {
  it('is the percent of the own size, rounded, at least 1 x 1', () => {
    expect(resizedSize(4000, 3000, 25)).toEqual({ width: 1000, height: 750 });
    expect(resizedSize(333, 101, 150)).toEqual({ width: 500, height: 152 });
    expect(resizedSize(2, 1, 25)).toEqual({ width: 1, height: 1 });
  });

  it('offers 25% to 200%', () => {
    expect(RESIZE_PERCENTS[0]).toBe(25);
    expect(RESIZE_PERCENTS[RESIZE_PERCENTS.length - 1]).toBe(200);
    expect(RESIZE_PERCENTS).not.toContain(100);
  });
});

describe('resizedFileName', () => {
  it("is the picture's name with the percent and the saved format's extension", () => {
    expect(resizedFileName('/p/photo.jpg', 50, 'jpg')).toBe('photo (50%).jpg');
    expect(resizedFileName('C:\\p\\logo.svg', 200, 'png')).toBe('logo (200%).png');
    expect(resizedFileName('/p/noext', 75, 'png')).toBe('noext (75%).png');
  });
});

describe('resizeRgba', () => {
  it('keeps a plain color exactly, enlarging and shrinking', () => {
    const src = image(10, 6, () => [40, 120, 200, 255]);
    for (const [w, h] of [
      [20, 12],
      [3, 2],
      [17, 5],
    ]) {
      const out = resizeRgba(src, 10, 6, w, h);
      expect(out).toHaveLength(w * h * 4);
      for (let i = 0; i < out.length; i += 4) {
        expect([...out.subarray(i, i + 4)]).toEqual([40, 120, 200, 255]);
      }
    }
  });

  it('shrinking averages every source pixel (fine stripes become their mean)', () => {
    // 1-pixel black / white stripes, shrunk 4 times: a mid gray, no pattern.
    const src = image(64, 8, (x) => (x % 2 ? [255, 255, 255, 255] : [0, 0, 0, 255]));
    const out = resizeRgba(src, 64, 8, 16, 2);
    for (let x = 2; x < 14; x++)
      expect(Math.abs(at(out, 16, x, 1)[0] - 128)).toBeLessThanOrEqual(3);
  });

  it('enlarging keeps an edge sharp: the step stays within about a pixel', () => {
    // Black left half, white right half, enlarged 4 times.
    const src = image(16, 4, (x) => (x < 8 ? [0, 0, 0, 255] : [255, 255, 255, 255]));
    const out = resizeRgba(src, 16, 4, 64, 16);
    const row = Array.from({ length: 64 }, (_, x) => at(out, 64, x, 8)[0]);
    // Far from the edge: the plain colors (Lanczos may ring a little near it).
    expect(row[10]).toBeLessThanOrEqual(2);
    expect(row[54]).toBeGreaterThanOrEqual(253);
    // The ramp from dark to light is a few output pixels wide only.
    const ramp = row.filter((v) => v > 25 && v < 230).length;
    expect(ramp).toBeLessThanOrEqual(5);
  });

  it('puts no dark fringe around a transparent part', () => {
    // Opaque red, then fully transparent (black, alpha 0): the red stays red
    // wherever it shows.
    const src = image(8, 2, (x) => (x < 4 ? [255, 0, 0, 255] : [0, 0, 0, 0]));
    const out = resizeRgba(src, 8, 2, 32, 8);
    for (let x = 0; x < 32; x++) {
      const [r, g, b, a] = at(out, 32, x, 4);
      if (a > 10) {
        expect(r).toBeGreaterThanOrEqual(250);
        expect(g).toBeLessThanOrEqual(5);
        expect(b).toBeLessThanOrEqual(5);
      }
    }
    expect(at(out, 32, 0, 4)[3]).toBe(255);
    expect(at(out, 32, 31, 4)[3]).toBe(0);
  });

  it('resizes a single pixel, and refuses no size', () => {
    const out = resizeRgba(new Uint8ClampedArray([9, 8, 7, 255]), 1, 1, 3, 2);
    expect(at(out, 3, 2, 1)).toEqual([9, 8, 7, 255]);
    expect(() => resizeRgba(new Uint8ClampedArray(0), 0, 0, 1, 1)).toThrow();
  });
});
