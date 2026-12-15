// SPDX-License-Identifier: LicenseRef-Tweakable
// Copyright (c) Tweakable - https://tweakable.app/license
//==============================================================================
// gif.ts - a GIF encoder for Convert > To GIF (the browser's canvas encodes
// PNG, JPEG and WebP, not GIF).
//
// encodeGif(rgba, width, height) gives the bytes of a GIF89a file: one frame,
// at most 256 colors. An image with that few colors keeps them exactly; one
// with more gets a palette of 256 (median cut) and Floyd-Steinberg dithering,
// so a photo keeps its shades. A pixel more than half transparent becomes
// transparent; the others are drawn opaque (a GIF has no partial alpha).
//
// Pure: no DOM, unit-tested in gif.test.ts.
//==============================================================================

/**
 * The most colors of a GIF palette.
 */
const GIF_MAX_COLORS = 256;

/**
 * At or above this alpha, a pixel is drawn (opaque); below, it is transparent.
 */
const ALPHA_DRAWN = 128;

/**
 * The bits per channel of the histogram the palette is cut from (and of the
 * cache of nearest colors): 5 = 32768 boxes, fine enough for 256 colors.
 */
const HIST_BITS = 5;
const HIST_SHIFT = 8 - HIST_BITS;
const HIST_SIZE = 1 << (3 * HIST_BITS);

/**
 * The GIF file of this image: `rgba` is 4 bytes per pixel, row by row (a
 * canvas's ImageData).
 */
export function encodeGif(rgba: Uint8ClampedArray, width: number, height: number): Uint8Array {
  if (!(width > 0 && height > 0) || rgba.length < width * height * 4) {
    throw new Error('encodeGif: no image');
  }
  const { palette, indices, transparentIndex } = quantize(rgba, width, height);
  // The palette's size is a power of two, at least 2 (its bits are 1 to 8).
  let bits = 1;
  while (1 << bits < palette.length / 3) bits++;
  const tableSize = 1 << bits;

  const out = new ByteWriter(width * height + 1024);
  out.bytes([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]); // "GIF89a"
  // The logical screen: its size, a global color table of 2^bits colors.
  out.u16(width);
  out.u16(height);
  out.byte(0x80 | ((bits - 1) << 4) | (bits - 1));
  out.byte(0); // background color index
  out.byte(0); // pixel aspect ratio: none given
  for (let i = 0; i < tableSize * 3; i++) out.byte(i < palette.length ? palette[i] : 0);
  // The graphic control extension: the transparent color, when there is one.
  if (transparentIndex >= 0) {
    out.bytes([0x21, 0xf9, 0x04, 0x01, 0x00, 0x00, transparentIndex, 0x00]);
  }
  // The image: all of the screen, no local color table, not interlaced.
  out.byte(0x2c);
  out.u16(0);
  out.u16(0);
  out.u16(width);
  out.u16(height);
  out.byte(0);
  // Its pixels, LZW-compressed, in sub-blocks of at most 255 bytes.
  const minCodeSize = Math.max(2, bits);
  out.byte(minCodeSize);
  const data = lzwEncode(indices, minCodeSize);
  for (let at = 0; at < data.length; at += 255) {
    const n = Math.min(255, data.length - at);
    out.byte(n);
    out.bytes(data.subarray(at, at + n));
  }
  out.byte(0);
  out.byte(0x3b); // trailer
  return out.result();
}

/**
 * The image as palette indices: its palette (r, g, b, ...), one index per
 * pixel, and the index of the transparent color (-1 = none).
 */
function quantize(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
): { palette: number[]; indices: Uint8Array; transparentIndex: number } {
  const count = width * height;
  // The colors drawn, until there are more than a palette holds.
  let transparent = false;
  const exact = new Map<number, number>();
  let tooMany = false;
  for (let i = 0; i < count; i++) {
    const o = i * 4;
    if (rgba[o + 3] < ALPHA_DRAWN) {
      transparent = true;
      continue;
    }
    if (tooMany) continue;
    const c = (rgba[o] << 16) | (rgba[o + 1] << 8) | rgba[o + 2];
    if (!exact.has(c)) {
      exact.set(c, exact.size);
      if (exact.size > GIF_MAX_COLORS) tooMany = true;
    }
  }
  const maxColors = GIF_MAX_COLORS - (transparent ? 1 : 0);
  const indices = new Uint8Array(count);

  if (!tooMany && exact.size <= maxColors) {
    // Few colors: each one exactly.
    const palette: number[] = [];
    for (const c of exact.keys()) palette.push((c >> 16) & 255, (c >> 8) & 255, c & 255);
    const transparentIndex = transparent ? exact.size : -1;
    if (transparent) palette.push(0, 0, 0);
    if (palette.length < 6) palette.push(0, 0, 0);
    for (let i = 0; i < count; i++) {
      const o = i * 4;
      indices[i] =
        rgba[o + 3] < ALPHA_DRAWN
          ? transparentIndex
          : (exact.get((rgba[o] << 16) | (rgba[o + 1] << 8) | rgba[o + 2]) as number);
    }
    return { palette, indices, transparentIndex };
  }

  // Many colors: a palette cut from the histogram, then dithering.
  const palette = medianCut(rgba, count, maxColors);
  const colors = palette.length / 3;
  const transparentIndex = transparent ? colors : -1;
  if (transparent) palette.push(0, 0, 0);
  ditherToPalette(rgba, width, height, palette, colors, transparentIndex, indices);
  return { palette, indices, transparentIndex };
}

