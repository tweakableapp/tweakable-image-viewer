// SPDX-License-Identifier: LicenseRef-Tweakable
// Copyright (c) Tweakable - https://tweakable.app/license
//==============================================================================
// electron/x11.cjs - a very small X11 client: just enough of the protocol to
// set and remove a property of a window. Electron-free (plain Node).
//
// Why: on Linux, Electron cannot change a window's opacity (win.setOpacity does
// nothing there), but the window manager follows the window's
// _NET_WM_WINDOW_OPACITY property. Nothing in Electron writes a property, and
// the user must not have to install a tool (xprop) for it: so this file talks
// to the X server itself, over its own connection (electron/windowFade.cjs
// uses it to fade the viewer window out as it closes).
//
// Only a LOCAL display (":0", "unix:0") is reached, through its socket in
// /tmp/.X11-unix, with the MIT-MAGIC-COOKIE-1 of the Xauthority file. Anything
// else (a display over TCP, another authentication) is refused: the caller
// then simply does without.
//==============================================================================

const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');

/**
 * The predefined atom of a property holding 32-bit numbers.
 */
const CARDINAL = 6;
/**
 * The one authentication this client knows.
 */
const COOKIE_NAME = 'MIT-MAGIC-COOKIE-1';
/**
 * Xauthority families: a local host, by its name; and "any host".
 */
const FAMILY_LOCAL = 256;
const FAMILY_WILD = 65535;

/**
 * The requests used (their opcodes).
 */
const OP_INTERN_ATOM = 16;
const OP_CHANGE_PROPERTY = 18;
const OP_DELETE_PROPERTY = 19;
const OP_GET_INPUT_FOCUS = 43;

/**
 * A DISPLAY value (":0", ":1.0", "unix:0", "host:0") as { host, number },
 * host '' for a local display; null when it is not one.
 */
function parseDisplay(display) {
  const m = /^([^:]*):(\d+)(?:\.\d+)?$/.exec(String(display || '').trim());
  if (!m) return null;
  const host = m[1] === 'unix' ? '' : m[1];
  return { host, number: Number(m[2]) };
}

/**
 * The sockets of a local display, the file first, then its "abstract" twin
 * (Linux only: a name with no file, which a server may listen on too).
 */
function socketPathsOf(number) {
  const file = `/tmp/.X11-unix/X${number}`;
  return process.platform === 'linux' ? [file, `\0${file}`] : [file];
}

/**
 * The entries of an Xauthority file (a Buffer): [{ family, address, number,
 * name, data }] - address and data as Buffers, number and name as text. A
 * file cut short gives the entries read so far.
 */
function parseXauthority(buffer) {
  const entries = [];
  let at = 0;
  const field = () => {
    if (at + 2 > buffer.length) return null;
    const length = buffer.readUInt16BE(at);
    if (at + 2 + length > buffer.length) return null;
    const value = buffer.subarray(at + 2, at + 2 + length);
    at += 2 + length;
    return value;
  };
  while (at + 2 <= buffer.length) {
    const family = buffer.readUInt16BE(at);
    at += 2;
    const address = field();
    const number = field();
    const name = field();
    const data = field();
    if (!address || !number || !name || !data) break;
    entries.push({
      family,
      address,
      number: number.toString('latin1'),
      name: name.toString('latin1'),
      data,
    });
  }
  return entries;
}

/**
 * The cookie for a local display among the Xauthority entries: this host's
 * own entry for that display first, then one for any host, then any entry for
 * that display (or for every display: an empty number). null = none.
 */
function pickCookie(entries, number, hostname) {
  const mine = entries.filter(
    (e) => e.name === COOKIE_NAME && (e.number === String(number) || e.number === ''),
  );
  const local = mine.find(
    (e) => e.family === FAMILY_LOCAL && e.address.toString('latin1') === hostname,
  );
  const wild = mine.find((e) => e.family === FAMILY_WILD);
  const found = local || wild || mine[0];
  return found ? found.data : null;
}

/**
 * The session's Xauthority file: $XAUTHORITY, else ~/.Xauthority.
 */
function xauthorityFile(env = process.env) {
  return env.XAUTHORITY || path.join(os.homedir(), '.Xauthority');
}

/**
 * `bytes` rounded up to a multiple of 4 (every part of a request is).
 */
