// SPDX-License-Identifier: LicenseRef-Tweakable
// Copyright (c) Tweakable - https://tweakable.app/license
//==============================================================================
// Unit tests: the images of the open picture's folder and their order
// (electron/folder.cjs: the Sort menu, previous / next).
//==============================================================================

import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { normalizeSort, sortEntries, folderNeighbors } = require('../../../electron/folder.cjs') as {
  normalizeSort: (v: unknown) => { by: string; descending: boolean };
  sortEntries: (
    e: { name: string; mtimeMs?: number; size?: number }[],
    s: unknown,
  ) => { name: string }[];
  folderNeighbors: (
    p: string,
    ext: string[],
    s: unknown,
  ) => Promise<{ prev: string | null; next: string | null; index: number; count: number }>;
};

const names = (e: { name: string }[]) => e.map((x) => x.name);

describe('normalizeSort', () => {
  it('keeps a known order, else by name ascending', () => {
    expect(normalizeSort({ by: 'size', descending: true })).toEqual({
      by: 'size',
      descending: true,
    });
    expect(normalizeSort({ by: 'colour' })).toEqual({ by: 'name', descending: false });
    expect(normalizeSort(null)).toEqual({ by: 'name', descending: false });
    expect(normalizeSort({ by: 'name', descending: 'yes' })).toEqual({
      by: 'name',
      descending: false,
    });
  });
});

describe('sortEntries', () => {
  const entries = () => [
    { name: 'img10.png', mtimeMs: 1, size: 30 },
    { name: 'IMG2.jpg', mtimeMs: 3, size: 10 },
    { name: 'img1.png', mtimeMs: 2, size: 20 },
    { name: 'beach.gif', mtimeMs: 2, size: 20 },
  ];

  it("by name: natural order, case ignored (a file manager's default)", () => {
    expect(names(sortEntries(entries(), { by: 'name' }))).toEqual([
      'beach.gif',
      'img1.png',
      'IMG2.jpg',
      'img10.png',
    ]);
    expect(names(sortEntries(entries(), { by: 'name', descending: true }))).toEqual([
      'img10.png',
      'IMG2.jpg',
      'img1.png',
      'beach.gif',
    ]);
  });

  it('by date modified, size or type; a tie goes by name', () => {
    expect(names(sortEntries(entries(), { by: 'modified' }))).toEqual([
      'img10.png',
      'beach.gif',
      'img1.png',
      'IMG2.jpg',
    ]);
    expect(names(sortEntries(entries(), { by: 'size' }))).toEqual([
      'IMG2.jpg',
      'beach.gif',
      'img1.png',
      'img10.png',
    ]);
    expect(names(sortEntries(entries(), { by: 'type' }))).toEqual([
      'beach.gif',
      'IMG2.jpg',
      'img1.png',
      'img10.png',
    ]);
  });
});

describe('folderNeighbors', () => {
  let dir = '';
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'viewer-folder-'));
    for (const n of ['a1.png', 'a2.jpg', 'a10.png', 'notes.txt', '.hidden.png', 'odd.xyz']) {
      fs.writeFileSync(path.join(dir, n), n);
    }
    fs.mkdirSync(path.join(dir, 'sub.png'));
  });
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
  const ext = ['png', 'jpg'];

  it('goes through the declared images, not folders, hidden or other files', async () => {
    expect(await folderNeighbors(path.join(dir, 'a2.jpg'), ext, null)).toEqual({
      prev: path.join(dir, 'a1.png'),
      next: path.join(dir, 'a10.png'),
      index: 1,
      count: 3,
    });
  });

  it('stops at the ends', async () => {
    const first = await folderNeighbors(path.join(dir, 'a1.png'), ext, null);
    expect([first.prev, first.index]).toEqual([null, 0]);
    const last = await folderNeighbors(path.join(dir, 'a10.png'), ext, null);
    expect([last.next, last.index]).toEqual([null, 2]);
  });

  it('follows the sort', async () => {
    const r = await folderNeighbors(path.join(dir, 'a1.png'), ext, {
      by: 'name',
      descending: true,
    });
    expect([r.prev, r.next]).toEqual([path.join(dir, 'a2.jpg'), null]);
  });

  it('counts the picture on screen whatever its extension', async () => {
    const r = await folderNeighbors(path.join(dir, 'odd.xyz'), ext, null);
    expect(r.count).toBe(4);
    expect(r.prev).toBe(path.join(dir, 'a10.png'));
  });
});
