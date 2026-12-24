// SPDX-License-Identifier: LicenseRef-Tweakable
// Copyright (c) Tweakable - https://tweakable.app/license
//==============================================================================
// Unit tests: the very small X11 client (electron/x11.cjs: a window's
// properties, set / removed), against a stand-in X server.
//==============================================================================

import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestX11, TEST_WINDOW, type TestX11 } from './testX11';

const require = createRequire(import.meta.url);
const x11 = require('../../../electron/x11.cjs');

/**
 * One Xauthority entry, as the file holds it.
 */
function authEntry(family: number, address: string, number: string, name: string, data: string) {
  const field = (bytes: Buffer) => {
    const length = Buffer.alloc(2);
    length.writeUInt16BE(bytes.length);
    return Buffer.concat([length, bytes]);
  };
  const head = Buffer.alloc(2);
  head.writeUInt16BE(family);
  return Buffer.concat([
    head,
    field(Buffer.from(address, 'latin1')),
    field(Buffer.from(number, 'latin1')),
    field(Buffer.from(name, 'latin1')),
    field(Buffer.from(data, 'hex')),
  ]);
}

describe('parseDisplay', () => {
  it('reads a local display, with or without a screen', () => {
    expect(x11.parseDisplay(':0')).toEqual({ host: '', number: 0 });
    expect(x11.parseDisplay(':12.0')).toEqual({ host: '', number: 12 });
    expect(x11.parseDisplay('unix:1')).toEqual({ host: '', number: 1 });
  });
  it('keeps the host of a display that is not local', () => {
    expect(x11.parseDisplay('example.com:10.0')).toEqual({ host: 'example.com', number: 10 });
  });
  it('gives null for anything else', () => {
    expect(x11.parseDisplay('')).toBeNull();
    expect(x11.parseDisplay(undefined)).toBeNull();
    expect(x11.parseDisplay('wayland-0')).toBeNull();
  });
});

describe('the Xauthority file', () => {
  const file = Buffer.concat([
    authEntry(256, 'elsewhere', '0', 'MIT-MAGIC-COOKIE-1', 'aa'.repeat(16)),
    authEntry(256, 'here', '1', 'MIT-MAGIC-COOKIE-1', 'bb'.repeat(16)),
    authEntry(65535, '', '0', 'MIT-MAGIC-COOKIE-1', 'cc'.repeat(16)),
    authEntry(256, 'here', '0', 'XDM-AUTHORIZATION-1', 'dd'.repeat(16)),
    authEntry(256, 'here', '0', 'MIT-MAGIC-COOKIE-1', 'ee'.repeat(16)),
  ]);

  it('is read entry by entry', () => {
    const entries = x11.parseXauthority(file);
    expect(entries).toHaveLength(5);
    expect(entries[1]).toMatchObject({ family: 256, number: '1', name: 'MIT-MAGIC-COOKIE-1' });
    expect(entries[1].address.toString()).toBe('here');
    expect(entries[1].data.toString('hex')).toBe('bb'.repeat(16));
  });
  it('stops at an entry cut short, keeping those before it', () => {
    expect(x11.parseXauthority(file.subarray(0, file.length - 5))).toHaveLength(4);
    expect(x11.parseXauthority(Buffer.alloc(0))).toEqual([]);
  });
  it("gives this host's cookie for the display first", () => {
    const entries = x11.parseXauthority(file);
    expect(x11.pickCookie(entries, 0, 'here').toString('hex')).toBe('ee'.repeat(16));
    expect(x11.pickCookie(entries, 1, 'here').toString('hex')).toBe('bb'.repeat(16));
  });
  it('then the one for any host, then any for that display', () => {
    const entries = x11.parseXauthority(file);
    expect(x11.pickCookie(entries, 0, 'unknown').toString('hex')).toBe('cc'.repeat(16));
    expect(x11.pickCookie(entries, 1, 'unknown').toString('hex')).toBe('bb'.repeat(16));
    expect(x11.pickCookie(entries, 7, 'here')).toBeNull();
  });
});

