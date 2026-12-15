// SPDX-License-Identifier: LicenseRef-Tweakable
// Copyright (c) Tweakable - https://tweakable.app/license
//==============================================================================
// electron/folder.cjs - the images of the open picture's folder, in the order
// previous / next go through them (the arrow keys, the arrows at the window's
// edges).
//
// A file manager does not tell the app the order it shows a folder in ("Open
// with" hands over the path alone), so the viewer has its own, the user's
// choice in the Sort menu: by name (the default, and every file manager's:
// "natural" order, img2 before img10, case ignored), by date modified, by size
// or by type (extension), ascending or descending. A tie goes by name.
//
// Only the files with an extension the app declares (tweakable.json
// fileExtensions), not hidden ones (a leading dot), never folders. The picture
// on screen always counts, whatever its extension.
//
// Electron-free (Node built-ins only), so src/lib/electron/folder.test.ts can
// load it. main.cjs calls folderNeighbors for the picture on screen.
//==============================================================================

const fs = require('node:fs');
const path = require('node:path');

/**
 * The orders the Sort menu offers.
 */
const SORT_BY = ['name', 'modified', 'size', 'type'];

/**
 * The order when the user picked none: by name, ascending.
 */
const DEFAULT_SORT = { by: 'name', descending: false };

/**
 * A sort as stored (app-prefs.json): a known `by` and a boolean `descending`,
 * else the default.
 */
function normalizeSort(value) {
  const v = value && typeof value === 'object' ? value : {};
  return {
    by: SORT_BY.includes(v.by) ? v.by : DEFAULT_SORT.by,
    descending: v.descending === true,
  };
}

/**
 * Names compared as a file manager does: numbers by value, case and accents
 * ignored.
 */
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/**
 * The extension of a file name, lowercase, without its dot ('' when none).
 */
function extensionOf(name) {
  return path.extname(name).slice(1).toLowerCase();
}

/**
 * Sort folder entries ({ name, mtimeMs, size }) in place for this sort, and
 * return them.
 */
function sortEntries(entries, sort) {
  const s = normalizeSort(sort);
  const byName = (a, b) => collator.compare(a.name, b.name) || (a.name < b.name ? -1 : 1);
  const key = {
    name: () => 0,
    modified: (a, b) => (a.mtimeMs ?? 0) - (b.mtimeMs ?? 0),
    size: (a, b) => (a.size ?? 0) - (b.size ?? 0),
    type: (a, b) => collator.compare(extensionOf(a.name), extensionOf(b.name)),
  }[s.by];
  const dir = s.descending ? -1 : 1;
  return entries.sort((a, b) => dir * (key(a, b) || byName(a, b)));
}

/**
 * The previous and next images of `filePath` in its folder for this sort:
 * `{ prev, next, index, count }` (absolute paths, null at an end; `index` from
 * 0). `extensions` = the declared ones (lowercase, no dot).
 */
async function folderNeighbors(filePath, extensions, sort) {
  const current = path.resolve(filePath);
  const dir = path.dirname(current);
  const wanted = new Set(extensions.map((x) => String(x).toLowerCase()));
  const s = normalizeSort(sort);
  const needStat = s.by === 'modified' || s.by === 'size';
  let names;
  try {
    names = await fs.promises.readdir(dir, { withFileTypes: true });
  } catch {
    names = [];
  }
  const candidates = names
    .filter((d) => (d.isFile() || d.isSymbolicLink()) && !d.name.startsWith('.'))
    .map((d) => d.name)
    .filter((n) => wanted.has(extensionOf(n)) || path.join(dir, n) === current);
  if (!candidates.includes(path.basename(current))) candidates.push(path.basename(current));
  const entries = await Promise.all(
    candidates.map(async (name) => {
      const full = path.join(dir, name);
      if (!needStat && full !== current) return { name };
      try {
        const st = await fs.promises.stat(full);
        // A link to a folder is not an image.
        return st.isFile() ? { name, mtimeMs: st.mtimeMs, size: st.size } : null;
      } catch {
        return full === current ? { name } : null;
      }
    }),
  );
  const sorted = sortEntries(
    entries.filter((e) => e !== null),
    s,
  );
  const index = sorted.findIndex((e) => path.join(dir, e.name) === current);
  const at = (i) => (i >= 0 && i < sorted.length ? path.join(dir, sorted[i].name) : null);
  return { prev: at(index - 1), next: at(index + 1), index, count: sorted.length };
}

module.exports = { normalizeSort, sortEntries, folderNeighbors };
