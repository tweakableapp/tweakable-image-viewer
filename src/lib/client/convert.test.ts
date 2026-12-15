// SPDX-License-Identifier: LicenseRef-Tweakable
// Copyright (c) Tweakable - https://tweakable.app/license
//==============================================================================
// Unit test for Convert's rules (convert.ts): a picture's own format, the name
// its conversion is offered under, and the settings each format gets.
//==============================================================================

import { describe, expect, it } from 'vitest';

import {
  CONVERT_FORMATS,
  JPEG_BACKGROUND,
  JPEG_QUALITY,
  WEBP_LOSSY_QUALITY,
  convertedFileName,
  encodeSettings,
  formatOfPath,
  sourceMimeType,
} from './convert';

describe('formatOfPath', () => {
  it('names the format a picture already is, by its extension', () => {
    expect(formatOfPath('/p/a.png')).toBe('png');
    expect(formatOfPath('/p/a.JPG')).toBe('jpeg');
    expect(formatOfPath('/p/a.jpeg')).toBe('jpeg');
    expect(formatOfPath('C:\\p\\a.gif')).toBe('gif');
    expect(formatOfPath('/p/a.webp')).toBe('webp');
  });

  it('gives null for a type it does not convert to, and a name with no extension', () => {
    expect(formatOfPath('/p/a.svg')).toBeNull();
    expect(formatOfPath('/p/a.avif')).toBeNull();
    expect(formatOfPath('/p/README')).toBeNull();
    expect(formatOfPath('/p/.png')).toBeNull();
  });
});

describe('convertedFileName', () => {
  it("is the picture's name with the format's extension", () => {
    expect(convertedFileName('/p/photo.jpg', 'png')).toBe('photo.png');
    expect(convertedFileName('/p/photo.png', 'jpeg')).toBe('photo.jpg');
    expect(convertedFileName('C:\\p\\my.photo.webp', 'gif')).toBe('my.photo.gif');
    expect(convertedFileName('/p/noext', 'webp')).toBe('noext.webp');
  });
});

describe('sourceMimeType', () => {
  it('decodes each type the app opens with its MIME type', () => {
    expect(sourceMimeType('/p/a.svg')).toBe('image/svg+xml');
    expect(sourceMimeType('/p/a.JPEG')).toBe('image/jpeg');
    expect(sourceMimeType('/p/a.ico')).toBe('image/x-icon');
    expect(sourceMimeType('/p/a.unknown')).toBe('');
  });
});

describe('encodeSettings', () => {
  it('saves a JPEG at a high quality, on white (it has no transparency)', () => {
    expect(encodeSettings('/p/a.png', 'jpeg')).toEqual({
      mime: 'image/jpeg',
      quality: JPEG_QUALITY,
      background: JPEG_BACKGROUND,
    });
    expect(JPEG_QUALITY).toBeGreaterThanOrEqual(0.9);
  });

  it('keeps a lossless picture lossless in WebP, and a lossy one lossy', () => {
    for (const p of ['/p/a.png', '/p/a.gif', '/p/a.bmp', '/p/a.ico', '/p/a.svg']) {
      expect(encodeSettings(p, 'webp')).toEqual({ mime: 'image/webp', quality: 1 });
    }
    for (const p of ['/p/a.jpg', '/p/a.webp', '/p/a.avif']) {
      expect(encodeSettings(p, 'webp')).toEqual({
        mime: 'image/webp',
        quality: WEBP_LOSSY_QUALITY,
      });
    }
  });

  it('has nothing to choose for PNG and GIF', () => {
    expect(encodeSettings('/p/a.jpg', 'png')).toEqual({ mime: 'image/png' });
    expect(encodeSettings('/p/a.jpg', 'gif')).toEqual({ mime: 'image/gif' });
  });

  it('covers every format of the menu', () => {
    expect(CONVERT_FORMATS.map((f) => f.format)).toEqual(['png', 'jpeg', 'gif', 'webp']);
  });
});
