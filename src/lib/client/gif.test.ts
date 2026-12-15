// SPDX-License-Identifier: LicenseRef-Tweakable
// Copyright (c) Tweakable - https://tweakable.app/license
//==============================================================================
// Unit test for the GIF encoder (gif.ts): the file is read back by a small GIF
// decoder written here, and its pixels compared with the image encoded.
//==============================================================================

import { describe, expect, it } from 'vitest';

import { encodeGif } from './gif';

/**
 * What decode() reads back: the size, the palette, the transparent index (-1 =
 * none) and one palette index per pixel.
 */
interface Decoded {
  width: number;
  height: number;
  palette: Uint8Array;
  transparentIndex: number;
  indices: number[];
}

/**
 * Read a one-frame GIF file as encodeGif writes it.
 */
function decode(gif: Uint8Array): Decoded {
  const header = String.fromCharCode(...gif.subarray(0, 6));
  if (header !== 'GIF89a') throw new Error(`not a GIF89a: ${header}`);
  const u16 = (at: number) => gif[at] | (gif[at + 1] << 8);
  const width = u16(6);
  const height = u16(8);
  const flags = gif[10];
  if (!(flags & 0x80)) throw new Error('no global color table');
  const tableSize = 1 << ((flags & 7) + 1);
  const palette = gif.subarray(13, 13 + tableSize * 3);
  let at = 13 + tableSize * 3;
  let transparentIndex = -1;
  if (gif[at] === 0x21 && gif[at + 1] === 0xf9) {
    if (gif[at + 3] & 1) transparentIndex = gif[at + 6];
    at += 8;
  }
  if (gif[at] !== 0x2c) throw new Error('no image descriptor');
  at += 10;
  const minCodeSize = gif[at++];
  const data: number[] = [];
  while (gif[at] !== 0) {
    const n = gif[at++];
    for (let i = 0; i < n; i++) data.push(gif[at++]);
  }
  at++;
  if (gif[at] !== 0x3b) throw new Error('no trailer');
  if (at !== gif.length - 1) throw new Error('bytes after the trailer');
  return { width, height, palette, transparentIndex, indices: lzwDecode(data, minCodeSize) };
}

/**
 * The GIF variant of LZW, read back.
 */
function lzwDecode(data: number[], minCodeSize: number): number[] {
  const clearCode = 1 << minCodeSize;
  const endCode = clearCode + 1;
  let codeSize = minCodeSize + 1;
  let table: number[][] = [];
  const reset = () => {
    table = [];
    for (let i = 0; i < clearCode; i++) table.push([i]);
    table.push([], []);
    codeSize = minCodeSize + 1;
  };
  reset();
  const out: number[] = [];
  let bitPos = 0;
  let prev: number[] | null = null;
  for (;;) {
    let code = 0;
    for (let b = 0; b < codeSize; b++, bitPos++) {
      const byte = data[bitPos >> 3];
      if (byte === undefined) throw new Error('data ended before the end code');
      code |= ((byte >> (bitPos & 7)) & 1) << b;
    }
    if (code === clearCode) {
      reset();
      prev = null;
      continue;
    }
    if (code === endCode) break;
    let entry: number[];
    if (code < table.length) entry = table[code];
    else if (code === table.length && prev) entry = [...prev, prev[0]];
    else throw new Error(`bad code ${code}`);
    out.push(...entry);
    if (prev && table.length < 4096) table.push([...prev, entry[0]]);
    if (table.length === 1 << codeSize && codeSize < 12) codeSize++;
    prev = entry;
  }
  return out;
}

/**
 * The color a decoded pixel shows ([r, g, b], or null when transparent).
 */
function colorAt(d: Decoded, i: number): number[] | null {
  const p = d.indices[i];
  if (p === d.transparentIndex) return null;
  return [d.palette[p * 3], d.palette[p * 3 + 1], d.palette[p * 3 + 2]];
}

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

