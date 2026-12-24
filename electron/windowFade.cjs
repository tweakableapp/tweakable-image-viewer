// SPDX-License-Identifier: LicenseRef-Tweakable
// Copyright (c) Tweakable - https://tweakable.app/license
//==============================================================================
// electron/windowFade.cjs - Linux on X11: fade a window out before it is
// hidden. Electron-free (plain Node), over electron/x11.cjs.
//
// Why: a window that is hidden at once is still animated by the window manager
// as it goes (KWin's Scale shrinks it over 200 ms): on a picture that fills
// the screen, that reads as a flash. Faded to nothing first (short, opacity
// alone, nothing moves), the window is no longer visible when it is hidden:
// whatever the window manager animates then cannot be seen.
//
// How: the window's _NET_WM_WINDOW_OPACITY property, which the compositing
// window managers follow (KWin, Mutter, xfwm4...). Electron's own
// win.setOpacity does nothing on Linux. On a desktop that does not follow the
// property, the window just hides at the end of the wait.
//
// THE WINDOW MUST BE MADE OPAQUE AGAIN (restore) before it is next shown: the
// property stays on a hidden window, and a window shown with it at 0 is
// invisible. main.cjs does it after each hide and on every show.
//==============================================================================

const { CARDINAL, connectX11 } = require('./x11.cjs');

/**
 * The property the window managers read a window's opacity from: one 32-bit
 * number, 0 = invisible, 0xffffffff = opaque.
 */
const OPACITY_PROPERTY = '_NET_WM_WINDOW_OPACITY';
/**
 * How long between two steps of a fade: a little under a 60 Hz frame.
 */
const STEP_MS = 12;

/**
 * Does this Electron process draw on X11 (XWayland included)? `ozone` = its
 * --ozone-platform switch ('' when not given). Not on native Wayland: there a
 * window has no X11 property to set.
 */
function runsOnX11({ platform = process.platform, ozone = '', env = process.env } = {}) {
  if (platform !== 'linux' || !env.DISPLAY) return false;
  if (ozone === 'x11') return true;
  if (ozone && ozone !== 'auto') return false;
  return !env.WAYLAND_DISPLAY && env.XDG_SESSION_TYPE !== 'wayland';
}

/**
 * An opacity (0 to 1) as the property's number.
 */
function opacityValue(opacity) {
  const clamped = Math.min(1, Math.max(0, Number(opacity) || 0));
  return Math.round(clamped * 0xffffffff) >>> 0;
}

/**
 * The X11 window of an Electron window, from its getNativeWindowHandle() (a
 * Buffer holding the id); 0 when there is none.
 */
function windowIdOf(handle) {
  return Buffer.isBuffer(handle) && handle.length >= 4 ? handle.readUInt32LE(0) : 0;
}

/**
 * The fades of this process' windows. Returns:
 *   fadeOut(windowId, durationMs, cancelled)
 *                     - take the window from opaque to invisible; resolves to
 *                       true once the X server has it invisible, false when
 *                       cancelled() said to stop or it could not be done.
 *                       Never rejects.
 *   restore(windowId) - make the window opaque again (the property removed);
 *                       resolves to whether it is. Never rejects.
 *   close()           - end the connection to the X server
 * `connect` (a test) gives the X connection; `log(message)` gets what went
 * wrong.
 */
function createWindowFade({ connect = connectX11, log = () => {} } = {}) {
  /**
   * The connection and the property's atom, kept between fades (a promise;
   * null = none, the next use connects).
   */
  let link = null;

  function open() {
    if (link) return link;
    const mine = (async () => {
      const conn = await connect();
      conn.onClose(() => {
        if (link === mine) link = null;
      });
      return { conn, atom: await conn.internAtom(OPACITY_PROPERTY) };
    })();
    link = mine;
    // A failed attempt is not kept: the next use tries again.
    mine.catch(() => {
      if (link === mine) link = null;
    });
    return mine;
  }

  function drop(opened) {
    link = null;
    try {
      opened?.conn.close();
    } catch {
      /* already closed */
    }
  }

  async function fadeOut(windowId, durationMs, cancelled = () => false) {
    let opened = null;
    try {
      opened = await open();
      const start = Date.now();
      for (;;) {
        if (cancelled()) return false;
        const done = durationMs > 0 ? Math.min(1, (Date.now() - start) / durationMs) : 1;
        opened.conn.changeProperty(windowId, opened.atom, CARDINAL, [opacityValue(1 - done)]);
        if (done >= 1) break;
        await new Promise((r) => setTimeout(r, STEP_MS));
      }
      // The server has done it all: a hide sent now (on Electron's own
      // connection) reaches the window manager after the last opacity.
      await opened.conn.sync();
      return !cancelled();
    } catch (err) {
      log(`window fade: not done (${err && err.message})`);
      if (opened) drop(opened);
      return false;
    }
  }

  async function restore(windowId) {
    // A second try on a fresh connection: a window left invisible is the one
    // thing that must not happen.
    for (let attempt = 0; attempt < 2; attempt++) {
      let opened = null;
      try {
        opened = await open();
        opened.conn.deleteProperty(windowId, opened.atom);
        await opened.conn.sync();
        return true;
      } catch (err) {
        log(`window fade: window not made opaque again (${err && err.message})`);
        if (opened) drop(opened);
      }
    }
    return false;
  }

  function close() {
    const opened = link;
    link = null;
    if (opened) opened.then((o) => o.conn.close()).catch(() => {});
  }

  return { fadeOut, restore, close };
}

module.exports = {
  OPACITY_PROPERTY,
  runsOnX11,
  opacityValue,
  windowIdOf,
  createWindowFade,
};
