// SPDX-License-Identifier: LicenseRef-Tweakable
// Copyright (c) Tweakable - https://tweakable.app/license
//==============================================================================
// resize.ts - Resize > 25% ... 200%: the sizes offered, the name the resized
// file is offered under, and the resampling itself.
//
// The resampling is Lanczos-3 (the reference filter of photo editors), in two
// passes (across, then down), for enlarging and shrinking alike: enlarging, it
// keeps edges sharper than the browser's own smoothing; shrinking, every
// source pixel counts (no aliasing). A picture with transparency is resampled
// with its colors premultiplied by their alpha, so no dark fringe appears
// around a transparent part.
//
// Pure: no DOM, unit-tested in resize.test.ts.
//==============================================================================

import { splitName } from './viewer';

/**
 * The sizes Resize offers, in percent of the picture's own size.
 */
export const RESIZE_PERCENTS: readonly number[] = [25, 50, 75, 125, 150, 200];

/**
 * The most pixels a resized picture may have (a canvas this big still
 * encodes; beyond, the size is not offered).
 */
export const RESIZE_MAX_PIXELS = 100_000_000;

/**
 * The size a picture of this size gets at `percent` (at least 1 x 1).
 */
export function resizedSize(
  width: number,
  height: number,
  percent: number,
): { width: number; height: number } {
  return {
    width: Math.max(1, Math.round((width * percent) / 100)),
    height: Math.max(1, Math.round((height * percent) / 100)),
  };
}

/**
 * The name the resized file is offered under: the picture's name with the
 * percent, and the extension of the format it is saved in (photo.jpg at 50% ->
 * "photo (50%).jpg").
 */
export function resizedFileName(filePath: string, percent: number, extension: string): string {
  return `${splitName(filePath).base} (${percent}%).${extension}`;
}

/**
 * The Lanczos window: how far (in source pixels, at scale 1) a pixel reaches.
 */
const LANCZOS_LOBES = 3;

function lanczos(x: number): number {
  if (x === 0) return 1;
  if (x <= -LANCZOS_LOBES || x >= LANCZOS_LOBES) return 0;
  const px = Math.PI * x;
  return (LANCZOS_LOBES * Math.sin(px) * Math.sin(px / LANCZOS_LOBES)) / (px * px);
}

/**
 * For each output pixel along one side: the first source pixel it reads, how
 * many it reads, and their weights (`taps` per output pixel, summing to 1).
 */
function weights(inSize: number, outSize: number) {
  const scale = inSize / outSize;
  // Shrinking widens the filter, so every source pixel is counted.
  const filterScale = Math.max(scale, 1);
  const support = LANCZOS_LOBES * filterScale;
  const taps = Math.ceil(support) * 2 + 1;
  const first = new Int32Array(outSize);
  const count = new Int32Array(outSize);
  const w = new Float32Array(outSize * taps);
  for (let o = 0; o < outSize; o++) {
    const center = (o + 0.5) * scale;
    const lo = Math.max(0, Math.floor(center - support + 0.5));
    const hi = Math.min(inSize, Math.floor(center + support + 0.5));
    let sum = 0;
    for (let i = lo; i < hi; i++) {
      const v = lanczos((i - center + 0.5) / filterScale);
      w[o * taps + (i - lo)] = v;
      sum += v;
    }
    if (sum !== 0) for (let i = 0; i < hi - lo; i++) w[o * taps + i] /= sum;
    first[o] = lo;
    count[o] = hi - lo;
  }
  return { first, count, w, taps };
}

/**
 * The picture `rgba` (4 bytes per pixel, row by row: a canvas's ImageData)
 * resampled to `outWidth` x `outHeight`, with Lanczos-3.
 */
export function resizeRgba(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  outWidth: number,
  outHeight: number,
): Uint8ClampedArray {
  if (!(width > 0 && height > 0 && outWidth > 0 && outHeight > 0)) {
    throw new Error('resizeRgba: no size');
  }
  // With transparency: colors premultiplied by their alpha while resampled.
  let translucent = false;
  for (let i = 3; i < rgba.length; i += 4) {
    if (rgba[i] !== 255) {
      translucent = true;
      break;
    }
  }
  let src = rgba;
  if (translucent) {
    src = new Uint8ClampedArray(rgba.length);
    for (let i = 0; i < rgba.length; i += 4) {
      const a = rgba[i + 3] / 255;
      src[i] = rgba[i] * a;
      src[i + 1] = rgba[i + 1] * a;
      src[i + 2] = rgba[i + 2] * a;
      src[i + 3] = rgba[i + 3];
    }
  }

  // Across: each row of the source to the new width.
  const across = weights(width, outWidth);
  const mid = new Uint8ClampedArray(outWidth * height * 4);
  for (let y = 0; y < height; y++) {
    const row = y * width * 4;
    const out = y * outWidth * 4;
    for (let o = 0; o < outWidth; o++) {
      const at = across.first[o];
      const n = across.count[o];
      const wo = o * across.taps;
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let k = 0; k < n; k++) {
        const c = across.w[wo + k];
        const s = row + (at + k) * 4;
        r += src[s] * c;
        g += src[s + 1] * c;
        b += src[s + 2] * c;
        a += src[s + 3] * c;
      }
      const d = out + o * 4;
      mid[d] = r;
      mid[d + 1] = g;
      mid[d + 2] = b;
      mid[d + 3] = a;
    }
  }

  // Down: each column of that to the new height.
  const down = weights(height, outHeight);
  const result = new Uint8ClampedArray(outWidth * outHeight * 4);
  const stride = outWidth * 4;
  for (let o = 0; o < outHeight; o++) {
    const at = down.first[o];
    const n = down.count[o];
    const wo = o * down.taps;
    const out = o * stride;
    for (let x = 0; x < stride; x += 4) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let k = 0; k < n; k++) {
        const c = down.w[wo + k];
        const s = (at + k) * stride + x;
        r += mid[s] * c;
        g += mid[s + 1] * c;
        b += mid[s + 2] * c;
        a += mid[s + 3] * c;
      }
      result[out + x] = r;
      result[out + x + 1] = g;
      result[out + x + 2] = b;
      result[out + x + 3] = a;
    }
  }

  if (translucent) {
    // Back to plain colors (a color is never above its alpha: the filter's
    // ringing could put it there).
    for (let i = 0; i < result.length; i += 4) {
      const a = result[i + 3];
      if (a === 0) {
        result[i] = result[i + 1] = result[i + 2] = 0;
        continue;
      }
      const k = 255 / a;
      result[i] = Math.min(result[i], a) * k;
      result[i + 1] = Math.min(result[i + 1], a) * k;
      result[i + 2] = Math.min(result[i + 2], a) * k;
    }
  }
  return result;
}