/**
 * One box of the median cut: the histogram cells it holds, and their pixels.
 */
interface Box {
  cells: number[];
  pixels: number;
  /**
   * Its widest channel (0 = red, 1 = green, 2 = blue) and that width.
   */
  channel: number;
  range: number;
}

/**
 * A palette of at most `maxColors` colors for the drawn pixels: the color
 * space is cut in two, again and again, at the median of the box that most
 * needs it (its widest channel times its pixels); each box gives its average
 * color.
 */
function medianCut(rgba: Uint8ClampedArray, count: number, maxColors: number): number[] {
  const hist = new Uint32Array(HIST_SIZE);
  const sums = new Float64Array(HIST_SIZE * 3);
  for (let i = 0; i < count; i++) {
    const o = i * 4;
    if (rgba[o + 3] < ALPHA_DRAWN) continue;
    const cell = cellOf(rgba[o], rgba[o + 1], rgba[o + 2]);
    hist[cell]++;
    sums[cell * 3] += rgba[o];
    sums[cell * 3 + 1] += rgba[o + 1];
    sums[cell * 3 + 2] += rgba[o + 2];
  }
  const cells: number[] = [];
  for (let c = 0; c < HIST_SIZE; c++) if (hist[c]) cells.push(c);
  const boxes = [makeBox(cells, hist)];
  while (boxes.length < maxColors) {
    let best = -1;
    let bestScore = 0;
    for (let b = 0; b < boxes.length; b++) {
      const box = boxes[b];
      if (box.cells.length < 2) continue;
      const score = box.range * box.pixels;
      if (score > bestScore) {
        bestScore = score;
        best = b;
      }
    }
    if (best < 0) break;
    const [a, b] = splitBox(boxes[best], hist);
    boxes.splice(best, 1, a, b);
  }
  const palette: number[] = [];
  for (const box of boxes) {
    let n = 0;
    let r = 0;
    let g = 0;
    let bl = 0;
    for (const c of box.cells) {
      n += hist[c];
      r += sums[c * 3];
      g += sums[c * 3 + 1];
      bl += sums[c * 3 + 2];
    }
    palette.push(Math.round(r / n), Math.round(g / n), Math.round(bl / n));
  }
  return palette;
}

/**
 * The histogram cell of a color.
 */
function cellOf(r: number, g: number, b: number): number {
  return (
    ((r >> HIST_SHIFT) << (2 * HIST_BITS)) | ((g >> HIST_SHIFT) << HIST_BITS) | (b >> HIST_SHIFT)
  );
}

/**
 * One channel (0 = red, 1 = green, 2 = blue) of a histogram cell.
 */
function channelOf(cell: number, channel: number): number {
  return (cell >> ((2 - channel) * HIST_BITS)) & ((1 << HIST_BITS) - 1);
}

function makeBox(cells: number[], hist: Uint32Array): Box {
  let pixels = 0;
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const c of cells) {
    pixels += hist[c];
    for (let ch = 0; ch < 3; ch++) {
      const v = channelOf(c, ch);
      if (v < min[ch]) min[ch] = v;
      if (v > max[ch]) max[ch] = v;
    }
  }
  let channel = 0;
  for (let ch = 1; ch < 3; ch++) if (max[ch] - min[ch] > max[channel] - min[channel]) channel = ch;
  return { cells, pixels, channel, range: max[channel] - min[channel] };
}

/**
 * Cut a box in two along its widest channel, where half of its pixels are on
 * each side.
 */
function splitBox(box: Box, hist: Uint32Array): [Box, Box] {
  const sorted = [...box.cells].sort(
    (a, b) => channelOf(a, box.channel) - channelOf(b, box.channel),
  );
  let seen = 0;
  let at = 1;
  for (let i = 0; i < sorted.length - 1; i++) {
    seen += hist[sorted[i]];
    at = i + 1;
    if (seen * 2 >= box.pixels) break;
  }
  return [makeBox(sorted.slice(0, at), hist), makeBox(sorted.slice(at), hist)];
}

/**
 * Give each pixel its palette color, carrying each one's error over to the
 * pixels not done yet (Floyd-Steinberg: 7/16 right, 3/16 below left, 5/16
 * below, 1/16 below right). The nearest color of each histogram cell is
 * looked up once.
 */
