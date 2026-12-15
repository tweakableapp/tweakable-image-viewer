// SPDX-License-Identifier: LicenseRef-Tweakable
// Copyright (c) Tweakable - https://tweakable.app/license
//==============================================================================
// Unit tests: KWin's outputs and the Electron display that is its active one
// (electron/activeDisplay.cjs: where a picture opened on KDE goes full
// screen).
//==============================================================================

import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

const { parseKwinScreens, matchDisplay } = require('../../../electron/activeDisplay.cjs') as {
  parseKwinScreens: (text: string) => ({ name: string } & Box)[];
  matchDisplay: (
    outputs: ({ name: string } & Box)[],
    activeName: string,
    displays: { id: number; bounds: Box }[],
  ) => { id: number; bounds: Box } | null;
};

/**
 * KWin's support information, its screens part as KWin 6 writes it (the
 * names, places and scales of a real two-monitor desktop).
 */
const SUPPORT_INFORMATION = `KWin Support Information:
Platform
==========
Name: DRM

Screens
=======
Active screen follows mouse:  yes
Number of Screens: 2

Screen 0:
---------
Name: HDMI-A-1
Enabled: 1
Geometry: 1423,0,1707x960
Scale: 1.5
Refresh Rate: 60000
Adaptive Sync: incapable

Screen 1:
---------
Name: HDMI-A-2
Enabled: 1
Geometry: 0,160,1422x800
Scale: 1.35
Refresh Rate: 60000
Adaptive Sync: incapable

Compositing
===========
Name: should not be read
`;

describe('parseKwinScreens', () => {
  it('reads each output: its name and geometry', () => {
    expect(parseKwinScreens(SUPPORT_INFORMATION)).toEqual([
      { name: 'HDMI-A-1', x: 1423, y: 0, width: 1707, height: 960 },
      { name: 'HDMI-A-2', x: 0, y: 160, width: 1422, height: 800 },
    ]);
  });

  it('leaves a disabled output out, and reads nothing from nothing', () => {
    const text = SUPPORT_INFORMATION.replace(
      'Name: HDMI-A-2\nEnabled: 1',
      'Name: HDMI-A-2\nEnabled: 0',
    );
    expect(parseKwinScreens(text).map((o) => o.name)).toEqual(['HDMI-A-1']);
    expect(parseKwinScreens('')).toEqual([]);
  });
});

describe('matchDisplay', () => {
  const outputs = parseKwinScreens(SUPPORT_INFORMATION);

  it("finds KWin's active output among Electron's displays by its place", () => {
    // As this app sees them under XWayland: the same layout, scaled.
    const displays = [
      { id: 7, bounds: { x: 0, y: 240, width: 2133, height: 1200 } },
      { id: 9, bounds: { x: 2134, y: 0, width: 2560, height: 1440 } },
    ];
    expect(matchDisplay(outputs, 'HDMI-A-1', displays)?.id).toBe(9);
    expect(matchDisplay(outputs, 'HDMI-A-2', displays)?.id).toBe(7);
  });

  it('matches the same layout unscaled too', () => {
    const displays = [
      { id: 1, bounds: { x: 1423, y: 0, width: 1707, height: 960 } },
      { id: 2, bounds: { x: 0, y: 160, width: 1422, height: 800 } },
    ];
    expect(matchDisplay(outputs, 'HDMI-A-1', displays)?.id).toBe(1);
  });

  it('gives null when it cannot tell (another count, an unknown name)', () => {
    const one = [{ id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 } }];
    expect(matchDisplay(outputs, 'HDMI-A-1', one)).toBeNull();
    expect(matchDisplay(outputs, 'DP-3', one)).toBeNull();
    expect(matchDisplay(outputs, 'HDMI-A-1', [])).toBeNull();
  });

  it('with a single display, gives it', () => {
    const single = [{ name: 'eDP-1', x: 0, y: 0, width: 1280, height: 800 }];
    const display = { id: 4, bounds: { x: 0, y: 0, width: 2560, height: 1600 } };
    expect(matchDisplay(single, 'eDP-1', [display])).toBe(display);
  });
});