const padded = (bytes) => (bytes + 3) & ~3;

/**
 * The connection setup a client opens with: little-endian, protocol 11.0,
 * with the cookie (an empty one = no authentication).
 */
function setupRequest(cookie) {
  const name = cookie && cookie.length ? Buffer.from(COOKIE_NAME, 'latin1') : Buffer.alloc(0);
  const data = cookie && cookie.length ? cookie : Buffer.alloc(0);
  const out = Buffer.alloc(12 + padded(name.length) + padded(data.length));
  out.writeUInt8(0x6c, 0); // 'l': the least significant byte first
  out.writeUInt16LE(11, 2);
  out.writeUInt16LE(0, 4);
  out.writeUInt16LE(name.length, 6);
  out.writeUInt16LE(data.length, 8);
  name.copy(out, 12);
  data.copy(out, 12 + padded(name.length));
  return out;
}

/**
 * Connects to the X server. Resolves to the connection:
 *   internAtom(name)            - the atom of that name (a promise)
 *   changeProperty(window, property, type, values)
 *                               - set a property to 32-bit numbers
 *   deleteProperty(window, property)
 *   sync()                      - resolves once the server has done every
 *                                 request sent so far; rejects when one of
 *                                 those with no answer of its own (a property
 *                                 set or removed) was refused
 *   onClose(listener)           - the connection ended (once); returns an
 *                                 unsubscribe
 *   close()                     - end it
 * `display` defaults to $DISPLAY and `xauthority` (a file) to the session's;
 * `socketPath` (a test) names the socket itself. Rejects when there is no
 * local X server to reach or it refuses us.
 */
function connectX11({
  display = process.env.DISPLAY,
  xauthority = xauthorityFile(),
  socketPath = null,
  timeoutMs = 2000,
} = {}) {
  const parsed = parseDisplay(display);
  if (!socketPath && (!parsed || parsed.host)) {
    return Promise.reject(new Error(`No local X display (${display || 'DISPLAY is not set'})`));
  }
  let cookie = null;
  try {
    cookie = pickCookie(
      parseXauthority(fs.readFileSync(xauthority)),
      parsed ? parsed.number : 0,
      os.hostname(),
    );
  } catch {
    /* no file: a server that asks for no cookie still takes us */
  }
  const paths = socketPath ? [socketPath] : socketPathsOf(parsed.number);
  return paths
    .reduce(
      (previous, p) => previous.catch(() => openConnection(p, cookie, timeoutMs)),
      Promise.reject(new Error('unreachable')),
    )
    .catch((err) => {
      throw new Error(`X server not reachable: ${err && err.message}`);
    });
}

/**
 * One connection attempt on a socket: the setup, then the requests.
 */
