// SPDX-License-Identifier: LicenseRef-Tweakable
// Copyright (c) Tweakable - https://tweakable.app/license
//==============================================================================
// Unit tests: File > Print... (electron/print.cjs): the options the print
// dialog starts with, what the page is told once it closed, one dialog at a
// time, and the PDF saved in its place when no printer is installed - against
// a stand-in webContents.
//==============================================================================

import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
/**
 * What the no-printer way is asked: the picture's file, and the PDF's bytes
 * on demand.
 */
interface SavePdfRequest {
  sourcePath: unknown;
  makePdf: () => Promise<Uint8Array>;
}

const { createPrinting, pdfOptions, pdfPageSize, printAnswer, printOptions } =
  require('../../../electron/print.cjs') as {
    createPrinting: (deps?: {
      savePdf?: (request: SavePdfRequest) => Promise<unknown>;
      country?: () => string;
    }) => {
      isBusy: () => boolean;
      print: (webContents: unknown, request: unknown) => Promise<unknown>;
    };
    pdfOptions: (request: unknown, countryCode?: string) => Record<string, unknown>;
    pdfPageSize: (countryCode?: string) => string;
    printAnswer: (success: boolean, failureReason?: string) => unknown;
    printOptions: (request: unknown) => Record<string, unknown>;
  };

/**
 * A stand-in webContents: print() keeps its options and callback, for the
 * test to answer as the dialog would. `printers` = the system's list (null =
 * it cannot be read); printToPDF() keeps its options and gives three bytes.
 */
function fakeContents(printers: unknown[] | null = [{ name: 'a printer' }]) {
  const calls: { options: Record<string, unknown>; done: (ok: boolean, why: string) => void }[] =
    [];
  const pdfs: Record<string, unknown>[] = [];
  return {
    calls,
    pdfs,
    destroyed: false,
    isDestroyed() {
      return this.destroyed;
    },
    print(options: Record<string, unknown>, done: (ok: boolean, why: string) => void) {
      calls.push({ options, done });
    },
    async getPrintersAsync() {
      if (!printers) throw new Error('Failed to enumerate printers');
      return printers;
    },
    async printToPDF(options: Record<string, unknown>) {
      pdfs.push(options);
      return new Uint8Array([37, 80, 68]);
    },
  };
}

describe('printOptions', () => {
  it('shows the dialog, on white paper, turned as asked', () => {
    expect(printOptions({ landscape: true })).toEqual({
      silent: false,
      printBackground: false,
      landscape: true,
    });
    expect(printOptions({}).landscape).toBe(false);
    expect(printOptions(undefined).landscape).toBe(false);
    expect(printOptions({ landscape: 'yes' }).landscape).toBe(false);
  });
});

describe('pdfPageSize + pdfOptions', () => {
  it('picks the usual paper of the country', () => {
    expect(pdfPageSize('US')).toBe('Letter');
    expect(pdfPageSize('ca')).toBe('Letter');
    expect(pdfPageSize('MX')).toBe('Letter');
    expect(pdfPageSize('FR')).toBe('A4');
    expect(pdfPageSize('GB')).toBe('A4');
    expect(pdfPageSize('')).toBe('A4');
    expect(pdfPageSize(undefined)).toBe('A4');
  });

  it('starts as the print dialog would, on that paper', () => {
    expect(pdfOptions({ landscape: true }, 'CA')).toEqual({
      printBackground: false,
      landscape: true,
      pageSize: 'Letter',
    });
    expect(pdfOptions(undefined, 'DE')).toEqual({
      printBackground: false,
      landscape: false,
      pageSize: 'A4',
    });
  });
});

describe('printAnswer', () => {
  it('tells printed, canceled and failed apart', () => {
    expect(printAnswer(true, '')).toEqual({ printed: true });
    // Electron's own words (electron.d.ts, webContents.print).
    expect(printAnswer(false, 'Print job canceled')).toEqual({ canceled: true });
    expect(printAnswer(false, 'Print job failed')).toEqual({ error: 'Print job failed' });
    expect(printAnswer(false, 'Invalid printer settings')).toEqual({
      error: 'Invalid printer settings',
    });
    expect(printAnswer(false, 'failed')).toEqual({ error: 'failed' });
    expect(printAnswer(false)).toEqual({ error: 'failed' });
  });
});

