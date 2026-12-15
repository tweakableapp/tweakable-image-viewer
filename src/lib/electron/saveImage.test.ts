// SPDX-License-Identifier: LicenseRef-Tweakable
// Copyright (c) Tweakable - https://tweakable.app/license
//==============================================================================
// Unit tests: writing a saved picture (electron/saveImage.cjs writeImageFile):
// put in place whole, through a link, keeping the file's permissions; and the
// format a copy is saved in (copyFormatOf, File > Save as...).
//==============================================================================

import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { copyFormatOf, writeImageFile } = require('../../../electron/saveImage.cjs') as {
  copyFormatOf: (filePath: string) => {
    format: { name: string; extensions: string[] };
    extension: string;
  };
  writeImageFile: (target: string, bytes: Uint8Array) => Promise<void>;
};

let dir = '';
beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'viewer-save-'));
});
afterAll(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('writeImageFile', () => {
  it('writes a new file, and leaves nothing beside it', async () => {
    const file = path.join(dir, 'new.png');
    await writeImageFile(file, new Uint8Array([1, 2, 3]));
    expect([...fs.readFileSync(file)]).toEqual([1, 2, 3]);
    expect(fs.readdirSync(dir).filter((n) => n.endsWith('.tweakable-saving'))).toEqual([]);
  });

  it.skipIf(process.platform === 'win32')('replaces a file keeping its permissions', async () => {
    const file = path.join(dir, 'private.png');
    fs.writeFileSync(file, 'old');
    fs.chmodSync(file, 0o600);
    await writeImageFile(file, new Uint8Array([4, 5]));
    expect([...fs.readFileSync(file)]).toEqual([4, 5]);
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
  });

  it.skipIf(process.platform === 'win32')(
    'writes through a link: the link stays, its file gets the picture',
    async () => {
      const real = path.join(dir, 'real.png');
      const link = path.join(dir, 'link.png');
      fs.writeFileSync(real, 'old');
      fs.symlinkSync(real, link);
      await writeImageFile(link, new Uint8Array([6]));
      expect(fs.lstatSync(link).isSymbolicLink()).toBe(true);
      expect([...fs.readFileSync(real)]).toEqual([6]);
    },
  );
});

describe('copyFormatOf', () => {
  it("keeps the picture's own format, with the names a save dialog shows", () => {
    expect(copyFormatOf('/p/photo.JPEG')).toEqual({
      format: { name: 'JPEG', extensions: ['jpg', 'jpeg'] },
      extension: 'jpeg',
    });
    expect(copyFormatOf('/p/shot.png')).toEqual({
      format: { name: 'PNG', extensions: ['png'] },
      extension: 'png',
    });
  });

  it('names a format Convert cannot write by its extension', () => {
    expect(copyFormatOf('/p/logo.svg')).toEqual({
      format: { name: 'SVG', extensions: ['svg'] },
      extension: 'svg',
    });
  });

  it('gives no filter and no extension to a file with none', () => {
    expect(copyFormatOf('/p/scan')).toEqual({
      format: { name: '', extensions: [] },
      extension: '',
    });
  });
});
