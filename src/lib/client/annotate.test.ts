// SPDX-License-Identifier: LicenseRef-Tweakable
// Copyright (c) Tweakable - https://tweakable.app/license
//==============================================================================
// Unit test for Annotate's rules (annotate.ts): drawing, selecting, moving and
// reshaping shapes, the history, the arrow's geometry and the blur's cells.
//==============================================================================

import { describe, expect, it } from 'vitest';

import {
  Annotations,
  BLUR_CELLS,
  BLUR_MIN_CELL,
  BLUR_NOISE,
  type Shape,
  annotatedFileName,
  arrowGeometry,
  blurCells,
  drawOrder,
  thicknessPixels,
} from './annotate';

const style = { color: '#e5383b', thickness: 4 };

/**
 * A press, moves and a release (screen scale 1: 1 screen pixel = 1 picture
 * pixel).
 */
function drag(
  a: Annotations,
  from: [number, number],
  to: [number, number],
  tool: 'rect' | 'blur' | 'arrow' = 'rect',
) {
  a.pointerDown({ x: from[0], y: from[1] }, tool, style, 1);
  a.pointerMove({ x: (from[0] + to[0]) / 2, y: (from[1] + to[1]) / 2 });
  a.pointerMove({ x: to[0], y: to[1] });
  a.pointerUp();
}

/**
 * The shapes without their ids (to compare).
 */
function plain(shapes: readonly Shape[]) {
  return shapes.map(({ id: _, ...rest }) => rest);
}

describe('thicknessPixels', () => {
  it('follows the picture size, at least 1 pixel', () => {
    expect(thicknessPixels(1, 4000, 3000)).toBe(24);
    expect(thicknessPixels(1, 3000, 4000)).toBe(24);
    expect(thicknessPixels(0, 100, 50)).toBe(1);
    expect(thicknessPixels(9, 1000, 1000)).toBe(20);
  });
});

describe('Annotations: drawing', () => {
  it('draws a rectangle from any corner, selected, as one step of the history', () => {
    const a = new Annotations(400, 300);
    expect(a.dirty).toBe(false);
    drag(a, [200, 150], [50, 40]);
    expect(plain(a.shapes)).toEqual([{ kind: 'rect', x: 50, y: 40, w: 150, h: 110, ...style }]);
    expect(a.selected).toBe(a.shapes[0].id);
    expect(a.canUndo).toBe(true);
    expect(a.dirty).toBe(true);
  });

  it('keeps a shape on the picture', () => {
    const a = new Annotations(400, 300);
    drag(a, [350, 250], [900, 900], 'blur');
    expect(plain(a.shapes)).toEqual([{ kind: 'blur', x: 350, y: 250, w: 50, h: 50 }]);
  });

  it('takes a click for a click: no shape, nothing selected', () => {
    const a = new Annotations(400, 300);
    drag(a, [10, 10], [12, 11]);
    expect(a.shapes).toEqual([]);
    expect(a.selected).toBeNull();
    expect(a.canUndo).toBe(false);
    // At a zoom of 4, 4 screen pixels are 1 picture pixel: a small shape is
    // fine.
    a.pointerDown({ x: 10, y: 10 }, 'rect', style, 4);
    a.pointerMove({ x: 13, y: 13 });
    a.pointerUp();
    expect(a.shapes).toHaveLength(1);
  });

  it('draws an arrow, its head at the end', () => {
    const a = new Annotations(400, 300);
    drag(a, [20, 30], [220, 130], 'arrow');
    expect(plain(a.shapes)).toEqual([
      { kind: 'arrow', x1: 20, y1: 30, x2: 220, y2: 130, ...style },
    ]);
  });
});

