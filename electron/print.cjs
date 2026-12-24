// SPDX-License-Identifier: LicenseRef-Tweakable
// Copyright (c) Tweakable - https://tweakable.app/license
//==============================================================================
// electron/print.cjs - File > Print...: the main-process side of printing the
// picture on screen.
//
// The viewer window prints ITSELF (webContents.print, the system's print
// dialog): the dialog then belongs to that window, so it comes over a full
// screen picture instead of behind it. What gets printed is the page's print
// sheet (src/routes/+page.svelte: in print, only the picture, fitted to the
// paper); this file only asks for the dialog and tells the page how it ended.
//
// With NO printer installed the system has no print dialog to show (Electron
// only fails: "No printers available on the network" on macOS, "Failed to
// enumerate printers" on Linux), so there is no "Save as PDF" either: the same
// print sheet is then saved as a PDF, through a save dialog that says why it
// opened. Windows always lists "Microsoft Print to PDF", so it keeps the
// print dialog.
//
// Electron-free: it is given the window's webContents (unit-tested in
// src/lib/electron/print.test.ts with a stand-in).
//==============================================================================

'use strict';

/**
 * The options the print dialog starts with: the paper turned to the
 * picture's shape (`landscape` for a wide one - the user can still change it
 * in the dialog), no background (white paper), and no header or footer (no
 * date, title or address on the page).
 */
function printOptions(request) {
  return {
    silent: false,
    printBackground: false,
    landscape: request?.landscape === true,
  };
}

/**
 * The countries whose usual paper is US Letter (Unicode CLDR's paper size
 * data); everywhere else it is A4.
 */
const LETTER_COUNTRIES = new Set([
  'BZ',
  'CA',
  'CL',
  'CO',
  'CR',
  'GT',
  'MX',
  'NI',
  'PA',
  'PH',
  'PR',
  'SV',
  'US',
  'VE',
]);

/**
 * The paper of a PDF saved in place of a print: the usual one of the
 * system's country (`countryCode`: two letters, as app.getLocaleCountryCode
 * gives it; unknown = A4).
 */
function pdfPageSize(countryCode) {
  return LETTER_COUNTRIES.has(String(countryCode ?? '').toUpperCase()) ? 'Letter' : 'A4';
}

/**
 * The options of the PDF saved when no printer is installed: what the print
 * dialog would start with (printOptions), on the country's usual paper.
 */
function pdfOptions(request, countryCode) {
  return {
    printBackground: false,
    landscape: request?.landscape === true,
    pageSize: pdfPageSize(countryCode),
  };
}

/**
 * True when the system lists at least one printer. A list that cannot be
 * read counts as none: the print dialog would fail the same way.
 */
async function hasPrinter(webContents) {
  try {
    return (await webContents.getPrintersAsync()).length > 0;
  } catch {
    return false;
  }
}

/**
 * What the page is told once webContents.print called back: { printed: true }
 * (sent to the printer), { canceled: true } (the user canceled the dialog)
 * or { error } (Electron's reason).
 */
function printAnswer(success, failureReason) {
  if (success) return { printed: true };
  // Electron says "Print job canceled" (its other reasons: "Print job
  // failed", "Invalid printer settings").
  if (/cancel/i.test(String(failureReason ?? ''))) return { canceled: true };
  return { error: String(failureReason || 'failed') };
}

/**
 * The printing of one window: print(webContents, request) shows the print
 * dialog and resolves to printAnswer's answer. One at a time: asked again while
 * the dialog is open, it resolves to { canceled: true } at once; isBusy() is
 * true meanwhile (the page waits on the dialog: it is not hung).
 *
 * `savePdf({ sourcePath, makePdf })`, when given, is the no-printer way: asked
 * when the system lists no printer, it saves the PDF `makePdf()` resolves to
 * (the print sheet, pdfOptions) and resolves to what the page is told -
 * { saved: <file name> }, { canceled: true } or { error }. `country()` = the
 * system's country code, for the PDF's paper.
 */
function createPrinting({ savePdf, country } = {}) {
  let printing = false;

  /**
   * The system's print dialog on `webContents`.
   */
  function printWithDialog(webContents, request) {
    return new Promise((resolve) => {
      try {
        webContents.print(printOptions(request), (success, failureReason) =>
          resolve(printAnswer(success, failureReason)),
        );
      } catch (err) {
        resolve({ error: String(err?.message || err) });
      }
    });
  }

  return {
    isBusy: () => printing,
    async print(webContents, request) {
      if (printing || !webContents || webContents.isDestroyed()) return { canceled: true };
      printing = true;
      try {
        if (savePdf && !(await hasPrinter(webContents))) {
          return await savePdf({
            sourcePath: request?.sourcePath,
            makePdf: () => webContents.printToPDF(pdfOptions(request, country?.())),
          });
        }
        return await printWithDialog(webContents, request);
      } catch (err) {
        return { error: String(err?.message || err) };
      } finally {
        printing = false;
      }
    },
  };
}

module.exports = { createPrinting, pdfOptions, pdfPageSize, printAnswer, printOptions };