describe('with an X server', () => {
  const COOKIE = '0123456789abcdef0123456789abcdef';
  let server: TestX11;
  let dir: string;
  let xauthority: string;
  beforeAll(async () => {
    server = await startTestX11({ cookie: COOKIE });
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'twk-xauth-'));
    xauthority = path.join(dir, 'Xauthority');
    fs.writeFileSync(xauthority, authEntry(256, os.hostname(), '0', 'MIT-MAGIC-COOKIE-1', COOKIE));
  });
  afterAll(async () => {
    await server.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const connect = () =>
    x11.connectX11({ display: ':0', xauthority, socketPath: server.socketPath });

  it('sets and removes a property of a window', async () => {
    const conn = await connect();
    const atom = await conn.internAtom('_NET_WM_WINDOW_OPACITY');
    expect(atom).toBe(server.atomOf('_NET_WM_WINDOW_OPACITY'));
    const key = `${TEST_WINDOW}:${atom}`;
    expect(server.properties.has(key)).toBe(false);
    conn.changeProperty(TEST_WINDOW, atom, x11.CARDINAL, [0x7fffffff]);
    await conn.sync();
    expect(server.properties.get(key)).toEqual([0x7fffffff]);
    expect(server.types.get(key)).toBe(x11.CARDINAL);
    conn.deleteProperty(TEST_WINDOW, atom);
    await conn.sync();
    expect(server.properties.has(key)).toBe(false);
    conn.close();
  });

  it('keeps the whole 32 bits of a value', async () => {
    const conn = await connect();
    const atom = await conn.internAtom('_NET_WM_WINDOW_OPACITY');
    conn.changeProperty(TEST_WINDOW, atom, x11.CARDINAL, [0xffffffff, 0]);
    await conn.sync();
    expect(server.properties.get(`${TEST_WINDOW}:${atom}`)).toEqual([0xffffffff, 0]);
    conn.deleteProperty(TEST_WINDOW, atom);
    await conn.sync();
    conn.close();
  });

  it('sync says when a property was refused, once', async () => {
    const conn = await connect();
    const atom = await conn.internAtom('_NET_WM_WINDOW_OPACITY');
    conn.changeProperty(0x999, atom, x11.CARDINAL, [1]);
    await expect(conn.sync()).rejects.toThrow(/refused/);
    await expect(conn.sync()).resolves.toBeUndefined();
    conn.close();
  });

  it('gives the server the cookie of the Xauthority file', async () => {
    const before = server.cookies.length;
    const conn = await connect();
    expect(server.cookies.slice(before)).toEqual([COOKIE]);
    conn.close();
  });

  it('rejects when the server refuses the cookie', async () => {
    await expect(
      x11.connectX11({
        display: ':0',
        xauthority: path.join(dir, 'missing'),
        socketPath: server.socketPath,
      }),
    ).rejects.toThrow(/Invalid MIT-MAGIC-COOKIE-1 key/);
  });

  it('tells its listeners when the connection ends, and then refuses', async () => {
    const conn = await connect();
    let ended = 0;
    conn.onClose(() => ended++);
    const closed = new Promise<void>((resolve) => conn.onClose(() => resolve()));
    server.dropClients();
    await closed;
    expect(ended).toBe(1);
    await expect(conn.sync()).rejects.toThrow(/closed/);
  });
});

describe('with no X server', () => {
  it('rejects for a display that is not local, or none', async () => {
    await expect(x11.connectX11({ display: 'example.com:0' })).rejects.toThrow(/No local X/);
    await expect(x11.connectX11({ display: '' })).rejects.toThrow(/No local X/);
  });
  it('rejects when nothing listens', async () => {
    const nowhere = path.join(os.tmpdir(), `twk-x11-nothing-${process.pid}`);
    await expect(x11.connectX11({ display: ':0', socketPath: nowhere })).rejects.toThrow(
      /not reachable/,
    );
  });
});
