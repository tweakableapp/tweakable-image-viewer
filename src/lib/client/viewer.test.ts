// SPDX-License-Identifier: LicenseRef-Tweakable
// Copyright (c) Tweakable - https://tweakable.app/license
//==============================================================================
// Unit test for the viewer's pure helpers (viewer.ts): the fit rule, zooming
// around the pointer, keeping the image in the box, and the file name.
//==============================================================================

import { describe, expect, it } from 'vitest';

import {
  DEFAULT_ESCAPE_MODE,
  DEFAULT_VIEWER_BACKGROUND,
  VIEWER_BACKGROUND_PRESETS,
  clampPan,
  clampScale,
  endsPress,
  escapeAction,
  fileName,
  fitScale,
  formatFileSize,
  minScale,
  movesPress,
  normalizeEscapeMode,
  normalizeViewerBackground,
  panForZoom,
  pressOf,
  printLandscape,
  SWIPE_MIN_PX,
  swipeStep,
  viewerInk,
  wheelZoomFactor,
  ZOOM_MAX,
  zoomStep,
} from './viewer';

describe('fitScale', () => {
  it('shows an image that fits at its real size, never bigger', () => {
    expect(fitScale(800, 600, 1920, 1080)).toBe(1);
    expect(fitScale(1920, 1080, 1920, 1080)).toBe(1);
  });

  it('scales a bigger image down so all of it is visible', () => {
    // Too wide: the width decides.
    expect(fitScale(3840, 1080, 1920, 1080)).toBe(0.5);
    // Too tall: the height decides.
    expect(fitScale(1000, 2160, 1920, 1080)).toBe(0.5);
    // Both: the tighter side decides.
    expect(fitScale(4000, 3000, 1920, 1080)).toBe(0.36);
  });

  it('falls back to 1 when a size is unknown', () => {
    expect(fitScale(0, 0, 1920, 1080)).toBe(1);
    expect(fitScale(800, 600, 0, 0)).toBe(1);
  });
});

describe('printLandscape', () => {
  it('starts the paper in landscape for a wide image only', () => {
    expect(printLandscape(4000, 3000)).toBe(true);
    expect(printLandscape(3000, 4000)).toBe(false);
    expect(printLandscape(1000, 1000)).toBe(false);
  });

  it('starts in portrait for an image with no size of its own', () => {
    expect(printLandscape(0, 0)).toBe(false);
  });
});

describe('fileName', () => {
  it('takes the last part of a POSIX or a Windows path', () => {
    expect(fileName('/home/user/Pictures/cat.jpg')).toBe('cat.jpg');
    expect(fileName('C:\\Users\\user\\Pictures\\dog.png')).toBe('dog.png');
    expect(fileName('plain.gif')).toBe('plain.gif');
  });
});

describe('wheelZoomFactor', () => {
  it('zooms one step per notch of a mouse wheel, whatever the notch size', () => {
    expect(wheelZoomFactor(-100)).toBeCloseTo(1.1);
    expect(wheelZoomFactor(-120)).toBeCloseTo(1.1);
    expect(wheelZoomFactor(53)).toBeCloseTo(1 / 1.1);
    // In then out comes back to where it started.
    expect(wheelZoomFactor(-100) * wheelZoomFactor(100)).toBeCloseTo(1);
  });

  it('follows a touchpad pinch in proportion', () => {
    expect(wheelZoomFactor(-1)).toBeCloseTo(1.01, 2);
    expect(wheelZoomFactor(10)).toBeCloseTo(0.905, 3);
    expect(wheelZoomFactor(0)).toBe(1);
  });
});

describe('clampScale', () => {
  it('stops at 32x in, and at a tenth of the fit scale out', () => {
    expect(clampScale(100, 1)).toBe(ZOOM_MAX);
    expect(clampScale(0.001, 0.5)).toBe(0.05);
    expect(minScale(0.5)).toBe(0.05);
    expect(clampScale(2, 0.5)).toBe(2);
  });
});

