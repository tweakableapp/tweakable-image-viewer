// SPDX-License-Identifier: LicenseRef-Tweakable
// Copyright (c) Tweakable - https://tweakable.app/license
//==============================================================================
// electron/activeDisplay.cjs - on KDE Plasma, the display the user is working
// on, asked of KWin: where a picture opened from the file manager goes full
// screen.
//
// Why: the viewer goes full screen on the display under the mouse pointer.
// But in a Wayland session this app runs on X11 (XWayland), and an X11 app
// only learns where the pointer is while it is over an X11 window: after a
// double-click in Dolphin (a Wayland app), the position it gets is wherever
// the pointer last crossed an X11 window - maybe another display. KWin knows
// its "active output" (the one of the focused window, or under the mouse,
// as the user set it) and says so over D-Bus.
//
// KWin names its outputs ("HDMI-A-1") and Electron does not (its display
// label is the monitor's own name, if any), so they are matched by their
// place in the whole desktop: KWin's layout and the one this app sees are the
// same up to a scale (XWayland may scale every coordinate), so each output is
// placed relative to the box around all of them.
//
// Anywhere else (not KDE, KWin not answering), activeKdeDisplay gives null
// and the caller uses the pointer, which is right there.
//==============================================================================

const { execFile } = require('node:child_process');

/**
 * How long a D-Bus call may take before the pointer is used instead.
 */
const DBUS_TIMEOUT_MS = 400;

/**
 * The outputs in KWin's support information ("Screen 0:", then "Name:",
 * "Enabled:", "Geometry: x,y,WxH"): [{ name, x, y, width, height }], the
 * disabled ones left out.
 */
function parseKwinScreens(text) {
  const outputs = [];
  let current = null;
  for (const raw of String(text || '').split('\n')) {
    const line = raw.trim();
    if (/^Screen \d+:$/.test(line)) {
      current = { name: '', enabled: true, geometry: null };
      outputs.push(current);
      continue;
    }
    if (!current) continue;
    let m;
    if ((m = /^Name:\s*(.+)$/.exec(line))) current.name = m[1].trim();
    else if ((m = /^Enabled:\s*(\d+)$/.exec(line))) current.enabled = m[1] !== '0';
    else if ((m = /^Geometry:\s*(-?\d+),(-?\d+),(\d+)x(\d+)$/.exec(line))) {
      current.geometry = { x: +m[1], y: +m[2], width: +m[3], height: +m[4] };
    } else if (line === '' && current.geometry) current = null;
  }
  return outputs
    .filter((o) => o.enabled && o.name && o.geometry)
    .map((o) => ({ name: o.name, ...o.geometry }));
}

/**
 * The center of each box, placed in the box around all of them (0 to 1 each
 * way).
 */
function relativeCenters(boxes) {
  const minX = Math.min(...boxes.map((b) => b.x));
  const minY = Math.min(...boxes.map((b) => b.y));
  const maxX = Math.max(...boxes.map((b) => b.x + b.width));
  const maxY = Math.max(...boxes.map((b) => b.y + b.height));
  const w = maxX - minX || 1;
  const h = maxY - minY || 1;
  return boxes.map((b) => ({
    x: (b.x + b.width / 2 - minX) / w,
    y: (b.y + b.height / 2 - minY) / h,
  }));
}

/**
 * The Electron display (`displays`, each with its `bounds`) that is KWin's
 * output `activeName` (`outputs` from parseKwinScreens), or null when they do
 * not match (not the same number of displays, an unknown name).
 */
function matchDisplay(outputs, activeName, displays) {
  if (!Array.isArray(outputs) || !Array.isArray(displays) || !displays.length) return null;
  if (outputs.length !== displays.length) return null;
  const active = outputs.findIndex((o) => o.name === activeName);
  if (active < 0) return null;
  if (displays.length === 1) return displays[0];
  const target = relativeCenters(outputs)[active];
  const centers = relativeCenters(displays.map((d) => d.bounds));
  let best = null;
  let bestDistance = Infinity;
  centers.forEach((c, i) => {
    const d = Math.hypot(c.x - target.x, c.y - target.y);
    if (d < bestDistance) {
      bestDistance = d;
      best = displays[i];
    }
  });
  return best;
}

/**
 * A string-returning KWin D-Bus method's answer (dbus-send: every desktop with
 * D-Bus has it), or null.
 */
function kwinCall(method) {
  return new Promise((resolve) => {
    execFile(
      'dbus-send',
      ['--session', '--print-reply', '--dest=org.kde.KWin', '/KWin', `org.kde.KWin.${method}`],
      { timeout: DBUS_TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024 },
      (err, stdout) => {
        if (err) return resolve(null);
        // `   string "..."`, the text maybe over several lines.
        const m = /string "([\s\S]*)"\s*$/.exec(String(stdout));
        resolve(m ? m[1] : null);
      },
    );
  });
}

/**
 * Is this KDE Plasma (where KWin can be asked)?
 */
function onKde() {
  return (
    process.platform === 'linux' &&
    /KDE/i.test(`${process.env.XDG_CURRENT_DESKTOP || ''}:${process.env.KDE_FULL_SESSION || ''}`)
  );
}

/**
 * KWin's outputs, read once and again after a display change (forgetOutputs).
 */
let outputsPromise = null;

function forgetOutputs() {
  outputsPromise = null;
}

/**
 * The Electron display KWin calls active, or null (not KDE, no answer, no
 * match). `screen` = Electron's screen module.
 */
async function activeKdeDisplay(screen) {
  if (!onKde()) return null;
  if (!outputsPromise) {
    outputsPromise = kwinCall('supportInformation').then((t) => (t ? parseKwinScreens(t) : null));
  }
  const [name, outputs] = await Promise.all([kwinCall('activeOutputName'), outputsPromise]);
  if (!outputs) forgetOutputs();
  if (!name || !outputs) return null;
  return matchDisplay(outputs, name.trim(), screen.getAllDisplays());
}

module.exports = { parseKwinScreens, matchDisplay, activeKdeDisplay, forgetOutputs };