describe('encodeGif', () => {
  it('writes a GIF89a of the image size, ending with its trailer', () => {
    const gif = encodeGif(
      image(3, 2, () => [10, 20, 30, 255]),
      3,
      2,
    );
    const d = decode(gif);
    expect(d.width).toBe(3);
    expect(d.height).toBe(2);
    expect(d.indices).toHaveLength(6);
    expect(colorAt(d, 5)).toEqual([10, 20, 30]);
    expect(d.transparentIndex).toBe(-1);
  });

  it('keeps an image of 256 colors or fewer exactly, over many table resets', () => {
    // 200 colors spread at random (a fixed seed): many LZW codes, so the table
    // fills up and is cleared again several times.
    let seed = 7;
    const rand = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
    const colors = Array.from({ length: 200 }, (_, i) => [i, 255 - i, (i * 7) % 256, 255]);
    const picks = Array.from({ length: 300 * 200 }, () => Math.floor(rand() * colors.length));
    const rgba = image(300, 200, (x, y) => colors[picks[y * 300 + x]]);
    const d = decode(encodeGif(rgba, 300, 200));
    expect(d.indices).toHaveLength(300 * 200);
    for (let i = 0; i < picks.length; i++) {
      expect(colorAt(d, i)).toEqual(colors[picks[i]].slice(0, 3));
    }
  });

  it('makes a pixel more than half transparent transparent, and draws the others opaque', () => {
    const rgba = image(4, 1, (x) => [200, 100, 50, [0, 127, 128, 255][x]]);
    const d = decode(encodeGif(rgba, 4, 1));
    expect(d.transparentIndex).toBeGreaterThanOrEqual(0);
    expect(colorAt(d, 0)).toBeNull();
    expect(colorAt(d, 1)).toBeNull();
    expect(colorAt(d, 2)).toEqual([200, 100, 50]);
    expect(colorAt(d, 3)).toEqual([200, 100, 50]);
  });

  it('gives an image of more colors a palette of 256, close to the image', () => {
    // A smooth photo-like gradient: 64 x 64 x 4 shades, far more than 256.
    const rgba = image(256, 64, (x, y) => [x, y * 4, (x + y * 4) % 256, 255]);
    const d = decode(encodeGif(rgba, 256, 64));
    expect(d.palette.length / 3).toBeLessThanOrEqual(256);
    // Dithered: each pixel is near its color, and areas average out to it.
    let error = 0;
    for (let i = 0; i < 256 * 64; i++) {
      const c = colorAt(d, i);
      if (!c) throw new Error('a transparent pixel');
      for (let ch = 0; ch < 3; ch++) error += Math.abs(c[ch] - rgba[i * 4 + ch]);
    }
    expect(error / (256 * 64 * 3)).toBeLessThan(8);
  });

  it('keeps transparency in an image of many colors', () => {
    const rgba = image(256, 32, (x, y) => [x, y * 8, 128, x < 16 ? 0 : 255]);
    const d = decode(encodeGif(rgba, 256, 32));
    expect(d.palette.length / 3).toBeLessThanOrEqual(256);
    expect(colorAt(d, 3)).toBeNull();
    expect(colorAt(d, 100)).not.toBeNull();
  });

  it('encodes a single pixel and a fully transparent image', () => {
    expect(
      colorAt(
        decode(
          encodeGif(
            image(1, 1, () => [1, 2, 3, 255]),
            1,
            1,
          ),
        ),
        0,
      ),
    ).toEqual([1, 2, 3]);
    const d = decode(
      encodeGif(
        image(2, 2, () => [0, 0, 0, 0]),
        2,
        2,
      ),
    );
    expect(d.indices.every((p) => p === d.transparentIndex)).toBe(true);
  });

  it('refuses an image with no pixels', () => {
    expect(() => encodeGif(new Uint8ClampedArray(0), 0, 0)).toThrow();
  });
});