describe('Annotations: editing', () => {
  it('selects a rectangle on its outline and moves it, not from its inside', () => {
    const a = new Annotations(400, 300);
    drag(a, [100, 100], [200, 200]);
    a.selected = null;
    // Inside: a new shape starts there.
    drag(a, [150, 150], [170, 170]);
    expect(a.shapes).toHaveLength(2);
    // On the first one's outline: it moves.
    const first = a.shapes[0].id;
    drag(a, [100, 150], [130, 160]);
    expect(a.selected).toBe(first);
    expect(a.shapes[0]).toMatchObject({ x: 130, y: 110, w: 100, h: 100 });
  });

  it('moves a blur from anywhere inside it, kept on the picture', () => {
    const a = new Annotations(400, 300);
    drag(a, [10, 10], [110, 60], 'blur');
    drag(a, [50, 30], [500, 500]);
    expect(a.shapes[0]).toMatchObject({ x: 300, y: 250, w: 100, h: 50 });
  });

  it('reshapes a box by a corner, the opposite one staying', () => {
    const a = new Annotations(400, 300);
    drag(a, [100, 100], [200, 200]);
    // The selected shape's south-east handle.
    drag(a, [200, 200], [260, 150]);
    expect(a.shapes[0]).toMatchObject({ x: 100, y: 100, w: 160, h: 50 });
    // Past the opposite corner: the box turns over, still a box.
    drag(a, [100, 100], [300, 280]);
    expect(a.shapes[0]).toMatchObject({ x: 260, y: 150, w: 40, h: 130 });
  });

  it("moves an arrow's ends and the whole arrow", () => {
    const a = new Annotations(400, 300);
    drag(a, [20, 30], [220, 130], 'arrow');
    drag(a, [220, 130], [300, 200]);
    expect(a.shapes[0]).toMatchObject({ x1: 20, y1: 30, x2: 300, y2: 200 });
    drag(a, [20, 30], [60, 50]);
    expect(a.shapes[0]).toMatchObject({ x1: 60, y1: 50, x2: 300, y2: 200 });
    // Its middle: the whole arrow, kept on the picture.
    drag(a, [180, 125], [400, 125]);
    expect(a.shapes[0]).toMatchObject({ x1: 160, y1: 50, x2: 400, y2: 200 });
  });

  it('gives the selected shape a color or thickness, not a blur', () => {
    const a = new Annotations(400, 300);
    drag(a, [100, 100], [200, 200]);
    a.styleSelected({ color: '#1d70e0' });
    a.styleSelected({ thickness: 9 });
    expect(a.shapes[0]).toMatchObject({ color: '#1d70e0', thickness: 9 });
    drag(a, [300, 10], [350, 60], 'blur');
    const before = a.shapes;
    a.styleSelected({ color: '#000000' });
    expect(a.shapes).toBe(before);
  });

  it('deletes and nudges the selected shape', () => {
    const a = new Annotations(400, 300);
    drag(a, [100, 100], [200, 200]);
    a.nudgeSelected(-10, 5);
    expect(a.shapes[0]).toMatchObject({ x: 90, y: 105 });
    a.deleteSelected();
    expect(a.shapes).toEqual([]);
    expect(a.selected).toBeNull();
  });

  it('draws the blurs under the other shapes', () => {
    const a = new Annotations(400, 300);
    drag(a, [10, 10], [100, 100], 'arrow');
    drag(a, [150, 150], [250, 250], 'blur');
    expect(drawOrder(a.shapes).map((s) => s.kind)).toEqual(['blur', 'arrow']);
  });
});

describe('Annotations: history', () => {
  it('undoes and redoes each step; a new step drops what was undone', () => {
    const a = new Annotations(400, 300);
    drag(a, [10, 10], [100, 100]);
    drag(a, [100, 100], [150, 150]);
    a.styleSelected({ color: '#111111' });
    const done = a.shapes;
    a.undo();
    expect(a.shapes[0]).toMatchObject({ w: 140, color: style.color });
    a.undo();
    expect(a.shapes[0]).toMatchObject({ w: 90 });
    a.undo();
    expect(a.shapes).toEqual([]);
    expect(a.selected).toBeNull();
    expect(a.canUndo).toBe(false);
    a.redo();
    a.redo();
    a.redo();
    expect(a.shapes).toEqual(done);
    a.undo();
    drag(a, [300, 200], [350, 250], 'blur');
    expect(a.canRedo).toBe(false);
  });

  it('a move that ends where it started is no step', () => {
    const a = new Annotations(400, 300);
    drag(a, [10, 10], [100, 100]);
    drag(a, [10, 50], [10, 50]);
    a.undo();
    expect(a.shapes).toEqual([]);
  });

  it('is dirty after a change, and not once undone back to the start', () => {
    const a = new Annotations(400, 300);
    expect(a.dirty).toBe(false);
    drag(a, [10, 10], [100, 100]);
    expect(a.dirty).toBe(true);
    a.undo();
    expect(a.dirty).toBe(false);
  });
});

