// SPDX-License-Identifier: LicenseRef-Tweakable
// Copyright (c) Tweakable - https://tweakable.app/license
//==============================================================================
// convert.ts - Convert > To PNG / JPEG / GIF / WebP: the formats, the name and
// settings each conversion gets, and the image drawn and encoded again. Also
// Resize's own part (resizeImage: the picture resampled by resize.ts, then
// encoded the same way, in its own format).
//
// The settings are those that suit most pictures, so there is nothing to ask:
// - JPEG: quality 92% (a camera's "fine"); it has no transparency, so a
//   transparent part turns white.
// - WebP: lossless from a lossless picture (PNG, GIF, BMP, ICO, SVG: nothing
//   lost), quality 90% from a lossy one (JPEG, WebP, AVIF: already compressed,
//   lossless would only make it bigger).
// - GIF: at most 256 colors (gif.ts): exact when the picture has that few,
//   else a palette and dithering.
// - PNG: lossless, nothing to choose.
//
// The picture is decoded again from its file (the page reads it through the
// main process) and drawn at its own size, upright (a photo's EXIF
// orientation is applied); its metadata (EXIF, a color profile) is not kept.
// An animated GIF or WebP gives its first frame. The main process then shows
// the save dialog (window.tweakable.viewer.saveConverted).
//==============================================================================

import { encodeGif } from './gif';
import { resizeRgba, resizedSize } from './resize';
import { splitName } from './viewer';

/**
 * The formats an image converts to.
 */
export type ConvertFormat = 'png' | 'jpeg' | 'gif' | 'webp';

/**
 * Each format's name (in the menu and the save dialog), the extension of the
 * file it saves, and its MIME type.
 */
export const CONVERT_FORMATS: readonly {
  format: ConvertFormat;
  name: string;
  extension: string;
  mime: string;
}[] = [
  { format: 'png', name: 'PNG', extension: 'png', mime: 'image/png' },
  { format: 'jpeg', name: 'JPEG', extension: 'jpg', mime: 'image/jpeg' },
  { format: 'gif', name: 'GIF', extension: 'gif', mime: 'image/gif' },
  { format: 'webp', name: 'WebP', extension: 'webp', mime: 'image/webp' },
];

/**
 * The JPEG quality (0 to 1).
 */
export const JPEG_QUALITY = 0.92;

/**
 * The WebP quality from a lossy picture; 1 = lossless (Chromium's WebP
 * encoder is lossless at 1).
 */
export const WEBP_LOSSY_QUALITY = 0.9;

/**
 * What a transparent part becomes in a JPEG.
 */
export const JPEG_BACKGROUND = '#ffffff';

/**
 * The MIME type of each image type the app opens (by extension), to decode
 * its bytes.
 */
const SOURCE_MIME: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
  svg: 'image/svg+xml',
};

/**
 * The types that lose nothing: converted to WebP, they stay lossless.
 */
const LOSSLESS_SOURCES = new Set(['png', 'gif', 'bmp', 'ico', 'svg']);

/**
 * The extension of a path, in lower case ('' = none).
 */
function extensionOf(filePath: string): string {
  return splitName(filePath).extension.toLowerCase();
}

/**
 * The format a file already is, when it is one of those it converts to (by
 * its extension): its own entry of the menu does nothing.
 */
export function formatOfPath(filePath: string): ConvertFormat | null {
  const ext = extensionOf(filePath);
  if (ext === 'jpg' || ext === 'jpeg') return 'jpeg';
  if (ext === 'png' || ext === 'gif' || ext === 'webp') return ext;
  return null;
}

/**
 * The MIME type to decode a file's bytes with ('' = let the browser guess).
 */
export function sourceMimeType(filePath: string): string {
  return SOURCE_MIME[extensionOf(filePath)] ?? '';
}

/**
 * The name the converted file is offered under: the picture's name with the
 * format's extension (photo.jpg -> photo.png).
 */
export function convertedFileName(filePath: string, format: ConvertFormat): string {
  return `${splitName(filePath).base}.${formatInfo(format).extension}`;
}