function ditherToPalette(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  palette: number[],
  colors: number,
  transparentIndex: number,
  indices: Uint8Array,
) {
  const nearestOfCell = new Int16Array(HIST_SIZE).fill(-1);
  // The errors carried to this row and to the next one (r, g, b per pixel,
  // one pixel of margin on each side).
  let row = new Float32Array((width + 2) * 3);
  let below = new Float32Array((width + 2) * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const o = i * 4;
      if (rgba[o + 3] < ALPHA_DRAWN) {
        indices[i] = transparentIndex;
        continue;
      }
      const e = (x + 1) * 3;
      const r = clamp255(rgba[o] + row[e]);
      const g = clamp255(rgba[o + 1] + row[e + 1]);
      const b = clamp255(rgba[o + 2] + row[e + 2]);
      const cell = cellOf(r, g, b);
      let p = nearestOfCell[cell];
      if (p < 0) {
        p = nearestColor(palette, colors, r, g, b);
        nearestOfCell[cell] = p;
      }
      indices[i] = p;
      const er = r - palette[p * 3];
      const eg = g - palette[p * 3 + 1];
      const eb = b - palette[p * 3 + 2];
      row[e + 3] += (er * 7) / 16;
      row[e + 4] += (eg * 7) / 16;
      row[e + 5] += (eb * 7) / 16;
      below[e - 3] += (er * 3) / 16;
      below[e - 2] += (eg * 3) / 16;
      below[e - 1] += (eb * 3) / 16;
      below[e] += (er * 5) / 16;
      below[e + 1] += (eg * 5) / 16;
      below[e + 2] += (eb * 5) / 16;
      below[e + 3] += er / 16;
      below[e + 4] += eg / 16;
      below[e + 5] += eb / 16;
    }
    [row, below] = [below, row];
    below.fill(0);
  }
}

function clamp255(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
}

/**
 * The palette index of the color closest to (r, g, b).
 */
function nearestColor(palette: number[], colors: number, r: number, g: number, b: number): number {
  let best = 0;
  let bestDist = Infinity;
  for (let p = 0; p < colors; p++) {
    const dr = palette[p * 3] - r;
    const dg = palette[p * 3 + 1] - g;
    const db = palette[p * 3 + 2] - b;
    const d = dr * dr + dg * dg + db * db;
    if (d < bestDist) {
      bestDist = d;
      best = p;
    }
  }
  return best;
}

/**
 * The GIF variant of LZW: codes of `minCodeSize + 1` bits, growing up to 12,
 * a clear code first and whenever the table is full, the end code last;
 * packed least significant bit first.
 */
function lzwEncode(indices: Uint8Array, minCodeSize: number): Uint8Array {
  const clearCode = 1 << minCodeSize;
  const endCode = clearCode + 1;
  // The table: (prefix code, next index) -> code. A cell is valid only when its
  // stamp is the current generation, so a clear costs nothing.
  const codes = new Int32Array(4096 * 256);
  const stamps = new Int32Array(4096 * 256);
  let generation = 1;
  let codeSize = minCodeSize + 1;
  let nextCode = endCode + 1;

  const out = new ByteWriter(indices.length + 16);
  let acc = 0;
  let accBits = 0;
  const emit = (code: number) => {
    acc |= code << accBits;
    accBits += codeSize;
    while (accBits >= 8) {
      out.byte(acc & 255);
      acc >>>= 8;
      accBits -= 8;
    }
  };

  emit(clearCode);
  let prefix = indices[0];
  for (let i = 1; i < indices.length; i++) {
    const k = indices[i];
    const key = (prefix << 8) | k;
    if (stamps[key] === generation) {
      prefix = codes[key];
      continue;
    }
    emit(prefix);
    if (nextCode === 4096) {
      emit(clearCode);
      generation++;
      codeSize = minCodeSize + 1;
      nextCode = endCode + 1;
    } else {
      if (nextCode >= 1 << codeSize) codeSize++;
      codes[key] = nextCode++;
      stamps[key] = generation;
    }
    prefix = k;
  }
  emit(prefix);
  emit(endCode);
  if (accBits > 0) out.byte(acc & 255);
  return out.result();
}

/**
 * A byte buffer that grows as it is written.
 */
class ByteWriter {
  private buf: Uint8Array;
  private length = 0;

  constructor(size: number) {
    this.buf = new Uint8Array(Math.max(16, size));
  }

  byte(v: number) {
    if (this.length === this.buf.length) this.grow(1);
    this.buf[this.length++] = v;
  }

  bytes(v: ArrayLike<number>) {
    if (this.length + v.length > this.buf.length) this.grow(v.length);
    this.buf.set(v, this.length);
    this.length += v.length;
  }

  u16(v: number) {
    this.byte(v & 255);
    this.byte((v >> 8) & 255);
  }

  result(): Uint8Array {
    return this.buf.slice(0, this.length);
  }

  private grow(more: number) {
    const next = new Uint8Array(Math.max(this.buf.length * 2, this.length + more));
    next.set(this.buf.subarray(0, this.length));
    this.buf = next;
  }
}