describe('arrowGeometry', () => {
  it('ends the head on the arrow end, the shaft inside the head', () => {
    const g = arrowGeometry(
      { id: 1, kind: 'arrow', x1: 0, y1: 0, x2: 200, y2: 0, color: '#000', thickness: 4 },
      1000,
      500,
    );
    expect(g.head[0]).toEqual({ x: 200, y: 0 });
    // A head of 15 (1.5% of 1000), half as wide either side.
    expect(g.head[1].x).toBeCloseTo(185);
    expect(Math.abs(g.head[1].y)).toBeCloseTo(8.25);
    expect(g.shaft.x2).toBeGreaterThan(185);
    expect(g.shaft.x2).toBeLessThan(200);
  });

  it('shrinks the head of a short arrow', () => {
    const g = arrowGeometry(
      { id: 1, kind: 'arrow', x1: 0, y1: 0, x2: 10, y2: 0, color: '#000', thickness: 20 },
      1000,
      500,
    );
    expect(g.head[1].x).toBeCloseTo(4);
  });
});

describe('blurCells', () => {
  /**
   * A picture of these pixels ([r, g, b, a] at x, y).
   */
  function picture(width: number, height: number, color: (x: number, y: number) => number[]) {
    const rgba = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) rgba.set(color(x, y), (y * width + x) * 4);
    }
    return rgba;
  }

  const noNoise = () => 0.5;

  it('keeps at most a few big cells, whatever the area', () => {
    const rgba = picture(1200, 400, () => [10, 20, 30, 255]);
    const big = blurCells(rgba, 1200, 400, { x: 0, y: 0, w: 1200, h: 400 }, noNoise);
    expect(big.cols).toBeLessThanOrEqual(BLUR_CELLS);
    expect(1200 / big.cols).toBeGreaterThanOrEqual(BLUR_MIN_CELL);
    // A line of small text: one row of cells at least BLUR_MIN_CELL wide.
    const line = blurCells(rgba, 1200, 400, { x: 100, y: 100, w: 120, h: 14 }, noNoise);
    expect(line.rows).toBe(1);
    expect(120 / line.cols).toBeGreaterThanOrEqual(BLUR_MIN_CELL);
    expect([...line.rgba.subarray(0, 4)]).toEqual([10, 20, 30, 255]);
  });

  it('keeps nothing of fine detail: black text on white is a flat gray', () => {
    // Stripes 2 pixels wide (as letters' strokes) and their opposite: once
    // blurred, the same cells.
    const a = picture(96, 24, (x) =>
      Math.floor(x / 2) % 2 ? [0, 0, 0, 255] : [255, 255, 255, 255],
    );
    const b = picture(96, 24, (x) =>
      Math.floor(x / 2) % 2 ? [255, 255, 255, 255] : [0, 0, 0, 255],
    );
    const box = { x: 0, y: 0, w: 96, h: 24 };
    const ca = blurCells(a, 96, 24, box, noNoise);
    const cb = blurCells(b, 96, 24, box, noNoise);
    expect([...ca.rgba]).toEqual([...cb.rgba]);
  });

  it('adds noise of at most BLUR_NOISE to each cell, lighter or darker (no tint)', () => {
    const rgba = picture(64, 64, () => [128, 128, 128, 255]);
    let seed = 3;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const c = blurCells(rgba, 64, 64, { x: 0, y: 0, w: 64, h: 64 }, random);
    let moved = 0;
    for (let i = 0; i < c.rgba.length; i += 4) {
      for (let ch = 0; ch < 3; ch++) {
        expect(Math.abs(c.rgba[i + ch] - 128)).toBeLessThanOrEqual(BLUR_NOISE);
        if (c.rgba[i + ch] !== 128) moved++;
      }
      expect(c.rgba[i + 1]).toBe(c.rgba[i]);
      expect(c.rgba[i + 2]).toBe(c.rgba[i]);
    }
    expect(moved).toBeGreaterThan(0);
  });

  it('weighs colors by their alpha', () => {
    // Half transparent black (alpha 0), half opaque red: the cell is red, half
    // opaque.
    const rgba = picture(16, 16, (x) => (x < 8 ? [0, 0, 0, 0] : [255, 0, 0, 255]));
    const c = blurCells(rgba, 16, 16, { x: 0, y: 0, w: 16, h: 16 }, noNoise);
    expect([...c.rgba]).toEqual([255, 0, 0, 128]);
  });
});

describe('annotatedFileName', () => {
  it('is the name with the word and the saved extension', () => {
    expect(annotatedFileName('/p/photo.jpg', 'annotated', 'jpg')).toBe('photo (annotated).jpg');
    expect(annotatedFileName('C:\\p\\logo.svg', 'annotée', 'png')).toBe('logo (annotée).png');
  });
});
