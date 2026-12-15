// SPDX-License-Identifier: LicenseRef-Tweakable
// Copyright (c) Tweakable - https://tweakable.app/license
//==============================================================================
// electron/imageUrl.cjs - the twk-image: URLs the page shows the opened
// pictures at (viewer.cjs serves them): one names a file and carries its
// version, so a file changed on disk is never shown from an older copy.
// Apart from viewer.cjs (which needs Electron) so the unit tests load it.
//==============================================================================

const fs = require('node:fs');
const path = require('node:path');

/**
 * The scheme of the image URLs (also in the page's CSP: svelte.config.js).
 */
const IMAGE_SCHEME = 'twk-image';

/**
 * The URL the page shows for the file at this absolute path. It carries the
 * file's version (its modification time and size): the page keeps decoded
 * pictures by URL (the browser's cache, the neighbors decoded ahead), so a file
 * changed since (replaced, saved again by another program) gets a new URL and
 * is read again, while an unchanged one still shows at once. The protocol
 * ignores the query. Resolves with the URL.
 */
async function imageUrl(filePath) {
  const resolved = path.resolve(filePath);
  const url = `${IMAGE_SCHEME}://file/${encodeURIComponent(resolved)}`;
  try {
    // Not stat SYNC: a sleeping external drive would freeze the main process
    // for seconds.
    const st = await fs.promises.stat(resolved);
    return `${url}?v=${Math.round(st.mtimeMs)}-${st.size}`;
  } catch {
    // Gone or unreadable: the page then says it cannot show it.
    return url;
  }
}

/**
 * The absolute path a twk-image URL names, or null when it is not one of ours.
 */
function filePathOfUrl(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== `${IMAGE_SCHEME}:` || parsed.host !== 'file') return null;
  try {
    return path.resolve(decodeURIComponent(parsed.pathname.slice(1)));
  } catch {
    return null;
  }
}

module.exports = { IMAGE_SCHEME, imageUrl, filePathOfUrl };
