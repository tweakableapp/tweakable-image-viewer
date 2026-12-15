// SPDX-License-Identifier: LicenseRef-Tweakable
// Copyright (c) Tweakable - https://tweakable.app/license
//==============================================================================
// electron/viewer.cjs - the image viewer's main-process side: the twk-image:
// protocol that hands the page the images opened with this app, and the full
// screen placement of the viewer window.
//
// The page is served by the app's own backend on localhost, so it cannot read a
// local file itself. It shows twk-image://file/<encoded absolute path> instead
// (the URL comes from imageUrl - imageUrl.cjs -, through the preload), and
// this protocol serves ONLY the files the core handed to the app (opened with
// it): any other path is refused, so the page can never read an arbitrary
// file. One hop from the disk to the page, no backend round trip.
//
// main.cjs calls registerImageScheme() before the app is ready,
// handleImageScheme() once it is, and allowImageFiles(paths) for each file
// opened with the app.
//
// The window is created once and kept: closing it (ESC, the close button)
// HIDES it, so the next image shows with no start and no page load.
// enterFullScreen(win) puts it full screen on the display under the mouse
// pointer (where the double-click happened) - and on Linux shows it, see
// there - leaveFullScreen(win) makes it a regular window again. macOS uses its
// "simple" full screen: the native one animates into a Space of its own
// (~0.5 s).
//==============================================================================

const { net, protocol, screen, session } = require('electron');
const path = require('node:path');
const { IMAGE_SCHEME, imageUrl, filePathOfUrl } = require('./imageUrl.cjs');
const { pathToFileURL } = require('node:url');

/**
 * The most files remembered as allowed; the oldest are forgotten first.
 */
const ALLOWED_MAX = 1000;

/**
 * The absolute paths the protocol may serve, oldest first (a Set keeps the
 * insertion order).
 */
const allowedFiles = new Set();

/**
 * Declare the scheme as a standard, secure one that supports fetch and
 * streaming. Must run before the app is ready.
 */
function registerImageScheme() {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: IMAGE_SCHEME,
      privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true },
    },
  ]);
}

/**
 * Let the protocol serve these files (absolute paths, opened with the app).
 */
function allowImageFiles(paths) {
  for (const p of paths) {
    const abs = path.resolve(p);
    // Re-adding moves it to the newest end.
    allowedFiles.delete(abs);
    allowedFiles.add(abs);
  }
  while (allowedFiles.size > ALLOWED_MAX) {
    allowedFiles.delete(allowedFiles.values().next().value);
  }
}

/**
 * Whether the protocol may serve this file (it was opened with the app, or is
 * a neighbor of one the page asked for).
 */
function isAllowedImageFile(filePath) {
  return typeof filePath === 'string' && allowedFiles.has(path.resolve(filePath));
}

/**
 * Serve the allowed files on the window's session. Must run once the app is
 * ready.
 */
function handleImageScheme() {
  session.defaultSession.protocol.handle(IMAGE_SCHEME, (request) => {
    const filePath = filePathOfUrl(request.url);
    if (!filePath || !allowedFiles.has(filePath)) {
      return new Response(null, { status: 404 });
    }
    return net.fetch(pathToFileURL(filePath).toString());
  });
}

/**
 * Is the window full screen (the simple full screen on macOS)?
 */
function isFullScreen(win) {
  return process.platform === 'darwin' ? win.isSimpleFullScreen() : win.isFullScreen();
}

/**
 * Turn the window's full screen on or off (the simple one on macOS).
 */
function setFullScreen(win, on) {
  if (process.platform === 'darwin') win.setSimpleFullScreen(on);
  else win.setFullScreen(on);
}

/**
 * Put the window full screen on `target` (an Electron display: main.cjs picks
 * it - on KDE the display KWin calls active, activeDisplay.cjs), else on the
 * display under the mouse pointer. A VISIBLE window already full screen there
 * is left as is (no flicker); one full screen on another display leaves it
 * first, is moved, then goes full screen again.
 *
 * A HIDDEN window is always asked, even when Electron still reports it full
 * screen from before it was hidden: on Linux the window manager drops that
 * state with the hide (X11: a withdrawn window has none). And there the call
 * itself SHOWS the window, full screen from its first frame - while a show()
 * after it brings the window back maximized, titlebar and panel visible
 * (measured under two window managers). So the caller must show only a window
 * that is still hidden after this call (Windows, macOS).
 */
function enterFullScreen(win, target = null) {
  // The display asked for (KWin's active one, the window's own), if it is
  // still there; else the one under the pointer.
  const display =
    (target && screen.getAllDisplays().find((d) => d.id === target.id)) ||
    screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const full = isFullScreen(win);
  const visible = win.isVisible();
  if (visible && full && screen.getDisplayMatching(win.getBounds()).id === display.id) return;
  if (win.isMinimized()) win.restore();
  // macOS keeps a hidden window's simple full screen at the size the screen
  // had then: asking again is a no-op, so after a change of the screen's mode
  // (another resolution, a monitor gone) it would come back at the old size.
  // It leaves it first (hidden: nothing to see).
  if (full && (visible || process.platform === 'darwin')) setFullScreen(win, false);
  // On the target display first: the window manager makes it full screen on
  // the display it is on. A window already there keeps its own bounds, which
  // it comes back to when it leaves full screen.
  if (screen.getDisplayMatching(win.getBounds()).id !== display.id) {
    win.setBounds(boundsOn(display, win));
  }
  setFullScreen(win, true);
}

/**
 * Where the window goes on another display before full screen: its own
 * regular size (no bigger than the display), centered. NOT the display's
 * whole work area: KWin takes a window that exactly fills it for a MAXIMIZED
 * one, and keeps saying so once it left full screen and was moved - its
 * maximize button and titlebar double-click then do nothing.
 */
function boundsOn(display, win) {
  if (win.isMaximized()) win.unmaximize();
  const own = win.getNormalBounds();
  const area = display.workArea;
  const width = Math.max(200, Math.min(own.width, area.width - 80));
  const height = Math.max(150, Math.min(own.height, area.height - 80));
  return {
    x: Math.round(area.x + (area.width - width) / 2),
    y: Math.round(area.y + (area.height - height) / 2),
    width,
    height,
  };
}

/**
 * Make the window a regular one again (out of full screen). Does not show it.
 */
function leaveFullScreen(win) {
  if (isFullScreen(win)) setFullScreen(win, false);
}

module.exports = {
  registerImageScheme,
  allowImageFiles,
  isAllowedImageFile,
  imageUrl,
  handleImageScheme,
  isFullScreen,
  enterFullScreen,
  leaveFullScreen,
};
