// SPDX-License-Identifier: LicenseRef-Tweakable
// Copyright (c) Tweakable - https://tweakable.app/license
//==============================================================================
// annotate.ts - Annotate's shapes and their rules: an outlined rectangle, a
// blurred rectangle and an arrow, drawn over the picture, each editable until
// saved, with undo / redo.
//
// Everything is in the picture's own pixels (0, 0 = its top left corner), so
// the shapes are the same on screen (any zoom) and in the saved file. The page
// turns pointer positions into those pixels and gives each gesture to an
// Annotations object: pointerDown / pointerMove / pointerUp draw a new shape,
// or move or reshape one (its corners, an arrow's ends). Every finished change
// is one step of the history (undo, redo).
//
// The blur hides for good: the area is NOT a filter over the picture, it is
// replaced by a few cells of average color (blurCells: at most BLUR_CELLS
// along its longer side, none smaller than BLUR_MIN_CELL pixels) with random
// noise added, then smoothed when drawn. Nothing of what was under it is in
// the saved file, so no deblurring (an AI's included) can bring it back.
//
// Pure: no DOM, unit-tested in annotate.test.ts. The drawing itself is
// annotateRender.ts (the saved file) and AnnotateLayer.svelte (the screen).
//==============================================================================

import { splitName } from './viewer';

/**
 * The tools that draw a shape.
 */
export type AnnotateTool = 'rect' | 'blur' | 'arrow';

/**
 * An outlined rectangle: its box, outline color (`#rrggbb`) and thickness.
 */
export interface RectShape {
  id: number;
  kind: 'rect';
  x: number;
  y: number;
  w: number;
  h: number;
  color: string;
  thickness: number;
}

/**
 * A blurred rectangle: its box only.
 */
export interface BlurShape {
  id: number;
  kind: 'blur';
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * An arrow from (x1, y1) to its head at (x2, y2).
 */
export interface ArrowShape {
  id: number;
  kind: 'arrow';
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: string;
  thickness: number;
}

export type Shape = RectShape | BlurShape | ArrowShape;

/**
 * What a pointer is on: a shape's body (to move it), a box corner, or an
 * arrow's end (to reshape it).
 */
export type ShapePart = 'body' | 'nw' | 'ne' | 'sw' | 'se' | 'start' | 'end';

/**
 * A point in the picture's pixels.
 */
export interface Point {
  x: number;
  y: number;
}

/**
 * The colors offered (the first is the default), before "any color".
 */
export const ANNOTATE_COLORS: readonly string[] = [
  '#e5383b',
  '#f77f00',
  '#fcbf49',
  '#2bb673',
  '#1d70e0',
  '#8e44ad',
  '#ffffff',
  '#111111',
];

/**
 * The thicknesses offered, as a share of the picture's longer side (so a
 * "medium" line looks the same on a small picture and a photo). The default is
 * the second.
 */
export const THICKNESS_STEPS: readonly number[] = [0.003, 0.006, 0.012, 0.02];
export const DEFAULT_THICKNESS_STEP = 1;

/**
 * How near a shape the pointer selects it, in screen pixels.
 */
export const HIT_TOLERANCE_SCREEN = 7;

/**
 * A thickness step in pixels, for a picture of this size (at least 1).
 */
export function thicknessPixels(step: number, width: number, height: number): number {
  const share = THICKNESS_STEPS[Math.max(0, Math.min(THICKNESS_STEPS.length - 1, step))];
  return Math.max(1, Math.round(share * Math.max(width, height)));
}

/**
 * The blur's cells: at most this many along the area's longer side...
 */
export const BLUR_CELLS = 6;

/**
 * ... and none smaller than this (in pixels), so even small text is gone.
 */
export const BLUR_MIN_CELL = 16;

/**
 * How far (0 to 255) the noise moves each cell's color, either way (its three
 * channels together: lighter or darker).
 */
export const BLUR_NOISE = 12;

/**
 * The shortest side a box may have, and the shortest arrow, in SCREEN pixels:
 * a shorter gesture is a click, not a shape.
 */
const MIN_BOX_SCREEN = 4;
const MIN_ARROW_SCREEN = 8;

/**
 * The boxes are whole pixels (what is saved).
 */
function round(v: number) {
  return Math.round(v);
}

/**
 * Keep a value between two bounds.
 */
function clamp(v: number, lo: number, hi: number) {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * The box with these two corners, in any order.
 */
function boxOf(a: Point, b: Point) {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    w: Math.abs(b.x - a.x),
    h: Math.abs(b.y - a.y),
  };
}

/**
 * How an arrow is drawn: its shaft (a line, round at its start) and its head
 * (a filled triangle: tip, then the two corners of its base). The head grows
 * with the thickness and the picture, and shrinks on a short arrow.
 */
export function arrowGeometry(a: ArrowShape, width: number, height: number) {
  const dx = a.x2 - a.x1;
  const dy = a.y2 - a.y1;
  const length = Math.hypot(dx, dy) || 1;
  const ux = dx / length;
  const uy = dy / length;
  let head = Math.max(a.thickness * 3.5, Math.max(width, height) * 0.015);
  head = Math.min(head, length * 0.6);
  const half = head * 0.55;
  const baseX = a.x2 - ux * head;
  const baseY = a.y2 - uy * head;
  // The shaft ends inside the head, so its end never shows past it.
  const shaftEnd = Math.min(length, Math.max(0, length - head * 0.5));
  return {
    shaft: { x1: a.x1, y1: a.y1, x2: a.x1 + ux * shaftEnd, y2: a.y1 + uy * shaftEnd },
    head: [
      { x: a.x2, y: a.y2 },
      { x: baseX - uy * half, y: baseY + ux * half },
      { x: baseX + uy * half, y: baseY - ux * half },
    ],
  };
}

/**
 * The distance from p to the segment a-b.
 */
function distanceToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 ? clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / len2, 0, 1) : 0;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/**
 * Is p inside the triangle?
 */