describe('createPrinting', () => {
  it('prints the window with its options and resolves when the dialog closes', async () => {
    const contents = fakeContents();
    const printing = createPrinting();
    const answer = printing.print(contents, { landscape: true });
    expect(contents.calls).toHaveLength(1);
    expect(contents.calls[0].options.landscape).toBe(true);
    contents.calls[0].done(true, '');
    await expect(answer).resolves.toEqual({ printed: true });
  });

  it('opens one dialog at a time, then another once it closed', async () => {
    const contents = fakeContents();
    const printing = createPrinting();
    const first = printing.print(contents, {});
    await expect(printing.print(contents, {})).resolves.toEqual({ canceled: true });
    expect(contents.calls).toHaveLength(1);
    contents.calls[0].done(false, 'Print job canceled');
    await expect(first).resolves.toEqual({ canceled: true });
    const second = printing.print(contents, {});
    expect(contents.calls).toHaveLength(2);
    contents.calls[1].done(false, 'failed');
    await expect(second).resolves.toEqual({ error: 'failed' });
  });

  it('prints no closed window, and tells a throwing print as an error', async () => {
    const printing = createPrinting();
    const closed = fakeContents();
    closed.destroyed = true;
    await expect(printing.print(closed, {})).resolves.toEqual({ canceled: true });
    await expect(printing.print(null, {})).resolves.toEqual({ canceled: true });
    const throwing = {
      isDestroyed: () => false,
      print: () => {
        throw new Error('no printing here');
      },
    };
    await expect(printing.print(throwing, {})).resolves.toEqual({ error: 'no printing here' });
    // Not left busy: the next print goes through.
    const contents = fakeContents();
    void printing.print(contents, {});
    expect(contents.calls).toHaveLength(1);
  });
});

describe('createPrinting with no printer installed', () => {
  /**
   * A printing whose no-printer way keeps what it was asked and answers
   * `answer`.
   */
  function printingWithPdf(answer: unknown = { saved: 'cat.pdf' }) {
    const asked: SavePdfRequest[] = [];
    const printing = createPrinting({
      savePdf: async (request) => {
        asked.push(request);
        return answer;
      },
      country: () => 'CA',
    });
    return { asked, printing };
  }

  it('saves the print sheet as a PDF in place of the dialog', async () => {
    const contents = fakeContents([]);
    const { asked, printing } = printingWithPdf();
    await expect(
      printing.print(contents, { landscape: true, sourcePath: '/pictures/cat.png' }),
    ).resolves.toEqual({ saved: 'cat.pdf' });
    expect(contents.calls).toHaveLength(0);
    expect(asked).toHaveLength(1);
    expect(asked[0].sourcePath).toBe('/pictures/cat.png');
    // The PDF is made only once the user picked where it goes.
    expect(contents.pdfs).toHaveLength(0);
    expect([...(await asked[0].makePdf())]).toEqual([37, 80, 68]);
    expect(contents.pdfs).toEqual([
      { printBackground: false, landscape: true, pageSize: 'Letter' },
    ]);
  });

  it('takes a list that cannot be read for no printer', async () => {
    const contents = fakeContents(null);
    const { asked, printing } = printingWithPdf({ canceled: true });
    await expect(printing.print(contents, {})).resolves.toEqual({ canceled: true });
    expect(asked).toHaveLength(1);
    expect(contents.calls).toHaveLength(0);
  });

  it('keeps the print dialog when a printer is listed', async () => {
    const contents = fakeContents();
    const { asked, printing } = printingWithPdf();
    const answer = printing.print(contents, { landscape: false });
    await expect.poll(() => contents.calls.length).toBe(1);
    expect(printing.isBusy()).toBe(true);
    contents.calls[0].done(true, '');
    await expect(answer).resolves.toEqual({ printed: true });
    expect(asked).toHaveLength(0);
    expect(printing.isBusy()).toBe(false);
  });

  it('is busy while the PDF is asked, and tells a failing save as an error', async () => {
    const contents = fakeContents([]);
    let busyInside = false;
    const printing = createPrinting({
      savePdf: async () => {
        busyInside = printing.isBusy();
        throw new Error('disk full');
      },
    });
    await expect(printing.print(contents, {})).resolves.toEqual({ error: 'disk full' });
    expect(busyInside).toBe(true);
    expect(printing.isBusy()).toBe(false);
  });
});