function openConnection(socketPath, cookie, timeoutMs) {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ path: socketPath });
    /**
     * The requests waiting for their reply, by sequence number (16 bits).
     */
    const pending = new Map();
    const closeListeners = new Set();
    let received = Buffer.alloc(0);
    let ready = false;
    let closed = false;
    /**
     * The number of the last request sent (the server counts them from 1).
     */
    let sequence = 0;
    /**
     * A request with no reply was refused since the last sync().
     */
    let refused = null;

    function close(reason) {
      if (closed) return;
      closed = true;
      clearTimeout(setupTimer);
      socket.destroy();
      const err = reason instanceof Error ? reason : new Error('X connection closed');
      for (const waiting of pending.values()) {
        clearTimeout(waiting.timer);
        waiting.reject(err);
      }
      pending.clear();
      if (!ready) reject(err);
      for (const listener of closeListeners) listener();
    }

    const setupTimer = setTimeout(() => close(new Error('X connection timed out')), timeoutMs);

    /**
     * Send a request (its length field is filled in here); `withReply`: a
     * promise of the reply's bytes.
     */
    function request(bytes, withReply) {
      if (closed) {
        if (withReply) return Promise.reject(new Error('X connection closed'));
        return undefined;
      }
      bytes.writeUInt16LE(bytes.length / 4, 2);
      sequence = (sequence + 1) & 0xffff;
      const mine = sequence;
      socket.write(bytes);
      if (!withReply) return undefined;
      return new Promise((res, rej) => {
        const timer = setTimeout(() => {
          pending.delete(mine);
          rej(new Error('X server did not answer'));
          close(new Error('X server did not answer'));
        }, timeoutMs);
        pending.set(mine, { resolve: res, reject: rej, timer });
      });
    }

    function internAtom(name) {
      const text = Buffer.from(String(name), 'latin1');
      const bytes = Buffer.alloc(8 + padded(text.length));
      bytes.writeUInt8(OP_INTERN_ATOM, 0);
      bytes.writeUInt16LE(text.length, 4);
      text.copy(bytes, 8);
      return request(bytes, true).then((reply) => reply.readUInt32LE(8));
    }

    function changeProperty(window, property, type, values) {
      const bytes = Buffer.alloc(24 + 4 * values.length);
      bytes.writeUInt8(OP_CHANGE_PROPERTY, 0);
      bytes.writeUInt8(0, 1); // Replace
      bytes.writeUInt32LE(window >>> 0, 4);
      bytes.writeUInt32LE(property >>> 0, 8);
      bytes.writeUInt32LE(type >>> 0, 12);
      bytes.writeUInt8(32, 16);
      bytes.writeUInt32LE(values.length, 20);
      values.forEach((value, i) => bytes.writeUInt32LE(value >>> 0, 24 + 4 * i));
      request(bytes, false);
    }

    function deleteProperty(window, property) {
      const bytes = Buffer.alloc(12);
      bytes.writeUInt8(OP_DELETE_PROPERTY, 0);
      bytes.writeUInt32LE(window >>> 0, 4);
      bytes.writeUInt32LE(property >>> 0, 8);
      request(bytes, false);
    }

    function sync() {
      const bytes = Buffer.alloc(4);
      bytes.writeUInt8(OP_GET_INPUT_FOCUS, 0);
      return request(bytes, true).then(() => {
        const err = refused;
        refused = null;
        if (err) throw err;
      });
    }

    /**
     * The server's answer to the setup: 8 bytes, then what they announce.
     * true once it is all there (and taken).
     */
    function readSetup() {
      if (received.length < 8) return false;
      const total = 8 + 4 * received.readUInt16LE(6);
      if (received.length < total) return false;
      const status = received.readUInt8(0);
      if (status !== 1) {
        const reason =
          status === 0
            ? received.subarray(8, 8 + received.readUInt8(1)).toString('latin1')
            : 'more authentication asked';
        close(new Error(`X server refused us (${reason.trim() || 'no reason given'})`));
        return false;
      }
      received = received.subarray(total);
      clearTimeout(setupTimer);
      ready = true;
      resolve({
        internAtom,
        changeProperty,
        deleteProperty,
        sync,
        onClose: (listener) => {
          closeListeners.add(listener);
          return () => closeListeners.delete(listener);
        },
        close: () => close(),
      });
      return true;
    }

    /**
     * Replies, errors and events, 32 bytes each - a reply (and a "generic"
     * event) may say it is longer.
     */
    function readMessages() {
      while (received.length >= 32) {
        const kind = received.readUInt8(0);
        const long = kind === 1 || (kind & 0x7f) === 35;
        const total = 32 + (long ? 4 * received.readUInt32LE(4) : 0);
        if (received.length < total) return;
        const message = received.subarray(0, total);
        received = received.subarray(total);
        if (kind > 1) continue; // an event: none is asked for
        const waiting = pending.get(message.readUInt16LE(2));
        if (kind === 0) {
          const err = new Error(`X request refused (error ${message.readUInt8(1)})`);
          if (waiting) {
            pending.delete(message.readUInt16LE(2));
            clearTimeout(waiting.timer);
            waiting.reject(err);
          } else refused = err;
          continue;
        }
        if (!waiting) continue;
        pending.delete(message.readUInt16LE(2));
        clearTimeout(waiting.timer);
        waiting.resolve(message);
      }
    }

    socket.on('connect', () => socket.write(setupRequest(cookie)));
    socket.on('data', (chunk) => {
      received = received.length ? Buffer.concat([received, chunk]) : chunk;
      if (!ready && !readSetup()) return;
      readMessages();
    });
    socket.on('error', (err) => close(err));
    socket.on('close', () => close());
  });
}

module.exports = {
  CARDINAL,
  parseDisplay,
  socketPathsOf,
  parseXauthority,
  pickCookie,
  xauthorityFile,
  setupRequest,
  connectX11,
};