function inTriangle(p: Point, [a, b, c]: Point[]): boolean {
  const side = (u: Point, v: Point) => (v.x - u.x) * (p.y - u.y) - (v.y - u.y) * (p.x - u.x);
  const d1 = side(a, b);
  const d2 = side(b, c);
  const d3 = side(c, a);
  return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
}

/**
 * The order the shapes are drawn in: the blurs first (they hide the picture),
 * then the rectangles and arrows over them, each group oldest first.
 */
export function drawOrder(shapes: readonly Shape[]): Shape[] {
  return [...shapes.filter((s) => s.kind === 'blur'), ...shapes.filter((s) => s.kind !== 'blur')];
}

/**
 * The handles a shape is reshaped by, and where they are.
 */
export function handlesOf(s: Shape): { part: ShapePart; x: number; y: number }[] {
  if (s.kind === 'arrow') {
    return [
      { part: 'start', x: s.x1, y: s.y1 },
      { part: 'end', x: s.x2, y: s.y2 },
    ];
  }
  return [
    { part: 'nw', x: s.x, y: s.y },
    { part: 'ne', x: s.x + s.w, y: s.y },
    { part: 'sw', x: s.x, y: s.y + s.h },
    { part: 'se', x: s.x + s.w, y: s.y + s.h },
  ];
}

/**
 * Is p on this shape (within `tolerance` pixels)? A rectangle is hit on its
 * outline (its inside is the picture: a new shape may start there), a blur
 * anywhere inside, an arrow on its shaft or head.
 */
export function hitsShape(s: Shape, p: Point, tolerance: number, width = 0, height = 0): boolean {
  if (s.kind === 'blur') {
    return (
      p.x >= s.x - tolerance &&
      p.x <= s.x + s.w + tolerance &&
      p.y >= s.y - tolerance &&
      p.y <= s.y + s.h + tolerance
    );
  }
  const reach = s.thickness / 2 + tolerance;
  if (s.kind === 'rect') {
    const corners = [
      { x: s.x, y: s.y },
      { x: s.x + s.w, y: s.y },
      { x: s.x + s.w, y: s.y + s.h },
      { x: s.x, y: s.y + s.h },
    ];
    return corners.some((c, i) => distanceToSegment(p, c, corners[(i + 1) % 4]) <= reach);
  }
  const g = arrowGeometry(s, width, height);
  return (
    distanceToSegment(p, { x: g.shaft.x1, y: g.shaft.y1 }, { x: g.shaft.x2, y: g.shaft.y2 }) <=
      reach || inTriangle(p, g.head)
  );
}

