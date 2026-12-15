// SPDX-License-Identifier: LicenseRef-Tweakable
// Copyright (c) Tweakable - https://tweakable.app/license
//==============================================================================
// Unit tests: the URL the page shows a picture at (electron/imageUrl.cjs
// imageUrl), which changes with the file so no older copy is shown.
//==============================================================================

import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { imageUrl, filePathOfUrl } = require('../../../electron/imageUrl.cjs') as {
  imageUrl: (p: string) => Promise<string>;
  filePathOfUrl: (u: string) => string | null;
};

let dir = '';
beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'viewer-url-'));
});
afterAll(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('imageUrl', () => {
  it('names the file, with its version', async () => {
    const file = path.join(dir, 'a photo.png');
    fs.writeFileSync(file, 'one');
    const st = fs.statSync(file);
    expect(await imageUrl(file)).toBe(
      `twk-image://file/${encodeURIComponent(file)}?v=${Math.round(st.mtimeMs)}-3`,
    );
  });

  it('changes when the file is replaced, not when it is not', async () => {
    const file = path.join(dir, 'b.png');
    fs.writeFileSync(file, 'old');
    fs.utimesSync(file, 1_000_000, 1_000_000);
    const before = await imageUrl(file);
    expect(await imageUrl(file)).toBe(before);
    // Another picture, same size, saved later.
    fs.writeFileSync(file, 'new');
    fs.utimesSync(file, 2_000_000, 2_000_000);
    expect(await imageUrl(file)).not.toBe(before);
  });

  it('a missing file: no version', async () => {
    const file = path.join(dir, 'gone.png');
    expect(await imageUrl(file)).toBe(`twk-image://file/${encodeURIComponent(file)}`);
  });

  it('the protocol finds the file past the version', async () => {
    const file = path.join(dir, 'c d.png');
    fs.writeFileSync(file, 'x');
    expect(filePathOfUrl(await imageUrl(file))).toBe(file);
    expect(filePathOfUrl(`${await imageUrl(file)}&saved=2`)).toBe(file);
  });
});