/**
 * A format's entry of CONVERT_FORMATS.
 */
export function formatInfo(format: ConvertFormat) {
  const info = CONVERT_FORMATS.find((f) => f.format === format);
  if (!info) throw new Error(`unknown format: ${format}`);
  return info;
}

/**
 * How a picture is encoded in a format: its MIME type, the quality (JPEG,
 * WebP) and the color drawn under it (JPEG: no transparency).
 */
export function encodeSettings(
  filePath: string,
  format: ConvertFormat,
): { mime: string; quality?: number; background?: string } {
  const { mime } = formatInfo(format);
  if (format === 'jpeg') return { mime, quality: JPEG_QUALITY, background: JPEG_BACKGROUND };
  if (format === 'webp') {
    return { mime, quality: LOSSLESS_SOURCES.has(extensionOf(filePath)) ? 1 : WEBP_LOSSY_QUALITY };
  }
  return { mime };
}

/**
 * The format a picture is saved in once resized: its own when it is one the
 * app encodes, else PNG for a lossless type (SVG, BMP, ICO) and JPEG for AVIF
 * (photos).
 */
export function resizeFormat(filePath: string): ConvertFormat {
  return formatOfPath(filePath) ?? (extensionOf(filePath) === 'avif' ? 'jpeg' : 'png');
}

/**
 * Decode a picture's file bytes (an <img> on a blob: URL: what the page
 * shows, EXIF orientation applied). Gives the image, and a function that
 * frees its URL.
 */
async function decodeBytes(bytes: Uint8Array, filePath: string) {
  const url = URL.createObjectURL(
    new Blob([bytes as BlobPart], { type: sourceMimeType(filePath) }),
  );
  const img = new Image();
  img.src = url;
  try {
    await img.decode();
  } catch (err) {
    URL.revokeObjectURL(url);
    throw err;
  }
  return { img, free: () => URL.revokeObjectURL(url) };
}

/**
 * A canvas of this size and its 2D context (`readBack`: its pixels will be
 * read, e.g. for a GIF).
 */
function makeCanvas(width: number, height: number, readBack = false) {
  if (!(width > 0 && height > 0)) throw new Error('no size');
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: readBack });
  if (!ctx) throw new Error('no canvas');
  return { canvas, ctx };
}

/**
 * Free a canvas's memory now, not at the next garbage collection.
 */
export function freeCanvas(canvas: HTMLCanvasElement) {
  canvas.width = 0;
  canvas.height = 0;
}

/**
 * The bytes of what a canvas holds, encoded in `format` for the picture at
 * `filePath` (encodeSettings).
 */
export async function encodeCanvas(
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
  filePath: string,
  format: ConvertFormat,
): Promise<Uint8Array> {
  if (format === 'gif') {
    return encodeGif(
      ctx.getImageData(0, 0, canvas.width, canvas.height).data,
      canvas.width,
      canvas.height,
    );
  }
  const { mime, quality } = encodeSettings(filePath, format);
  const out = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, mime, quality));
  // A canvas too big to encode gives no blob; another type = not supported.
  if (!out || out.type !== mime) throw new Error('not encoded');
  return new Uint8Array(await out.arrayBuffer());
}

/**
 * The bytes of the picture at `filePath` (its file's `bytes`) converted to
 * `format`. `fallbackWidth` / `fallbackHeight` size a picture with no size of
 * its own (an SVG without width / height). Throws when it cannot be decoded
 * or encoded.
 */
export async function convertImage(
  bytes: Uint8Array,
  filePath: string,
  format: ConvertFormat,
  fallbackWidth: number,
  fallbackHeight: number,
): Promise<Uint8Array> {
  const { img, free } = await decodeBytes(bytes, filePath);
  let canvas: HTMLCanvasElement | null = null;
  try {
    const width = img.naturalWidth || Math.round(fallbackWidth);
    const height = img.naturalHeight || Math.round(fallbackHeight);
    const made = makeCanvas(width, height, format === 'gif');
    canvas = made.canvas;
    const { background } = encodeSettings(filePath, format);
    if (background) {
      made.ctx.fillStyle = background;
      made.ctx.fillRect(0, 0, width, height);
    }
    made.ctx.drawImage(img, 0, 0, width, height);
    return await encodeCanvas(canvas, made.ctx, filePath, format);
  } finally {
    free();
    if (canvas) freeCanvas(canvas);
  }
}