/**
 * The cells a blur draws (see the file's header): `cols` x `rows` colors
 * (RGBA, row by row), each the average of the picture's pixels under it plus
 * noise. `rgba` is the whole picture (width x height, 4 bytes per pixel);
 * `random` gives numbers in [0, 1).
 */
export function blurCells(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  box: { x: number; y: number; w: number; h: number },
  random: () => number,
): { cols: number; rows: number; rgba: Uint8ClampedArray } {
  const x0 = clamp(Math.floor(box.x), 0, width);
  const y0 = clamp(Math.floor(box.y), 0, height);
  const x1 = clamp(Math.ceil(box.x + box.w), x0, width);
  const y1 = clamp(Math.ceil(box.y + box.h), y0, height);
  const w = Math.max(1, x1 - x0);
  const h = Math.max(1, y1 - y0);
  const cell = Math.max(BLUR_MIN_CELL, Math.ceil(Math.max(w, h) / BLUR_CELLS));
  const cols = Math.max(1, Math.round(w / cell));
  const rows = Math.max(1, Math.round(h / cell));
  const sums = new Float64Array(cols * rows * 4);
  const counts = new Float64Array(cols * rows);
  for (let y = y0; y < y1; y++) {
    const row = Math.min(rows - 1, Math.floor(((y - y0) * rows) / h));
    for (let x = x0; x < x1; x++) {
      const col = Math.min(cols - 1, Math.floor(((x - x0) * cols) / w));
      const c = row * cols + col;
      const o = (y * width + x) * 4;
      // Colors weighted by their alpha (a transparent pixel adds no color).
      const a = rgba[o + 3];
      sums[c * 4] += rgba[o] * a;
      sums[c * 4 + 1] += rgba[o + 1] * a;
      sums[c * 4 + 2] += rgba[o + 2] * a;
      sums[c * 4 + 3] += a;
      counts[c]++;
    }
  }
  const out = new Uint8ClampedArray(cols * rows * 4);
  for (let c = 0; c < cols * rows; c++) {
    const alpha = sums[c * 4 + 3];
    // The same for the three channels: lighter or darker, never tinted.
    const noise = (random() * 2 - 1) * BLUR_NOISE;
    for (let ch = 0; ch < 3; ch++) {
      const mean = alpha ? sums[c * 4 + ch] / alpha : 0;
      out[c * 4 + ch] = mean + noise;
    }
    out[c * 4 + 3] = counts[c] ? alpha / counts[c] : 0;
  }
  return { cols, rows, rgba: out };
}

/**
 * The style a new shape gets (and that a selected one can be given).
 */
export interface ShapeStyle {
  color: string;
  thickness: number;
}

/**
 * The shapes over one picture, the one selected, the gesture under way, and
 * the history. Every method that changes the shapes makes a NEW array (the
 * page redraws from `shapes`).
 */
export class Annotations {
  shapes: readonly Shape[] = [];
  selected: number | null = null;
  private past: (readonly Shape[])[] = [];
  private future: (readonly Shape[])[] = [];
  /**
   * The shapes as last saved (or as they started): unchanged = not dirty.
   */
  private readonly startShapes: readonly Shape[] = this.shapes;
  private nextId = 1;
  private gesture: {
    kind: 'create' | 'move' | 'reshape';
    id: number;
    part: ShapePart;
    from: Point;
    before: readonly Shape[];
    original: Shape;
    /**
     * Its minimum size, in picture pixels (the screen size at this zoom).
     */
    minBox: number;
    minArrow: number;
  } | null = null;

  constructor(
    readonly width: number,
    readonly height: number,
  ) {}

  get canUndo() {
    return this.past.length > 0;
  }

  get canRedo() {
    return this.future.length > 0;
  }

  /**
   * Changed since the start or the last save?
   */
  /**
   * Whether anything changed since annotating started (an undo back to the
   * start is not a change).
   */
  get dirty() {
    return this.shapes !== this.startShapes;
  }

  get selectedShape(): Shape | null {
    return this.shapes.find((s) => s.id === this.selected) ?? null;
  }

