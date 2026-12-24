// SPDX-License-Identifier: LicenseRef-Tweakable
// Copyright (c) Tweakable - https://tweakable.app/license
//==============================================================================
// testX11.ts - for the tests of the Electron-side X11 code (electron/x11.cjs,
// electron/windowFade.cjs): a stand-in X server on a socket of its own, which
// knows the few requests that code sends and keeps the windows' properties.
//==============================================================================

import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

/**
 * The stand-in server: where it listens, what it was asked, and how to stop
 * it.
 */
export type TestX11 = {
  socketPath: string;
  /**
   * The cookie each client connected with (hex; '' = none).
   */
  cookies: string[];
  /**
   * The properties now, by "window:atom", and the type each was set with.
   */
  properties: Map<string, number[]>;
  types: Map<string, number>;
  /**
   * Every value a property was set to, in order, by "window:atom".
   */
  history: Map<string, number[][]>;
  /**
   * The atom of a name the clients interned (0 = never asked).
   */
  atomOf: (name: string) => number;
  /**
   * Close every client's connection (the server goes on listening).
   */
  dropClients: () => void;
  stop: () => Promise<void>;
};

/**
 * The window the stand-in knows: a property of any other one is refused
 * (BadWindow), as a real server does.
 */
export const TEST_WINDOW = 0x2a00001;

const padded = (bytes: number) => (bytes + 3) & ~3;

/**
 * Starts the stand-in. `cookie` (hex) = the one it asks for; a client with
 * another one is refused.
 */
export async function startTestX11({ cookie = '' } = {}): Promise<TestX11> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'twk-x11-'));
  const socketPath =
    process.platform === 'win32'
      ? `\\\\.\\pipe\\twk-x11-${path.basename(dir)}`
      : path.join(dir, 'X0');
  const atoms = new Map<string, number>();
  const properties = new Map<string, number[]>();
  const types = new Map<string, number>();
  const history = new Map<string, number[][]>();
  const cookies: string[] = [];
  const clients = new Set<net.Socket>();

  const server = net.createServer((socket) => {
    clients.add(socket);
    socket.on('close', () => clients.delete(socket));
    socket.on('error', () => {});
    let received = Buffer.alloc(0);
    let ready = false;
    let sequence = 0;

    const reply = (fill: (head: Buffer) => void = () => {}) => {
      const head = Buffer.alloc(32);
      head.writeUInt8(1, 0);
      head.writeUInt16LE(sequence, 2);
      fill(head);
      socket.write(head);
    };
    const refuse = (code: number) => {
      const error = Buffer.alloc(32);
      error.writeUInt8(0, 0);
      error.writeUInt8(code, 1);
      error.writeUInt16LE(sequence, 2);
      socket.write(error);
    };

    const setup = () => {
      if (received.length < 12) return false;
      const nameLength = received.readUInt16LE(6);
      const dataLength = received.readUInt16LE(8);
      const total = 12 + padded(nameLength) + padded(dataLength);
      if (received.length < total) return false;
      const given = received
        .subarray(12 + padded(nameLength), 12 + padded(nameLength) + dataLength)
        .toString('hex');
      received = received.subarray(total);
      cookies.push(given);
      if (given !== cookie) {
        const reason = Buffer.from('Invalid MIT-MAGIC-COOKIE-1 key', 'latin1');
        const body = Buffer.alloc(padded(reason.length));
        reason.copy(body);
        const head = Buffer.alloc(8);
        head.writeUInt8(0, 0);
        head.writeUInt8(reason.length, 1);
        head.writeUInt16LE(11, 2);
        head.writeUInt16LE(body.length / 4, 6);
        socket.end(Buffer.concat([head, body]));
        return false;
      }
      const head = Buffer.alloc(8);
      head.writeUInt8(1, 0);
      head.writeUInt16LE(11, 2);
      socket.write(head);
      ready = true;
      return true;
    };

    const requests = () => {
      while (received.length >= 4) {
        const total = 4 * received.readUInt16LE(2);
        if (!total || received.length < total) return;
        const request = received.subarray(0, total);
        received = received.subarray(total);
        sequence = (sequence + 1) & 0xffff;
        const opcode = request.readUInt8(0);
        if (opcode === 16) {
          const name = request.subarray(8, 8 + request.readUInt16LE(4)).toString('latin1');
          if (!atoms.has(name)) atoms.set(name, 200 + atoms.size);
          reply((head) => head.writeUInt32LE(atoms.get(name)!, 8));
        } else if (opcode === 18 || opcode === 19) {
          const window = request.readUInt32LE(4);
          const key = `${window}:${request.readUInt32LE(8)}`;
          if (window !== TEST_WINDOW) refuse(3);
          else if (opcode === 19) {
            properties.delete(key);
            types.delete(key);
          } else {
            const values: number[] = [];
            for (let i = 0; i < request.readUInt32LE(20); i++) {
              values.push(request.readUInt32LE(24 + 4 * i));
            }
            properties.set(key, values);
            types.set(key, request.readUInt32LE(12));
            history.set(key, [...(history.get(key) ?? []), values]);
          }
        } else if (opcode === 43) {
          reply();
        } else refuse(1);
      }
    };

    socket.on('data', (chunk) => {
      received = Buffer.concat([received, chunk]);
      if (!ready && !setup()) return;
      requests();
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(socketPath, resolve);
  });

  return {
    socketPath,
    cookies,
    properties,
    types,
    history,
    atomOf: (name) => atoms.get(name) ?? 0,
    dropClients: () => clients.forEach((c) => c.destroy()),
    stop: async () => {
      clients.forEach((c) => c.destroy());
      await new Promise<void>((resolve) => server.close(() => resolve()));
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}
