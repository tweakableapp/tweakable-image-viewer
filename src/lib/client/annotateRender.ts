// SPDX-License-Identifier: LicenseRef-Tweakable
// Copyright (c) Tweakable - https://tweakable.app/license
//==============================================================================
// annotateRender.ts - Annotate's drawing for the saved file: the picture with
// its shapes on a canvas at its own size, the same geometry the screen shows
// (AnnotateLayer.svelte, both from annotate.ts).
//
// A blur's cells (annotate.ts blurCells) are kept per shape (BlurCache): the
// screen and the saved file draw the SAME cells, smoothed to the shape's size.
// Under a blur the picture is erased first, so even a half transparent cell
// lets nothing of it through.
//==============================================================================

import { type BlurShape, type Shape, arrowGeometry, blurCells, drawOrder } from './annotate';

/**
 * A blur's cells, as a tiny canvas (cols x rows pixels) and as a data: URL
 * (the screen's <image>).
 */
export interface BlurPatch {
  key: string;
  canvas: HTMLCanvasElement;
  url: string;
}

/**
 * The picture's pixels the blurs are made from, and each blur's cells,
 * remade only when its box changes. Its noise is the same for a shape each
 * time (a seed per shape), so a blur does not flicker while it moves.
 */
export class BlurCache {
  private patches = new Map<number, BlurPatch>();
  /**
   * A secret part of each shape's seed (new for each picture).
   */
  private salt = crypto.getRandomValues(new Uint32Array(1))[0];

  constructor(
    readonly rgba: Uint8ClampedArray,
    readonly width: number,
    readonly height: number,
  ) {}

  patch(s: BlurShape): BlurPatch {
    const key = `${s.x},${s.y},${s.w},${s.h}`;
    const kept = this.patches.get(s.id);
    if (kept?.key === key) return kept;
    const cells = blurCells(this.rgba, this.width, this.height, s, seeded(this.salt ^ s.id));
    const canvas = document.createElement('canvas');
    canvas.width = cells.cols;
    canvas.height = cells.rows;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('no canvas');
    ctx.putImageData(
      new ImageData(cells.rgba as Uint8ClampedArray<ArrayBuffer>, cells.cols, cells.rows),
      0,
      0,
    );
    const made = { key, canvas, url: canvas.toDataURL('image/png') };
    this.patches.set(s.id, made);
    return made;
  }
}

/**
 * Numbers in [0, 1) from a seed (mulberry32): the same seed, the same ones.
 */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * The picture (`source`, at its own size) with its shapes, on a new canvas.
 * `background` (a JPEG's white) is laid under everything, the erased blur
 * areas included.
 */
export function renderAnnotated(
  source: HTMLCanvasElement,
  shapes: readonly Shape[],
  blurs: BlurCache,
  background?: string,
): HTMLCanvasElement {
  const { width, height } = source;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('no canvas');
  if (background) {
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, width, height);
  }
  ctx.drawImage(source, 0, 0);
  for (const s of drawOrder(shapes)) {
    if (s.kind === 'blur') {
      if (!(s.w > 0 && s.h > 0)) continue;
      // Nothing of the picture stays under the cells.
      if (background) ctx.fillRect(s.x, s.y, s.w, s.h);
      else ctx.clearRect(s.x, s.y, s.w, s.h);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(blurs.patch(s).canvas, s.x, s.y, s.w, s.h);
    } else if (s.kind === 'rect') {
      ctx.strokeStyle = s.color;
      ctx.lineWidth = s.thickness;
      ctx.lineJoin = 'miter';
      ctx.strokeRect(s.x, s.y, s.w, s.h);
    } else {
      const g = arrowGeometry(s, width, height);
      ctx.strokeStyle = s.color;
      ctx.fillStyle = s.color;
      ctx.lineWidth = s.thickness;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(g.shaft.x1, g.shaft.y1);
      ctx.lineTo(g.shaft.x2, g.shaft.y2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(g.head[0].x, g.head[0].y);
      ctx.lineTo(g.head[1].x, g.head[1].y);
      ctx.lineTo(g.head[2].x, g.head[2].y);
      ctx.closePath();
      ctx.fill();
    }
    if (background) ctx.fillStyle = background;
  }
  return canvas;
}