  /**
   * What is at p: the selected shape's handles first, then the shapes from the
   * top one down. `tolerance` is in picture pixels.
   */
  hitTest(p: Point, tolerance: number): { id: number; part: ShapePart } | null {
    const sel = this.selectedShape;
    if (sel) {
      for (const h of handlesOf(sel)) {
        if (Math.hypot(p.x - h.x, p.y - h.y) <= tolerance * 1.5)
          return { id: sel.id, part: h.part };
      }
      if (hitsShape(sel, p, tolerance, this.width, this.height)) {
        return { id: sel.id, part: 'body' };
      }
    }
    const order = drawOrder(this.shapes);
    for (let i = order.length - 1; i >= 0; i--) {
      if (hitsShape(order[i], p, tolerance, this.width, this.height)) {
        return { id: order[i].id, part: 'body' };
      }
    }
    return null;
  }

  /**
   * A press at p: on a shape, select it and start moving or reshaping it;
   * elsewhere, start drawing a new one with `tool`. `screenScale` = screen
   * pixels per picture pixel (the zoom), for the tolerances.
   */
  pointerDown(p: Point, tool: AnnotateTool, style: ShapeStyle, screenScale: number) {
    const tolerance = HIT_TOLERANCE_SCREEN / screenScale;
    const minBox = MIN_BOX_SCREEN / screenScale;
    const minArrow = MIN_ARROW_SCREEN / screenScale;
    const hit = this.hitTest(p, tolerance);
    if (hit) {
      this.selected = hit.id;
      const original = this.selectedShape as Shape;
      this.gesture = {
        kind: hit.part === 'body' ? 'move' : 'reshape',
        id: hit.id,
        part: hit.part,
        from: p,
        before: this.shapes,
        original,
        minBox,
        minArrow,
      };
      return;
    }
    const q = this.clampPoint(p);
    const id = this.nextId++;
    let shape: Shape;
    if (tool === 'arrow') {
      shape = { id, kind: 'arrow', x1: q.x, y1: q.y, x2: q.x, y2: q.y, ...style };
    } else if (tool === 'rect') {
      shape = { id, kind: 'rect', x: q.x, y: q.y, w: 0, h: 0, ...style };
    } else {
      shape = { id, kind: 'blur', x: q.x, y: q.y, w: 0, h: 0 };
    }
    this.gesture = {
      kind: 'create',
      id,
      part: tool === 'arrow' ? 'end' : 'se',
      from: q,
      before: this.shapes,
      original: shape,
      minBox,
      minArrow,
    };
    this.selected = id;
    this.shapes = [...this.shapes, shape];
  }

  /**
   * The pointer moved during a gesture: the shape follows.
   */
  pointerMove(p: Point) {
    const g = this.gesture;
    if (!g) return;
    const o = g.original;
    let next: Shape;
    if (g.kind === 'move') {
      next = this.moved(o, p.x - g.from.x, p.y - g.from.y);
    } else if (o.kind === 'arrow') {
      const q = this.clampPoint(p);
      next =
        g.part === 'start'
          ? { ...o, x1: round(q.x), y1: round(q.y) }
          : { ...o, x2: round(q.x), y2: round(q.y) };
    } else {
      const q = this.clampPoint(p);
      // The corner opposite the one dragged stays put.
      const fixed = {
        x: g.part === 'nw' || g.part === 'sw' ? o.x + o.w : o.x,
        y: g.part === 'nw' || g.part === 'ne' ? o.y + o.h : o.y,
      };
      const b = boxOf(fixed, q);
      next = { ...o, x: round(b.x), y: round(b.y), w: round(b.w), h: round(b.h) };
    }
    this.shapes = this.shapes.map((s) => (s.id === g.id ? next : s));
  }

  /**
   * The gesture ends: a new shape too small to be one is dropped (it was a
   * click: nothing is selected then); anything else is a step of the history.
   */
  pointerUp() {
    const g = this.gesture;
    if (!g) return;
    this.gesture = null;
    const s = this.shapes.find((x) => x.id === g.id);
    if (g.kind === 'create' && s && this.tooSmall(s, g.minBox, g.minArrow)) {
      this.shapes = g.before;
      this.selected = null;
      return;
    }
    // A reshaped box may have become too small: back to what it was.
    if (g.kind === 'reshape' && s && this.tooSmall(s, g.minBox, g.minArrow)) {
      this.shapes = g.before;
      return;
    }
    if (this.shapes !== g.before && !sameShapes(this.shapes, g.before)) {
      this.commitFrom(g.before);
    } else {
      this.shapes = g.before;
    }
  }

