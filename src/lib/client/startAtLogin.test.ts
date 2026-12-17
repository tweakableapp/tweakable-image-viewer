// SPDX-License-Identifier: LicenseRef-Tweakable
// Copyright (c) Tweakable - https://tweakable.app/license
//==============================================================================
// Unit tests: the words of "Start at login, in the background"
// (startAtLogin.ts).
//==============================================================================

import { describe, expect, it } from 'vitest';

import {
  askStartAtLogin,
  coreTooOldForStartAtLogin,
  startAtLoginHelp,
  startAtLoginSteps,
} from './startAtLogin';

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

describe('an older Tweakable Desktop core', () => {
  it('is too old below 1.5.1 only', () => {
    expect(coreTooOldForStartAtLogin('1.4.22')).toBe(true);
    expect(coreTooOldForStartAtLogin('1.2.30')).toBe(true);
    expect(coreTooOldForStartAtLogin('1.5.0')).toBe(true);
    expect(coreTooOldForStartAtLogin('1.5.1')).toBe(false);
    expect(coreTooOldForStartAtLogin('1.10.0')).toBe(false);
    expect(coreTooOldForStartAtLogin('2.0.0')).toBe(false);
  });

  it('is not too old when unknown (a standalone run)', () => {
    expect(coreTooOldForStartAtLogin('')).toBe(false);
    expect(coreTooOldForStartAtLogin(null)).toBe(false);
    expect(coreTooOldForStartAtLogin(undefined)).toBe(false);
  });

  it('answers at once, and says what to update', async () => {
    expect(await askStartAtLogin('status', '1.4.22')).toEqual({
      state: 'unavailable',
      reason: 'core-too-old',
    });
    const help = startAtLoginHelp({ state: 'unavailable', reason: 'core-too-old' });
    expect(help.en).toMatch(/^Needs Tweakable Desktop 1\.5 or newer/);
    expect(help.fr).toMatch(/^Nécessite Tweakable Desktop 1\.5 ou plus récent/);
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
