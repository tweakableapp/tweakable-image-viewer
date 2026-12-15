// SPDX-License-Identifier: LicenseRef-Tweakable
// Copyright (c) Tweakable - https://tweakable.app/license
//==============================================================================
// Unit tests: the words of "Start at login, in the background"
// (startAtLogin.ts).
//==============================================================================

import { describe, expect, it } from 'vitest';

import { startAtLoginHelp, startAtLoginSteps } from './startAtLogin';

describe('startAtLoginHelp', () => {
  it('says what it does when the core can switch it', () => {
    expect(startAtLoginHelp({ state: 'on' }).en).toMatch(/starts hidden when you log in/);
    expect(startAtLoginHelp({ state: 'off' }).en).toMatch(/starts hidden when you log in/);
  });

  it('says why not, when unavailable', () => {
    expect(startAtLoginHelp({ state: 'unavailable', reason: 'not-installed' }).en).toMatch(
      /test copy/,
    );
    expect(startAtLoginHelp({ state: 'unavailable', reason: 'unsupported' }).en).toBe(
      'Not available here.',
    );
  });
});

describe('startAtLoginSteps', () => {
  it('points to Task Manager when Windows switched it off', () => {
    const steps = startAtLoginSteps({ state: 'on', blocked: true }, 'win32');
    expect(steps).toHaveLength(1);
    expect(steps[0].en).toMatch(/Task Manager/);
    expect(startAtLoginSteps({ state: 'on' }, 'win32')).toEqual([]);
  });

  it("names macOS's Login Items while on", () => {
    expect(startAtLoginSteps({ state: 'on' }, 'darwin')[0].en).toMatch(/Login Items/);
  });

  it('asks nothing when off, unavailable, or on Linux', () => {
    expect(startAtLoginSteps({ state: 'off' }, 'darwin')).toEqual([]);
    expect(startAtLoginSteps({ state: 'unavailable' }, 'win32')).toEqual([]);
    expect(startAtLoginSteps({ state: 'on' }, 'linux')).toEqual([]);
  });
});