describe('zoomStep', () => {
  it('stops on 100% when a step would pass it, in and out', () => {
    // 0.37 * 1.1^2 = 0.448, ... 0.98 * 1.1 = 1.078 passes 1.
    expect(zoomStep(0.98, 1.1, 0.37)).toBe(1);
    expect(zoomStep(1.05, 1 / 1.1, 0.37)).toBe(1);
    // The next step goes on from 100%.
    expect(zoomStep(1, 1.1, 0.37)).toBeCloseTo(1.1);
    expect(zoomStep(1, 1 / 1.1, 0.37)).toBeCloseTo(1 / 1.1);
  });

  it('zooms as usual when 100% is not passed, within the limits', () => {
    expect(zoomStep(0.5, 1.1, 0.5)).toBeCloseTo(0.55);
    expect(zoomStep(2, 1.1, 1)).toBeCloseTo(2.2);
    expect(zoomStep(30, 1.1, 1)).toBe(ZOOM_MAX);
    expect(zoomStep(0.06, 0.5, 0.5)).toBe(0.05);
    // A pinch's small step that lands exactly on 100% stays there.
    expect(zoomStep(0.5, 2, 0.5)).toBe(1);
  });
});

describe('panForZoom', () => {
  it('keeps the point under the pointer where it is', () => {
    // The pointer 100 px right of the box's center, the image centered: the
    // image point there is 100 px right of the image's center. At twice the
    // scale that point is 200 px from the image's center, so the center moves
    // 100 px left.
    expect(panForZoom({ x: 0, y: 0 }, 1, 2, { x: 100, y: 0 })).toEqual({ x: -100, y: 0 });
    // The image point under the pointer, before and after, for any start.
    const pan = { x: 30, y: -12 };
    const pointer = { x: -250, y: 140 };
    const next = panForZoom(pan, 0.8, 1.7, pointer);
    expect((pointer.x - next.x) / 1.7).toBeCloseTo((pointer.x - pan.x) / 0.8);
    expect((pointer.y - next.y) / 1.7).toBeCloseTo((pointer.y - pan.y) / 0.8);
  });

  it('zooming at the center of a centered image keeps it centered', () => {
    expect(panForZoom({ x: 0, y: 0 }, 1, 3, { x: 0, y: 0 })).toEqual({ x: 0, y: 0 });
  });
});

describe('clampPan', () => {
  it('keeps an image that fits centered', () => {
    expect(clampPan({ x: 80, y: -40 }, 800, 600, 1920, 1080)).toEqual({ x: 0, y: 0 });
  });

  it('lets a bigger image move until its edge meets the box edge', () => {
    // 2920 wide in a 1920 box: 500 px to spare on each side.
    expect(clampPan({ x: 900, y: 0 }, 2920, 600, 1920, 1080)).toEqual({ x: 500, y: 0 });
    expect(clampPan({ x: -900, y: 30 }, 2920, 600, 1920, 1080)).toEqual({ x: -500, y: 0 });
    expect(clampPan({ x: 120, y: -70 }, 2920, 1280, 1920, 1080)).toEqual({ x: 120, y: -70 });
    expect(clampPan({ x: 0, y: -700 }, 2920, 1280, 1920, 1080)).toEqual({ x: 0, y: -100 });
  });
});

describe('normalizeViewerBackground', () => {
  it('keeps a #rrggbb color, lowercased', () => {
    expect(normalizeViewerBackground('#FFFFFF')).toBe('#ffffff');
    expect(normalizeViewerBackground('#2e2e2e')).toBe('#2e2e2e');
  });

  it('falls back to the default for anything else', () => {
    for (const v of ['#fff', 'red', '', '#12345g', '#1234567', null, 42, undefined]) {
      expect(normalizeViewerBackground(v)).toBe(DEFAULT_VIEWER_BACKGROUND);
    }
  });

  it('offers the default among its presets, each a valid color', () => {
    expect(VIEWER_BACKGROUND_PRESETS.map((p) => p.color)).toContain(DEFAULT_VIEWER_BACKGROUND);
    for (const p of VIEWER_BACKGROUND_PRESETS)
      expect(normalizeViewerBackground(p.color)).toBe(p.color);
  });
});

describe('viewerInk', () => {
  it('is light on a dark background and dark on a light one', () => {
    expect(viewerInk('#000000')).toBe('#e8e8ea');
    expect(viewerInk(DEFAULT_VIEWER_BACKGROUND)).toBe('#e8e8ea');
    expect(viewerInk('#2e2e2e')).toBe('#e8e8ea');
    expect(viewerInk('#d6d6d6')).toBe('#1a1a1a');
    expect(viewerInk('#ffffff')).toBe('#1a1a1a');
  });
});

