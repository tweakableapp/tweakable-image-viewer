// SPDX-License-Identifier: LicenseRef-Tweakable
// Copyright (c) Tweakable - https://tweakable.app/license
//==============================================================================
// Unit tests: the fade of a window before it is hidden
// (electron/windowFade.cjs: Linux on X11, the window's opacity property),
// against a stand-in X server.
//==============================================================================

import { createRequire } from 'node:module';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestX11, TEST_WINDOW, type TestX11 } from './testX11';

const require = createRequire(import.meta.url);
const x11 = require('../../../electron/x11.cjs');
const {
  OPACITY_PROPERTY,
  runsOnX11,
  opacityValue,
  windowIdOf,
  createWindowFade,
} = require('../../../electron/windowFade.cjs');

describe('runsOnX11', () => {
  const x = { DISPLAY: ':0' };
  it('is for Linux with a display only', () => {
    expect(runsOnX11({ platform: 'linux', ozone: 'x11', env: x })).toBe(true);
    expect(runsOnX11({ platform: 'linux', ozone: 'x11', env: {} })).toBe(false);
    expect(runsOnX11({ platform: 'win32', ozone: 'x11', env: x })).toBe(false);
    expect(runsOnX11({ platform: 'darwin', ozone: '', env: x })).toBe(false);
  });
  it('follows the --ozone-platform switch', () => {
    const wayland = { ...x, WAYLAND_DISPLAY: 'wayland-0', XDG_SESSION_TYPE: 'wayland' };
    expect(runsOnX11({ platform: 'linux', ozone: 'x11', env: wayland })).toBe(true);
    expect(runsOnX11({ platform: 'linux', ozone: 'wayland', env: x })).toBe(false);
    expect(runsOnX11({ platform: 'linux', ozone: 'headless', env: x })).toBe(false);
  });
  it('without the switch, is X11 unless the session is a Wayland one', () => {
    expect(runsOnX11({ platform: 'linux', ozone: '', env: x })).toBe(true);
    expect(runsOnX11({ platform: 'linux', ozone: 'auto', env: x })).toBe(true);
    expect(
      runsOnX11({ platform: 'linux', ozone: '', env: { ...x, WAYLAND_DISPLAY: 'wayland-0' } }),
    ).toBe(false);
    expect(
      runsOnX11({ platform: 'linux', ozone: 'auto', env: { ...x, XDG_SESSION_TYPE: 'wayland' } }),
    ).toBe(false);
  });
});

describe('opacityValue', () => {
  it('goes from 0 to the whole 32 bits', () => {
    expect(opacityValue(0)).toBe(0);
    expect(opacityValue(1)).toBe(0xffffffff);
    expect(opacityValue(0.5)).toBe(0x80000000);
  });
  it('stays within them', () => {
    expect(opacityValue(-1)).toBe(0);
    expect(opacityValue(3)).toBe(0xffffffff);
    expect(opacityValue(NaN)).toBe(0);
  });
});

describe('windowIdOf', () => {
  it("reads the window's id from Electron's handle", () => {
    const handle = Buffer.alloc(8);
    handle.writeUInt32LE(0x4a00007, 0);
    expect(windowIdOf(handle)).toBe(0x4a00007);
  });
  it('gives 0 when there is none', () => {
    expect(windowIdOf(null)).toBe(0);
    expect(windowIdOf(Buffer.alloc(2))).toBe(0);
  });
});

describe('a fade', () => {
  let server: TestX11;
  beforeAll(async () => {
    server = await startTestX11();
  });
  afterAll(() => server.stop());

  const connect = () =>
    x11.connectX11({ display: ':0', xauthority: '/nonexistent', socketPath: server.socketPath });
  const key = () => `${TEST_WINDOW}:${server.atomOf(OPACITY_PROPERTY)}`;
  const opacities = () => (server.history.get(key()) ?? []).map((v) => v[0]);

  it('takes the window down to invisible, step by step, never back up', async () => {
    const fade = createWindowFade({ connect });
    expect(await fade.fadeOut(TEST_WINDOW, 80)).toBe(true);
    const steps = opacities();
    expect(steps.length).toBeGreaterThan(2);
    expect(steps[steps.length - 1]).toBe(0);
    expect([...steps].sort((a, b) => b - a)).toEqual(steps);
    expect(server.properties.get(key())).toEqual([0]);
    fade.close();
  });

  it('restore removes the property: the window is opaque again', async () => {
    const fade = createWindowFade({ connect });
    await fade.fadeOut(TEST_WINDOW, 0);
    expect(server.properties.get(key())).toEqual([0]);
    expect(await fade.restore(TEST_WINDOW)).toBe(true);
    expect(server.properties.has(key())).toBe(false);
    fade.close();
  });

  it('stops when cancelled, and says so', async () => {
    const fade = createWindowFade({ connect });
    const before = opacities().length;
    let asked = 0;
    expect(await fade.fadeOut(TEST_WINDOW, 5000, () => ++asked > 2)).toBe(false);
    expect(opacities().length - before).toBe(2);
    expect(await fade.restore(TEST_WINDOW)).toBe(true);
    expect(server.properties.has(key())).toBe(false);
    fade.close();
  });

  it('restore connects again when the connection was lost', async () => {
    const fade = createWindowFade({ connect });
    await fade.fadeOut(TEST_WINDOW, 0);
    server.dropClients();
    expect(await fade.restore(TEST_WINDOW)).toBe(true);
    expect(server.properties.has(key())).toBe(false);
    fade.close();
  });

  it('a window the server does not know: false, logged, no throw', async () => {
    const logged: string[] = [];
    const fade = createWindowFade({ connect, log: (m: string) => logged.push(m) });
    expect(await fade.fadeOut(0x999, 0)).toBe(false);
    expect(await fade.restore(0x999)).toBe(false);
    expect(logged.length).toBe(3);
    fade.close();
  });

  it('no X server: false, logged, no throw', async () => {
    const logged: string[] = [];
    const fade = createWindowFade({
      connect: () => Promise.reject(new Error('X server not reachable')),
      log: (m: string) => logged.push(m),
    });
    expect(await fade.fadeOut(TEST_WINDOW, 50)).toBe(false);
    expect(await fade.restore(TEST_WINDOW)).toBe(false);
    expect(logged.length).toBe(3);
  });
});