/**
 * The bytes of the picture at `filePath` (its file's `bytes`) resized to
 * `percent` of its own size, in its resizeFormat. A raster picture is
 * resampled with Lanczos-3 (resize.ts); an SVG is drawn again at the new size
 * (a vector stays sharp). Throws when it cannot be decoded or encoded, or has
 * no size of its own.
 */
export async function resizeImage(
  bytes: Uint8Array,
  filePath: string,
  percent: number,
): Promise<{ bytes: Uint8Array; format: ConvertFormat }> {
  const format = resizeFormat(filePath);
  const { background } = encodeSettings(filePath, format);
  const { img, free } = await decodeBytes(bytes, filePath);
  const canvases: HTMLCanvasElement[] = [];
  try {
    const width = img.naturalWidth;
    const height = img.naturalHeight;
    if (!(width > 0 && height > 0)) throw new Error('no size of its own');
    const size = resizedSize(width, height, percent);
    const out = makeCanvas(size.width, size.height, format === 'gif');
    canvases.push(out.canvas);
    if (sourceMimeType(filePath) === 'image/svg+xml') {
      if (background) {
        out.ctx.fillStyle = background;
        out.ctx.fillRect(0, 0, size.width, size.height);
      }
      out.ctx.drawImage(img, 0, 0, size.width, size.height);
    } else {
      // Its own pixels, resampled.
      const source = makeCanvas(width, height, true);
      canvases.push(source.canvas);
      source.ctx.drawImage(img, 0, 0);
      const pixels = resizeRgba(
        source.ctx.getImageData(0, 0, width, height).data,
        width,
        height,
        size.width,
        size.height,
      );
      freeCanvas(source.canvas);
      if (background) flattenOn(pixels, background);
      out.ctx.putImageData(
        new ImageData(pixels as Uint8ClampedArray<ArrayBuffer>, size.width, size.height),
        0,
        0,
      );
    }
    return { bytes: await encodeCanvas(out.canvas, out.ctx, filePath, format), format };
  } finally {
    free();
    for (const c of canvases) freeCanvas(c);
  }
}

/**
 * Lay pixels (RGBA) on a plain `#rrggbb` color: they become opaque.
 */
function flattenOn(rgba: Uint8ClampedArray, color: string) {
  const r = parseInt(color.slice(1, 3), 16);
  const g = parseInt(color.slice(3, 5), 16);
  const b = parseInt(color.slice(5, 7), 16);
  for (let i = 0; i < rgba.length; i += 4) {
    const a = rgba[i + 3] / 255;
    if (a === 1) continue;
    rgba[i] = rgba[i] * a + r * (1 - a);
    rgba[i + 1] = rgba[i + 1] * a + g * (1 - a);
    rgba[i + 2] = rgba[i + 2] * a + b * (1 - a);
    rgba[i + 3] = 255;
  }
}

/**
 * Annotate's start: the picture's file `bytes` decoded on a canvas at its own
 * size (an SVG drawn at its own width / height), with its pixels. Throws when
 * it cannot be decoded or has no size of its own.
 */
export async function decodeToCanvas(
  bytes: Uint8Array,
  filePath: string,
): Promise<{ canvas: HTMLCanvasElement; rgba: Uint8ClampedArray }> {
  const { img, free } = await decodeBytes(bytes, filePath);
  try {
    const { canvas, ctx } = makeCanvas(img.naturalWidth, img.naturalHeight, true);
    ctx.drawImage(img, 0, 0);
    return { canvas, rgba: ctx.getImageData(0, 0, canvas.width, canvas.height).data };
  } finally {
    free();
  }
}