  /**
   * Remove the selected shape.
   */
  deleteSelected() {
    if (this.selected === null || this.gesture) return;
    const before = this.shapes;
    this.shapes = this.shapes.filter((s) => s.id !== this.selected);
    this.selected = null;
    if (this.shapes.length !== before.length) this.commitFrom(before);
  }

  /**
   * Give the selected shape this color and / or thickness (a blur has none).
   */
  styleSelected(style: Partial<ShapeStyle>) {
    const sel = this.selectedShape;
    if (!sel || sel.kind === 'blur' || this.gesture) return;
    const next = { ...sel, ...style };
    if (next.color === sel.color && next.thickness === sel.thickness) return;
    const before = this.shapes;
    this.shapes = this.shapes.map((s) => (s.id === sel.id ? next : s));
    this.commitFrom(before);
  }

  /**
   * Move the selected shape by (dx, dy) pixels (the arrow keys), one step of
   * the history.
   */
  nudgeSelected(dx: number, dy: number) {
    const sel = this.selectedShape;
    if (!sel || this.gesture) return;
    const next = this.moved(sel, dx, dy);
    if (sameShapes([next], [sel])) return;
    const before = this.shapes;
    this.shapes = this.shapes.map((s) => (s.id === sel.id ? next : s));
    this.commitFrom(before);
  }

  undo() {
    if (this.gesture || !this.past.length) return;
    this.future.push(this.shapes);
    this.shapes = this.past.pop() as readonly Shape[];
    this.keepSelection();
  }

  redo() {
    if (this.gesture || !this.future.length) return;
    this.past.push(this.shapes);
    this.shapes = this.future.pop() as readonly Shape[];
    this.keepSelection();
  }

  private commitFrom(before: readonly Shape[]) {
    this.past.push(before);
    this.future = [];
  }

  /**
   * A shape that is gone (undo, redo) is no longer selected.
   */
  private keepSelection() {
    if (!this.shapes.some((s) => s.id === this.selected)) this.selected = null;
  }

  private tooSmall(s: Shape, minBox: number, minArrow: number) {
    if (s.kind === 'arrow') return Math.hypot(s.x2 - s.x1, s.y2 - s.y1) < minArrow;
    return s.w < minBox || s.h < minBox;
  }

  private clampPoint(p: Point): Point {
    return { x: clamp(round(p.x), 0, this.width), y: clamp(round(p.y), 0, this.height) };
  }

  /**
   * The shape moved by (dx, dy), kept on the picture.
   */
  private moved(s: Shape, dx: number, dy: number): Shape {
    if (s.kind === 'arrow') {
      const minX = Math.min(s.x1, s.x2);
      const maxX = Math.max(s.x1, s.x2);
      const minY = Math.min(s.y1, s.y2);
      const maxY = Math.max(s.y1, s.y2);
      const mx = round(clamp(dx, -minX, this.width - maxX));
      const my = round(clamp(dy, -minY, this.height - maxY));
      return { ...s, x1: s.x1 + mx, y1: s.y1 + my, x2: s.x2 + mx, y2: s.y2 + my };
    }
    return {
      ...s,
      x: round(clamp(s.x + dx, 0, this.width - s.w)),
      y: round(clamp(s.y + dy, 0, this.height - s.h)),
    };
  }
}

/**
 * The name an annotated picture is offered under by Save as...: its name with
 * `word` ("annotated", in the user's language) and the saved format's
 * extension (photo.jpg -> "photo (annotated).jpg").
 */
export function annotatedFileName(filePath: string, word: string, extension: string): string {
  return `${splitName(filePath).base} (${word}).${extension}`;
}

/**
 * The same shapes (by value)?
 */
function sameShapes(a: readonly Shape[], b: readonly Shape[]) {
  return a.length === b.length && a.every((s, i) => JSON.stringify(s) === JSON.stringify(b[i]));
}