describe('escapeAction', () => {
  it('closes the window by default, even in full screen', () => {
    expect(DEFAULT_ESCAPE_MODE).toBe('close');
    expect(escapeAction('close', true)).toBe('close');
    expect(escapeAction('close', false)).toBe('close');
  });

  it('only leaves full screen, or does nothing in a window', () => {
    expect(escapeAction('leave-full-screen', true)).toBe('leave-full-screen');
    expect(escapeAction('leave-full-screen', false)).toBe('none');
  });

  it('leaves full screen, then closes the window', () => {
    expect(escapeAction('leave-then-close', true)).toBe('leave-full-screen');
    expect(escapeAction('leave-then-close', false)).toBe('close');
  });

  it('keeps only a known mode', () => {
    expect(normalizeEscapeMode('leave-then-close')).toBe('leave-then-close');
    expect(normalizeEscapeMode('quit')).toBe('close');
    expect(normalizeEscapeMode(undefined)).toBe('close');
  });
});

describe('formatFileSize', () => {
  it('says a size in B, KB, MB or GB (1024 each), in every language', () => {
    expect(formatFileSize(512)).toEqual({
      en: '512 B',
      fr: '512 o',
      de: '512 B',
      es: '512 B',
      ja: '512 B',
    });
    expect(formatFileSize(86_016)).toEqual({
      en: '84 KB',
      fr: '84 Ko',
      de: '84 KB',
      es: '84 KB',
      ja: '84 KB',
    });
    expect(formatFileSize(2_516_582)).toEqual({
      en: '2.4 MB',
      fr: '2,4 Mo',
      de: '2,4 MB',
      es: '2,4 MB',
      ja: '2.4 MB',
    });
    expect(formatFileSize(157_286_400)).toEqual({
      en: '150 MB',
      fr: '150 Mo',
      de: '150 MB',
      es: '150 MB',
      ja: '150 MB',
    });
    expect(formatFileSize(3 * 1024 ** 3)).toEqual({
      en: '3.0 GB',
      fr: '3,0 Go',
      de: '3,0 GB',
      es: '3,0 GB',
      ja: '3.0 GB',
    });
  });

  it('says nothing for an unknown size', () => {
    expect(formatFileSize(-1)).toEqual({ en: '', fr: '', de: '', es: '', ja: '' });
  });
});

describe('a press followed across pointers', () => {
  // A left press as pointer 1, its moves as pointer 2 (a VirtualBox guest's
  // pointer under XWayland: "mouse", then "pen").
  const left = pressOf({ pointerId: 1, button: 0 });

  it('takes the moves of the pointer that pressed', () => {
    expect(movesPress(left, { pointerId: 1, buttons: 1 })).toBe(true);
  });

  it("takes another pointer's moves while the button is held, not after", () => {
    expect(movesPress(left, { pointerId: 2, buttons: 1 })).toBe(true);
    expect(movesPress(left, { pointerId: 2, buttons: 0 })).toBe(false);
    // Another button held is not this press.
    expect(movesPress(left, { pointerId: 2, buttons: 4 })).toBe(false);
  });

  it('ends on a release of the pointer that pressed, or once the button is up', () => {
    expect(endsPress(left, { pointerId: 1, buttons: 0 })).toBe(true);
    expect(endsPress(left, { pointerId: 2, buttons: 0 })).toBe(true);
    // Another pointer let go while the button is still held: not the end.
    expect(endsPress(left, { pointerId: 2, buttons: 1 })).toBe(false);
  });

  it('follows the middle button by its own bit', () => {
    const middle = pressOf({ pointerId: 1, button: 1 });
    expect(movesPress(middle, { pointerId: 2, buttons: 4 })).toBe(true);
    expect(movesPress(middle, { pointerId: 2, buttons: 1 })).toBe(false);
    expect(endsPress(middle, { pointerId: 2, buttons: 1 })).toBe(true);
  });
});

describe('a swipe', () => {
  it('dragged to the left = next, to the right = previous', () => {
    expect(swipeStep(-SWIPE_MIN_PX, 0)).toBe(1);
    expect(swipeStep(SWIPE_MIN_PX + 40, 10)).toBe(-1);
  });

  it('too short: nothing', () => {
    expect(swipeStep(SWIPE_MIN_PX - 1, 0)).toBe(0);
    expect(swipeStep(-(SWIPE_MIN_PX - 1), 0)).toBe(0);
    expect(swipeStep(0, 0)).toBe(0);
  });

  it('not mostly horizontal: nothing', () => {
    expect(swipeStep(-200, 101)).toBe(0);
    expect(swipeStep(-200, 100)).toBe(1);
    expect(swipeStep(200, -150)).toBe(0);
  });
});
