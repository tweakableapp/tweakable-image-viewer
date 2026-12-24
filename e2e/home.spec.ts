// SPDX-License-Identifier: LicenseRef-Tweakable
// Copyright (c) Tweakable - https://tweakable.app/license
//==============================================================================
// END-TO-END tests - a real browser driving the running app (front-end + its
// own Node backend). Run with `npm run test:e2e` (after a one-time
// `npx playwright install chromium`).
//
// A plain browser has no preload, so each test stands in for it with a tiny
// window.tweakable: onOpenFiles hands the page a file, viewer.imageUrl answers
// a same-origin URL this test serves (page.route) instead of the main
// process's twk-image: protocol, and the rest of viewer records what the page
// asks of the window (window.e2eViewer). The decoding, sizing, zooming and
// dragging are the page's real ones.
//==============================================================================

import { expect, test, type Page } from '@playwright/test';

/**
 * An SVG image of this size (its own width / height), as served bytes.
 */
function svgImage(width: number, height: number): string {
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">` +
    `<rect width="100%" height="100%" fill="#3a7"/></svg>`
  );
}

/**
 * Stand in for the preload: open `filePath` with the app, its image served at
 * /e2e-images/<name> with these bytes.
 */
async function openWithApp(page: Page, filePath: string, body: string, contentType: string) {
  await page.route('**/e2e-images/**', (route) =>
    route.fulfill({ status: 200, contentType, body }),
  );
  await installBridge(page, filePath);
  await page.goto('/');
}

/**
 * Stand in for the preload's viewer bridge, with `filePath` opened with the
 * app ('' = none). Call before page.goto.
 */
async function installBridge(page: Page, filePath: string) {
  await page.addInitScript((p: string) => {
    const w = window as any;
    // What the page asked of the window, and the main process's side: full
    // screen on / off, "clear the image" (the window is about to hide).
    const rec = {
      shown: 0,
      closed: 0,
      cleared: 0,
      picked: 0,
      toggled: 0,
      setFullScreen: (_on: boolean) => {},
      clear: () => {},
      // Start at login, as the core answers it, and the requests the page
      // made; the tray's Settings item.
      startAtLogin: 'on',
      startAtLoginAsked: [] as string[],
      showSettings: () => {},
      // The background color the main process keeps.
      background: '#141414',
      // Open a file with the app, as the main process does.
      openFiles: (_paths: string[]) => {},
      // The Sort menu's order, as the main process keeps it.
      sort: { by: 'name', descending: false },
      // Convert: what the page asked to save, and whether the user cancels
      // the save dialog.
      saved: [] as { sourcePath: string; fileName: string; extension: string; bytes: Uint8Array }[],
      cancelSave: false,
      // The files saved, by path: the page opens them next.
      files: new Map<string, Uint8Array>(),
      // File > Save as...: the pictures a copy was asked of.
      copied: [] as string[],
      // File > Print...: each print asked (the paper's orientation, the
      // print sheet's picture once decoded - '' = none - and the picture's
      // file), the main process's answer, and holding the dialog open until
      // releasePrint().
      printed: [] as { landscape: boolean; sheet: string; source: string }[],
      printAnswer: { printed: true } as Record<string, unknown>,
      holdPrint: false,
      releasePrint: () => {},
      // Annotate: saved over the picture, whether annotations wait to be
      // saved (as the page told the main process), and the main process's
      // "closing: discard them first?".
      savedOver: [] as { sourcePath: string; extension: string; bytes: Uint8Array }[],
      unsaved: false,
      confirmDiscard: () => {},
      // What the Esc key does, as the main process keeps it.
      escape: 'close',
      // Is the window open (shown)? The main process's answer. And whether the
      // page last asked to keep it as it is (a picture was in it).
      open: false,
      kept: false,
    };
    w.e2eViewer = rec;
    w.tweakable = {
      platform: 'linux',
      startAtLogin: async (action: string) => {
        rec.startAtLoginAsked.push(action);
        if (action === 'on' || action === 'off') rec.startAtLogin = action;
        return { state: rec.startAtLogin };
      },
      onShowSettings: (cb: () => void) => {
        rec.showSettings = cb;
        return () => {};
      },
      onOpenFiles: (cb: (paths: string[]) => void) => {
        rec.openFiles = cb;
        if (p) setTimeout(() => cb([p]), 0);
        return () => {};
      },
      viewer: {
        imageUrl: async (path: string) =>
          rec.files.has(path)
            ? URL.createObjectURL(new Blob([rec.files.get(path) as Uint8Array<ArrayBuffer>]))
            : `/e2e-images/${encodeURIComponent(path.split('/').pop() ?? '')}`,
        shown: (keep: boolean) => {
          rec.shown++;
          rec.kept = keep;
        },
        close: () => rec.closed++,
        cleared: () => rec.cleared++,
        onClear: (cb: () => void) => {
          rec.clear = cb;
          return () => {};
        },
        isFullScreen: async () => false,
        onFullScreen: (cb: (full: boolean) => void) => {
          rec.setFullScreen = cb;
          return () => {};
        },
        toggleFullScreen: () => rec.toggled++,
        // A stand-in folder: /pictures/a.svg, b.svg, c.svg, by name.
        neighbors: async (path: string) => {
          const list = ['/pictures/a.svg', '/pictures/b.svg', '/pictures/c.svg'];
          if (rec.sort.descending) list.reverse();
          const i = list.indexOf(path);
          return { prev: list[i - 1] ?? null, next: list[i + 1] ?? null, index: i, count: 3 };
        },
        getSort: async () => rec.sort,
        setSort: async (v: { by: string; descending: boolean }) => (rec.sort = v),
        onSort: () => () => {},
        getBackground: async () => rec.background,
        setBackground: async (c: string) => (rec.background = c),
        onBackground: () => () => {},
        pickImage: async () => {
          rec.picked++;
          return false;
        },
        // The picture's file = the bytes this test serves for it.
        imageBytes: async (path: string) => {
          if (rec.files.has(path)) return rec.files.get(path);
          const r = await fetch(`/e2e-images/${encodeURIComponent(path.split('/').pop() ?? '')}`);
          return r.ok ? new Uint8Array(await r.arrayBuffer()) : null;
        },
        saveOver: async (req: any) => {
          rec.savedOver.push(req);
          rec.files.set(req.sourcePath, req.bytes);
          return { path: req.sourcePath };
        },
        setAnnotationsUnsaved: (v: boolean) => (rec.unsaved = v),
        isOpen: async () => rec.open,
        fileSize: async () => 2_516_582,
        getEscape: async () => rec.escape,
        setEscape: async (mode: string) => (rec.escape = mode),
        onEscape: () => () => {},
        onConfirmDiscard: (cb: () => void) => {
          rec.confirmDiscard = cb;
          return () => {};
        },
        saveConverted: async (req: any) => {
          if (rec.cancelSave) return { canceled: true };
          rec.saved.push(req);
          rec.files.set(`/pictures/${req.fileName}`, req.bytes);
          return { path: `/pictures/${req.fileName}` };
        },
        print: async (req: { landscape: boolean; sourcePath: string }) => {
          const img = document.querySelector<HTMLImageElement>('.print-sheet img');
          const ready = !!img && img.complete && img.naturalWidth > 0;
          rec.printed.push({
            landscape: req.landscape,
            sheet: ready ? img.alt : '',
            source: req.sourcePath,
          });
          if (rec.holdPrint) await new Promise<void>((r) => (rec.releasePrint = r));
          return rec.printAnswer;
        },
        // The copy: "<name> copy.<ext>" beside it (served by the test's
        // route, as its other pictures).
        saveCopy: async (sourcePath: string) => {
          if (rec.cancelSave) return { canceled: true };
          rec.copied.push(sourcePath);
          return { path: sourcePath.replace(/(\.[^./]+)$/, ' copy$1') };
        },
      },
    };
  }, filePath);
}

/**
 * A counter the page bumped on the stand-in viewer bridge.
 */
function viewerCount(page: Page, what: 'shown' | 'closed' | 'cleared' | 'picked' | 'toggled') {
  return page.evaluate((w) => (window as any).e2eViewer[w] as number, what);
}

test('offers to open an image when none is open', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Open an image...' })).toBeVisible();
});

test('shows a small image at its real size, never scaled up', async ({ page }) => {
  await openWithApp(page, '/pictures/small.svg', svgImage(200, 100), 'image/svg+xml');
  const img = page.getByRole('img', { name: 'small.svg' });
  await expect(img).toBeVisible();
  const box = await img.boundingBox();
  expect(box?.width).toBeCloseTo(200, 0);
  expect(box?.height).toBeCloseTo(100, 0);
});

test('scales a big image down so all of it is visible', async ({ page }) => {
  await openWithApp(page, '/pictures/big.svg', svgImage(4000, 3000), 'image/svg+xml');
  const img = page.getByRole('img', { name: 'big.svg' });
  await expect(img).toBeVisible();
  const area = await page.locator('main.viewer').boundingBox();
  const box = await img.boundingBox();
  if (!area || !box) throw new Error('no layout');
  // The height decides here (4:3 in a wider area): it fills it, and the width
  // keeps the image's shape.
  expect(box.height).toBeCloseTo(area.height, 0);
  expect(box.width).toBeCloseTo((area.height * 4000) / 3000, 0);
  expect(box.width).toBeLessThanOrEqual(area.width);
});

test('names a file it cannot show', async ({ page }) => {
  await openWithApp(page, '/pictures/broken.jpg', 'not an image', 'image/jpeg');
  await expect(page.getByRole('alert')).toContainText(
    'This file cannot be shown as an image: broken.jpg.',
  );
});

// Settings > Open with: the file types the app declares (its manifest, through
// the main process's window.tweakable.info) and a request pre-filled in the
// Assistant.
test('Settings > Open with lists the declared file types and pre-fills a request', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const w = window as any;
    w.__summoned = [];
    w.tweakable = {
      platform: 'linux',
      info: async () => ({ name: 'Tweakable Image Viewer', fileExtensions: ['jpg', 'png'] }),
      assistant: { summon: async (text?: string) => w.__summoned.push(text ?? '') },
    };
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  await dialog.getByRole('button', { name: 'Open with', exact: true }).click();
  await expect(dialog.getByRole('listitem')).toHaveText(['.jpg', '.png']);
  // The OS's own wording (here Linux), for any file and for making the app the
  // default.
  await expect(dialog).toContainText('Open With > Other Application > this app.');
  await expect(dialog).toContainText('Remember application association');

  await dialog.getByRole('button', { name: 'Ask the Assistant for a new file type' }).click();
  await expect(dialog).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).__summoned)).toEqual([
    'Make this app open these files from my file manager: ',
  ]);
});

test('asks for the window once the image is painted', async ({ page }) => {
  await openWithApp(page, '/pictures/small.svg', svgImage(200, 100), 'image/svg+xml');
  await expect(page.getByRole('img', { name: 'small.svg' })).toBeVisible();
  await expect.poll(() => viewerCount(page, 'shown')).toBe(1);
});

test('a late answer to "full screen?" never undoes the full screen of an opened image', async ({
  page,
}) => {
  await page.route('**/e2e-images/**', (route) =>
    route.fulfill({ status: 200, contentType: 'image/svg+xml', body: svgImage(200, 100) }),
  );
  await installBridge(page, '/pictures/small.svg');
  // The main process answers the page's first question after the image is
  // shown: "not full screen" (the window was still hidden when asked).
  await page.addInitScript(() => {
    (window as any).tweakable.viewer.isFullScreen = () =>
      new Promise((resolve) => setTimeout(() => resolve(false), 400));
  });
  await page.goto('/');
  await expect(page.getByRole('img', { name: 'small.svg' })).toBeVisible();
  await expect(page.locator('html')).toHaveClass(/viewer-full-screen/);
  await page.waitForTimeout(600);
  await expect(page.locator('html')).toHaveClass(/viewer-full-screen/);
});

test('full screen: only the picture, ESC hides it, cleared first', async ({ page }) => {
  await openWithApp(page, '/pictures/small.svg', svgImage(200, 100), 'image/svg+xml');
  const img = page.getByRole('img', { name: 'small.svg' });
  await expect(img).toBeVisible();
  // The page draws for the full screen window before it is shown: the titlebar
  // out of the way, no ring around the window.
  const titlebar = page.locator('header.tb');
  await expect(titlebar).toBeHidden();
  await expect(page.locator('html')).toHaveClass(/viewer-full-screen/);

  // The window manager refused full screen (the main process says so): the
  // titlebar is back, and ESC still closes the picture.
  await page.evaluate(() => (window as any).e2eViewer.setFullScreen(false));
  await expect(titlebar).toBeVisible();
  await expect(page.locator('html')).not.toHaveClass(/viewer-full-screen/);
  await page.keyboard.press('Escape');
  await expect.poll(() => viewerCount(page, 'closed')).toBe(1);

  // The main process asks the page to clear the image before it hides the
  // window: nothing left on screen in full screen, not even the hint.
  await page.evaluate(() => (window as any).e2eViewer.setFullScreen(true));
  await page.evaluate(() => (window as any).e2eViewer.clear());
  await expect(img).toHaveCount(0);
  await expect.poll(() => viewerCount(page, 'cleared')).toBe(1);
  await expect(page.getByRole('button', { name: 'Open an image...' })).toHaveCount(0);

  // A regular window with no picture: the hint, and ESC closes it too.
  await page.evaluate(() => (window as any).e2eViewer.setFullScreen(false));
  await expect(page.getByRole('button', { name: 'Open an image...' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect.poll(() => viewerCount(page, 'closed')).toBe(2);
});

test('full screen: the titlebar shows near the top edge, and leaves with the pointer', async ({
  page,
}) => {
  await openWithApp(page, '/pictures/small.svg', svgImage(200, 100), 'image/svg+xml');
  await expect(page.getByRole('img', { name: 'small.svg' })).toBeVisible();
  const titlebar = page.locator('header.tb');
  await expect(titlebar).toBeHidden();

  await page.mouse.move(400, 300);
  await expect(titlebar).toBeHidden();
  await page.mouse.move(400, 8);
  await expect(titlebar).toBeVisible();
  // The Assistant and Settings buttons are in it (the picture's name is in
  // the bottom bar, shown with it).
  await expect(page.locator('footer.info-bar')).toContainText('small.svg');
  await expect(titlebar.getByRole('button', { name: 'Assistant' })).toBeVisible();
  await expect(titlebar.getByRole('button', { name: 'Settings', exact: true })).toBeVisible();
  // Its maximize button goes back to a regular window.
  await titlebar.getByRole('button', { name: 'Leave full screen' }).click();
  expect(await viewerCount(page, 'toggled')).toBe(1);

  await page.mouse.move(400, 300);
  await expect(titlebar).toBeHidden();
});

test('File > Open..., Ctrl+O and the empty window all ask for the file picker', async ({
  page,
}) => {
  await installBridge(page, '');
  await page.goto('/');
  await page.getByRole('button', { name: 'Open an image...' }).click();
  await expect.poll(() => viewerCount(page, 'picked')).toBe(1);

  await page.getByRole('button', { name: 'File' }).click();
  const open = page.getByRole('menuitem', { name: 'Open...' });
  await expect(open).toBeVisible();
  await expect(open).toContainText('Ctrl+O');
  // The keyboard is in the menu at once.
  await expect(open).toBeFocused();
  // The list is out of the titlebar's drag region: in a regular window, a
  // click on an action would move the window instead (it did nothing).
  const region = await page
    .getByRole('menu', { name: 'File' })
    .evaluate((el) => getComputedStyle(el).getPropertyValue('app-region'));
  expect(region).toBe('no-drag');
  await page.keyboard.press('Enter');
  await expect(open).toBeHidden();
  await expect.poll(() => viewerCount(page, 'picked')).toBe(2);

  await page.keyboard.press('Control+o');
  await expect.poll(() => viewerCount(page, 'picked')).toBe(3);
});

test('File > Save as... saves a copy and opens it, File > Close closes the window', async ({
  page,
}) => {
  const copied = () => page.evaluate(() => (window as any).e2eViewer.copied as string[]);
  // No picture: nothing to save, Close is there.
  await installBridge(page, '');
  await page.goto('/');
  await page.getByRole('button', { name: 'File' }).click();
  await expect(page.getByRole('menuitem', { name: 'Save as...' })).toBeDisabled();
  await expect(page.getByRole('menuitem', { name: 'Close' })).toBeEnabled();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+Shift+s');
  expect(await copied()).toEqual([]);

  await openFolderPicture(page);
  await page.getByRole('button', { name: 'File' }).click();
  const saveAs = page.getByRole('menuitem', { name: 'Save as...' });
  await expect(saveAs).toContainText('Ctrl+Shift+S');
  await saveAs.click();
  await expect.poll(copied).toEqual(['/pictures/b.svg']);
  // The copy is the picture on screen now, the window as it was.
  await expect(page.locator('.zoom-note')).toHaveText('Saved: b copy.svg');
  await expect(page.getByRole('img', { name: 'b copy.svg' })).toBeVisible();
  expect(await viewerCount(page, 'shown')).toBe(1);
  // The key, on the copy now.
  await page.keyboard.press('Control+Shift+s');
  await expect.poll(copied).toEqual(['/pictures/b.svg', '/pictures/b copy.svg']);
  // A canceled dialog: nothing said, the picture stays.
  await page.evaluate(() => ((window as any).e2eViewer.cancelSave = true));
  await page.keyboard.press('Control+Shift+s');
  await expect(page.locator('[role="alert"]')).toHaveCount(0);
  await expect(page.getByRole('img', { name: 'b copy copy.svg' })).toBeVisible();

  // Close: the window closes (the main process hides it, as its close button).
  expect(await viewerCount(page, 'closed')).toBe(0);
  await page.getByRole('button', { name: 'File' }).click();
  const close = page.getByRole('menuitem', { name: 'Close' });
  await expect(close).toContainText('Ctrl+W');
  await close.click();
  await expect.poll(() => viewerCount(page, 'closed')).toBe(1);
});

test('File > Print... prints the picture alone, fitted to the paper', async ({ page }) => {
  const printed = () =>
    page.evaluate(
      () =>
        (window as any).e2eViewer.printed as {
          landscape: boolean;
          sheet: string;
          source: string;
        }[],
    );
  // No picture: nothing to print.
  await installBridge(page, '');
  await page.goto('/');
  await page.getByRole('button', { name: 'File' }).click();
  await expect(page.getByRole('menuitem', { name: 'Print...' })).toBeDisabled();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+p');
  expect(await printed()).toEqual([]);

  // b.svg is 200 x 100: the paper starts in landscape, the sheet's picture
  // is decoded before the dialog.
  await openFolderPicture(page);
  await page.getByRole('button', { name: 'File' }).click();
  const print = page.getByRole('menuitem', { name: 'Print...' });
  await expect(print).toContainText('Ctrl+P');
  await print.click();
  await expect
    .poll(printed)
    .toEqual([{ landscape: true, sheet: 'b.svg', source: '/pictures/b.svg' }]);
  await expect(page.locator('.zoom-note')).toHaveText('Sent to the printer: b.svg');
  // The sheet is gone once the dialog closed.
  await expect(page.locator('.print-sheet')).toHaveCount(0);

  // While the dialog is open: on paper, only the sheet's picture, filling the
  // page; on screen the picture as it was. Not twice at once.
  await page.evaluate(() => ((window as any).e2eViewer.holdPrint = true));
  await page.keyboard.press('Control+p');
  await expect.poll(async () => (await printed()).length).toBe(2);
  await page.keyboard.press('Control+p');
  await page.emulateMedia({ media: 'print' });
  const sheet = page.locator('.print-sheet img');
  await expect(sheet).toBeVisible();
  await expect(page.locator('main.viewer')).toBeHidden();
  await expect(page.locator('header.tb')).toBeHidden();
  const box = await sheet.boundingBox();
  const size = page.viewportSize();
  expect(box?.width).toBeCloseTo(size?.width ?? 0, 0);
  expect(box?.height).toBeCloseTo(size?.height ?? 0, 0);
  await page.emulateMedia({ media: 'screen' });
  await expect(sheet).toBeHidden();
  await expect(page.getByRole('img', { name: 'b.svg' })).toBeVisible();
  await page.evaluate(() => {
    const rec = (window as any).e2eViewer;
    rec.holdPrint = false;
    rec.printAnswer = { canceled: true };
    rec.releasePrint();
  });
  await expect(page.locator('.print-sheet')).toHaveCount(0);
  expect(await printed()).toHaveLength(2);
  // Canceled: nothing said.
  await expect(page.locator('[role="alert"]')).toHaveCount(0);

  // A failed print says so.
  await page.evaluate(() => ((window as any).e2eViewer.printAnswer = { error: 'failed' }));
  await page.keyboard.press('Control+p');
  await expect(page.getByRole('alert')).toContainText('The image could not be printed.');

  // No printer installed: the main process saved a PDF instead, and says so.
  // The failure's message is gone with the new try.
  await page.evaluate(() => ((window as any).e2eViewer.printAnswer = { saved: 'b.pdf' }));
  await page.keyboard.press('Control+p');
  await expect(page.locator('.zoom-note')).toHaveText('Saved as a PDF: b.pdf');
  await expect(page.locator('[role="alert"]')).toHaveCount(0);

  // While annotating, Print waits.
  await page.getByRole('button', { name: 'Annotate' }).click();
  await expect(page.getByRole('toolbar', { name: 'Annotate' })).toBeVisible();
  await page.getByRole('button', { name: 'File' }).click();
  await expect(page.getByRole('menuitem', { name: 'Print...' })).toBeDisabled();
});

test('ESC closes an open menu, not the picture', async ({ page }) => {
  await openWithApp(page, '/pictures/small.svg', svgImage(200, 100), 'image/svg+xml');
  await expect(page.getByRole('img', { name: 'small.svg' })).toBeVisible();
  await page.mouse.move(400, 8);
  await page.getByRole('button', { name: 'File' }).click();
  const open = page.getByRole('menuitem', { name: 'Open...' });
  await expect(open).toBeVisible();
  // The bar stays while its menu is open, wherever the pointer goes.
  await page.mouse.move(700, 500);
  await expect(page.locator('header.tb')).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(open).toBeHidden();
  expect(await viewerCount(page, 'closed')).toBe(0);
  await page.keyboard.press('Escape');
  await expect.poll(() => viewerCount(page, 'closed')).toBe(1);
});

test('the wheel zooms the picture around the pointer; the titlebar says and resets it', async ({
  page,
}) => {
  await openWithApp(page, '/pictures/small.svg', svgImage(400, 200), 'image/svg+xml');
  const img = page.getByRole('img', { name: 'small.svg' });
  await expect(img).toBeVisible();
  const area = await page.locator('main.viewer').boundingBox();
  const before = await img.boundingBox();
  if (!area || !before) throw new Error('no layout');
  expect(before.width).toBeCloseTo(400, 0);
  const cx = area.x + area.width / 2;
  const cy = area.y + area.height / 2;

  // One notch: 10% bigger. A picture smaller than the window stays centered,
  // wherever the pointer is.
  await page.mouse.move(before.x + 100, before.y + 50);
  await page.mouse.wheel(0, -100);
  await expect.poll(async () => (await img.boundingBox())?.width).toBeCloseTo(440, 0);
  const small = await img.boundingBox();
  if (!small) throw new Error('no layout');
  expect(small.x + small.width / 2).toBeCloseTo(cx, 0);
  await expect(page.locator('.zoom-note')).toHaveText('110%');

  // The titlebar's control shows the picture's zoom, zooms it, and goes back.
  await page.mouse.move(cx, 8);
  const titlebar = page.locator('header.tb');
  await expect(titlebar.getByRole('button', { name: 'Reset zoom' })).toHaveText('110%');
  await titlebar.getByRole('button', { name: 'Zoom in' }).click();
  await expect.poll(async () => (await img.boundingBox())?.width).toBeCloseTo(550, 0);
  await titlebar.getByRole('button', { name: 'Reset zoom' }).click();
  await expect.poll(async () => (await img.boundingBox())?.width).toBeCloseTo(400, 0);
  expect((await img.boundingBox())?.x).toBeCloseTo(before.x, 0);

  // Bigger than the window: the point of the picture under the pointer stays
  // under it. Ctrl + wheel (a touchpad pinch) zooms the picture too.
  await page.mouse.move(cx, cy);
  await page.keyboard.down('Control');
  for (let i = 0; i < 16; i++) await page.mouse.wheel(0, -100);
  await expect
    .poll(async () => (await img.boundingBox())?.height ?? 0)
    .toBeGreaterThan(area.height);
  const px = cx + 200;
  const py = cy + 100;
  await page.mouse.move(px, py);
  const big = await img.boundingBox();
  if (!big) throw new Error('no layout');
  await page.mouse.wheel(0, -100);
  await page.keyboard.up('Control');
  await expect.poll(async () => (await img.boundingBox())?.width).toBeCloseTo(big.width * 1.1, 0);
  const bigger = await img.boundingBox();
  if (!bigger) throw new Error('no layout');
  expect((px - bigger.x) / bigger.width).toBeCloseTo((px - big.x) / big.width, 3);
  expect((py - bigger.y) / bigger.height).toBeCloseTo((py - big.y) / big.height, 3);
});

test('a picture bigger than the window is moved by dragging, up to its edges', async ({ page }) => {
  await openWithApp(page, '/pictures/small.svg', svgImage(400, 200), 'image/svg+xml');
  const img = page.getByRole('img', { name: 'small.svg' });
  await expect(img).toBeVisible();
  const area = await page.locator('main.viewer').boundingBox();
  if (!area) throw new Error('no layout');
  const cx = area.x + area.width / 2;
  const cy = area.y + area.height / 2;
  // Zoomed in until it is much wider than the window.
  await page.mouse.move(cx, cy);
  for (let i = 0; i < 20; i++) await page.mouse.wheel(0, -100);
  await expect.poll(async () => (await img.boundingBox())?.width ?? 0).toBeGreaterThan(area.width);
  const start = await img.boundingBox();
  if (!start) throw new Error('no layout');

  await page.mouse.down();
  await page.mouse.move(cx + 120, cy + 40, { steps: 4 });
  await page.mouse.up();
  const moved = await img.boundingBox();
  expect(moved?.x).toBeCloseTo(start.x + 120, 0);

  // Dragged far to the right: it stops when its left edge meets the window's.
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + 5000, cy, { steps: 4 });
  await page.mouse.up();
  const edge = await img.boundingBox();
  expect(edge?.x).toBeCloseTo(area.x, 0);
});

test('a picture is moved by dragging when the moves come as another pointer', async ({ page }) => {
  await openWithApp(page, '/pictures/small.svg', svgImage(400, 200), 'image/svg+xml');
  const img = page.getByRole('img', { name: 'small.svg' });
  await expect(img).toBeVisible();
  const area = await page.locator('main.viewer').boundingBox();
  if (!area) throw new Error('no layout');
  const cx = area.x + area.width / 2;
  const cy = area.y + area.height / 2;
  await page.mouse.move(cx, cy);
  for (let i = 0; i < 20; i++) await page.mouse.wheel(0, -100);
  await expect.poll(async () => (await img.boundingBox())?.width ?? 0).toBeGreaterThan(area.width);
  const start = await img.boundingBox();
  if (!start) throw new Error('no layout');

  await dragAsTwoPointers(page, { x: cx, y: cy }, { x: cx + 120, y: cy + 40 }, async () => {
    await expect.poll(async () => (await img.boundingBox())?.x ?? 0).toBeCloseTo(start.x + 120, 0);
  });
});

test('Settings > General switches start at login through the core', async ({ page }) => {
  await installBridge(page, '');
  await page.goto('/');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const toggle = page.getByRole('checkbox', { name: /Start at login, in the background/ });
  await expect(toggle).toBeChecked();
  await expect(toggle).toBeEnabled();
  // The drawn switch (its label) is what the user clicks; the checkbox under
  // it is hidden.
  const sw = toggle.locator('xpath=..');
  await sw.click();
  await expect(toggle).not.toBeChecked();
  await sw.click();
  await expect(toggle).toBeChecked();
  expect(await page.evaluate(() => (window as any).e2eViewer.startAtLoginAsked)).toEqual([
    'status',
    'off',
    'on',
  ]);
});

test('on a Tweakable Desktop older than 1.5.1, start at login says to update it', async ({
  page,
}) => {
  await installBridge(page, '');
  await page.addInitScript(() => {
    (window as any).tweakable.info = async () => ({
      name: 'Tweakable Image Viewer',
      coreVersion: '1.4.22',
    });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const toggle = page.getByRole('checkbox', { name: /Start at login, in the background/ });
  await expect(toggle).not.toBeChecked();
  await expect(toggle).toBeDisabled();
  await expect(page.getByText(/^Needs Tweakable Desktop 1\.5 or newer/)).toBeVisible();
  // The old core never answers: it is not asked (no 20 s wait).
  expect(await page.evaluate(() => (window as any).e2eViewer.startAtLoginAsked)).toEqual([]);
});

test('start at login is off and greyed out in a test copy', async ({ page }) => {
  await installBridge(page, '');
  await page.addInitScript(() => {
    (window as any).tweakable.startAtLogin = async () => ({
      state: 'unavailable',
      reason: 'not-installed',
    });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const toggle = page.getByRole('checkbox', { name: /Start at login, in the background/ });
  await expect(toggle).not.toBeChecked();
  await expect(toggle).toBeDisabled();
  await expect(
    page.getByText('Available in the installed app (this is a test copy).'),
  ).toBeVisible();
});

test("the tray's Settings item opens the app's Settings", async ({ page }) => {
  await installBridge(page, '');
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Open an image...' })).toBeVisible();
  await page.evaluate(() => (window as any).e2eViewer.showSettings());
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  await expect(dialog).toBeVisible();
  // The tray icon is always there: no setting hides it (closing the window
  // never quits the app).
  await dialog.getByRole('button', { name: 'Appearance', exact: true }).click();
  await expect(dialog.getByText('Show zoom control')).toBeVisible();
  await expect(dialog.getByText(/tray icon|menu bar icon/i)).toHaveCount(0);
});

test('Ctrl + click on the picture shows it at its real size, under the pointer', async ({
  page,
}) => {
  await openWithApp(page, '/pictures/big.svg', svgImage(4000, 3000), 'image/svg+xml');
  const img = page.getByRole('img', { name: 'big.svg' });
  await expect(img).toBeVisible();
  const fitted = await img.boundingBox();
  if (!fitted) throw new Error('no layout');
  expect(fitted.width).toBeLessThan(4000);
  // A point of the picture a quarter in from its left and top edges.
  const px = fitted.x + fitted.width / 4;
  const py = fitted.y + fitted.height / 4;
  await page.mouse.move(px, py);
  await page.keyboard.down('Control');
  await page.mouse.down();
  await page.mouse.up();
  await page.keyboard.up('Control');
  await expect.poll(async () => (await img.boundingBox())?.width).toBeCloseTo(4000, 0);
  await expect(page.locator('.zoom-note')).toHaveText('100%');
  const real = await img.boundingBox();
  if (!real) throw new Error('no layout');
  // The same point of the picture is still under the pointer.
  expect(real.x + real.width / 4).toBeCloseTo(px, 0);
  expect(real.y + real.height / 4).toBeCloseTo(py, 0);
});

test('previous / next: the whole side strip is clickable, and stays while the pointer rests', async ({
  page,
}) => {
  await openWithApp(page, '/pictures/b.svg', svgImage(200, 100), 'image/svg+xml');
  await expect(page.getByRole('img', { name: 'b.svg' })).toBeVisible();
  await expect(page.locator('html')).toHaveClass(/viewer-full-screen/);
  const viewport = page.viewportSize() ?? { width: 1280, height: 720 };
  const middle = viewport.height / 2;

  // Well beside the left disc (18 to 74 px, 28 px around the middle), still
  // in its zone: the previous image.
  await page.mouse.move(viewport.width / 2, middle);
  await page.mouse.move(100, middle + 140);
  await expect(page.locator('.edge-arrow.is-left')).toHaveClass(/is-visible/);
  await page.mouse.click(100, middle + 140);
  await expect(page.getByRole('img', { name: 'a.svg' })).toBeVisible();

  // The right zone, then the pointer rests there: the arrow stays, and so
  // does the pointer (full screen hides it elsewhere after 2 s).
  await page.mouse.click(viewport.width - 100, middle - 140);
  await expect(page.getByRole('img', { name: 'b.svg' })).toBeVisible();
  await page.waitForTimeout(2600);
  await expect(page.locator('.edge-arrow.is-right')).toHaveClass(/is-visible/);
  await expect(page.locator('main.viewer')).not.toHaveClass(/pointer-idle/);

  // The zone runs from just under the titlebar's strip (44 px, full screen)
  // to just above the bottom bar's: near the top, the previous image; in the
  // strip itself, the titlebar.
  await page.mouse.click(100, 60);
  await expect(page.getByRole('img', { name: 'a.svg' })).toBeVisible();
  await page.mouse.move(100, viewport.height - 60);
  await expect(page.locator('.edge-arrow.is-left')).toHaveClass(/is-visible/);
  await expect(page.locator('header.tb')).toBeHidden();
  await page.mouse.move(100, 20);
  await expect(page.locator('header.tb')).toBeVisible();

  // Over the picture, the pointer still hides once idle.
  await page.mouse.move(viewport.width / 2, middle);
  await expect(page.locator('main.viewer')).toHaveClass(/pointer-idle/, { timeout: 4000 });
});

test('previous / next go on past a file that cannot be shown', async ({ page }) => {
  // b.svg is broken (an interrupted copy): a.svg and c.svg are fine.
  await page.route('**/e2e-images/**', (route) =>
    route.request().url().endsWith('/b.svg')
      ? route.fulfill({ status: 200, contentType: 'image/svg+xml', body: 'not an image' })
      : route.fulfill({ status: 200, contentType: 'image/svg+xml', body: svgImage(200, 100) }),
  );
  await installBridge(page, '/pictures/a.svg');
  await page.goto('/');
  // The arrows are there once the picture's neighbors are known.
  const arrows = page.locator('.edge-arrow');
  const broken = page.getByText('This file cannot be shown as an image: b.svg.');
  await expect(page.getByRole('img', { name: 'a.svg' })).toBeVisible();
  await expect(arrows).toHaveCount(2);

  await page.keyboard.press('ArrowRight');
  await expect(broken).toBeVisible();
  await expect(arrows).toHaveCount(2);
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('img', { name: 'c.svg' })).toBeVisible();
  await expect(arrows).toHaveCount(2);
  await page.keyboard.press('ArrowLeft');
  await expect(broken).toBeVisible();
  await expect(arrows).toHaveCount(2);
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByRole('img', { name: 'a.svg' })).toBeVisible();
});

test('a double-click anywhere in the viewer switches full screen', async ({ page }) => {
  await openWithApp(page, '/pictures/small.svg', svgImage(400, 200), 'image/svg+xml');
  const img = page.getByRole('img', { name: 'small.svg' });
  await expect(img).toBeVisible();
  await img.dblclick();
  await expect.poll(() => viewerCount(page, 'toggled')).toBe(1);
  // On the background around the picture too.
  const area = await page.locator('main.viewer').boundingBox();
  if (!area) throw new Error('no layout');
  await page.mouse.dblclick(area.x + 10, area.y + area.height - 10);
  await expect.poll(() => viewerCount(page, 'toggled')).toBe(2);
  // Not with Ctrl (that is the 100% zoom).
  await img.dblclick({ modifiers: ['Control'] });
  expect(await viewerCount(page, 'toggled')).toBe(2);
  // And it selects no text (it showed in the Settings window opened later).
  expect(await page.evaluate(() => window.getSelection()?.toString() ?? '')).toBe('');
  // Back in a regular window (the main process's answer), Settings opens with
  // nothing selected in it.
  await page.evaluate(() => (window as any).e2eViewer.setFullScreen(false));
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible();
  expect(await page.evaluate(() => window.getSelection()?.toString() ?? '')).toBe('');
});

test('a double-click does nothing while no picture is open', async ({ page }) => {
  await installBridge(page, '');
  await page.goto('/');
  const area = await page.locator('main.viewer').boundingBox();
  if (!area) throw new Error('no layout');
  await page.mouse.dblclick(area.x + 10, area.y + 10);
  expect(await viewerCount(page, 'toggled')).toBe(0);
});

test('Settings > Appearance sets the background color around the picture', async ({ page }) => {
  await installBridge(page, '');
  await page.goto('/');
  const viewer = page.locator('main.viewer');
  await expect(viewer).toHaveCSS('background-color', 'rgb(20, 20, 20)');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  await dialog.getByRole('button', { name: 'Appearance', exact: true }).click();
  await expect(dialog.getByRole('button', { name: 'Charcoal (default)' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await dialog.getByRole('button', { name: 'White', exact: true }).click();
  await expect(viewer).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  expect(await page.evaluate(() => (window as any).e2eViewer.background)).toBe('#ffffff');
  // The empty window's button turns dark, to read on white.
  await expect(page.getByRole('button', { name: 'Open an image...' })).toHaveCSS(
    'color',
    'rgb(26, 26, 26)',
  );
  // Another color, from the system's color picker.
  await dialog.getByLabel('Other color').fill('#336699');
  await expect(viewer).toHaveCSS('background-color', 'rgb(51, 102, 153)');
  expect(await page.evaluate(() => (window as any).e2eViewer.background)).toBe('#336699');
});

test('an image opened with the app closes Settings, so it is seen', async ({ page }) => {
  await page.route('**/e2e-images/**', (route) =>
    route.fulfill({ status: 200, contentType: 'image/svg+xml', body: svgImage(300, 200) }),
  );
  await installBridge(page, '');
  await page.goto('/');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  await expect(dialog).toBeVisible();
  await page.evaluate(() => (window as any).e2eViewer.openFiles(['/pictures/new.svg']));
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('img', { name: 'new.svg' })).toBeVisible();
});

/**
 * Open b.svg of the stand-in folder (a, b, c - each its own width), in a
 * regular window.
 */
async function openFolderPicture(page: Page) {
  await page.route('**/e2e-images/**', (route) => {
    const name = decodeURIComponent(route.request().url().split('/').pop() ?? '');
    const width = { 'a.svg': 100, 'b.svg': 200, 'c.svg': 300 }[name] ?? 50;
    return route.fulfill({ status: 200, contentType: 'image/svg+xml', body: svgImage(width, 100) });
  });
  await installBridge(page, '/pictures/b.svg');
  await page.goto('/');
  await expect(page.getByRole('img', { name: 'b.svg' })).toBeVisible();
  // The window shows (full screen), then the user makes it a regular one.
  await expect.poll(() => viewerCount(page, 'shown')).toBe(1);
  await page.evaluate(() => (window as any).e2eViewer.setFullScreen(false));
}

test('← / → show the previous / next image of the folder, and stop at its ends', async ({
  page,
}) => {
  await openFolderPicture(page);
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('img', { name: 'c.svg' })).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('.zoom-note')).toHaveText('Last image');
  await expect(page.getByRole('img', { name: 'c.svg' })).toBeVisible();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByRole('img', { name: 'a.svg' })).toBeVisible();
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('.zoom-note')).toHaveText('First image');
  // The window was asked to show once (the opened picture), not at each step:
  // previous / next keep it as it is.
  expect(await viewerCount(page, 'shown')).toBe(1);
  // Not while Settings is open.
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('img', { name: 'a.svg' })).toBeVisible();
});

/**
 * Press a mouse button at the middle of the viewer, move by (dx, dy), release.
 */
async function swipeBy(page: Page, button: 'left' | 'right', dx: number, dy = 0) {
  const area = await page.locator('main.viewer').boundingBox();
  if (!area) throw new Error('no layout');
  const x = area.x + area.width / 2;
  const y = area.y + area.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down({ button });
  await page.mouse.move(x + dx, y + dy, { steps: 5 });
  await page.mouse.up({ button });
}

test('a swipe of the left or right button shows the previous / next image', async ({ page }) => {
  await openFolderPicture(page);
  // Dragged to the left = the next image, to the right = the previous one.
  await swipeBy(page, 'left', -150);
  await expect(page.getByRole('img', { name: 'c.svg' })).toBeVisible();
  await swipeBy(page, 'right', 150);
  await expect(page.getByRole('img', { name: 'b.svg' })).toBeVisible();
  // Too short, or mostly vertical: nothing.
  await swipeBy(page, 'left', -40);
  await swipeBy(page, 'right', 150, 120);
  await expect(page.locator('.zoom-note')).toHaveCount(0);
  await expect(page.getByRole('img', { name: 'b.svg' })).toBeVisible();
  // At an end, it says so.
  await swipeBy(page, 'right', 150);
  await expect(page.getByRole('img', { name: 'a.svg' })).toBeVisible();
  await swipeBy(page, 'left', 150);
  await expect(page.locator('.zoom-note')).toHaveText('First image');
  // Zoomed in, the left button moves the picture; the right one still swipes.
  const viewer = page.locator('main.viewer');
  const area = await viewer.boundingBox();
  if (!area) throw new Error('no layout');
  await page.mouse.move(area.x + area.width / 2, area.y + area.height / 2);
  for (let i = 0; i < 40; i++) await page.mouse.wheel(0, -100);
  await expect(viewer).toHaveClass(/can-drag/);
  const img = page.getByRole('img', { name: 'a.svg' });
  const before = await img.boundingBox();
  await swipeBy(page, 'left', -150);
  const after = await img.boundingBox();
  expect(after?.x).toBeCloseTo((before?.x ?? 0) - 150, 0);
  await expect(img).toBeVisible();
  await swipeBy(page, 'right', -150);
  await expect(page.getByRole('img', { name: 'b.svg' })).toBeVisible();
});

test('arrows show near the side edges, inactive at an end of the folder', async ({ page }) => {
  await openFolderPicture(page);
  const area = await page.locator('main.viewer').boundingBox();
  if (!area) throw new Error('no layout');
  const next = page.getByRole('button', { name: 'Next image (→)' });
  const prev = page.getByRole('button', { name: 'Previous image (←)' });
  await page.mouse.move(area.x + area.width / 2, area.y + area.height / 2);
  await expect(next).toHaveCSS('opacity', '0');
  await page.mouse.move(area.x + area.width - 40, area.y + area.height / 2);
  await expect(next).toHaveCSS('opacity', '1');
  await expect(prev).toHaveCSS('opacity', '0');
  await next.click();
  await expect(page.getByRole('img', { name: 'c.svg' })).toBeVisible();
  // The last image: the next arrow stays, inactive; a click says so.
  await expect(next).toHaveAttribute('aria-disabled', 'true');
  await expect(next).toHaveCSS('opacity', '0.35');
  // By the mouse: Playwright never clicks an aria-disabled button itself.
  const box = await next.boundingBox();
  if (!box) throw new Error('no arrow');
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page.locator('.zoom-note')).toHaveText('Last image');
  await expect(page.getByRole('img', { name: 'c.svg' })).toBeVisible();
  await page.mouse.move(area.x + 40, area.y + area.height / 2);
  await expect(prev).toHaveCSS('opacity', '1');
  await expect(prev).toHaveAttribute('aria-disabled', 'false');
  await prev.click();
  await expect(page.getByRole('img', { name: 'b.svg' })).toBeVisible();
});

test('the Sort menu sets the order previous / next go through', async ({ page }) => {
  await openFolderPicture(page);
  await page.getByRole('button', { name: 'Sort' }).click();
  await expect(page.getByRole('menuitemradio', { name: 'By name' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await page.getByRole('menuitemradio', { name: 'Descending' }).click();
  expect(await page.evaluate(() => (window as any).e2eViewer.sort)).toEqual({
    by: 'name',
    descending: true,
  });
  // Descending: after b comes a.
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('img', { name: 'a.svg' })).toBeVisible();
  await page.getByRole('button', { name: 'Sort' }).click();
  await page.getByRole('menuitemradio', { name: 'By size' }).click();
  expect(await page.evaluate(() => (window as any).e2eViewer.sort)).toEqual({
    by: 'size',
    descending: true,
  });
});

/**
 * An SVG image of this size: its left half `left`, its right half `right`
 * (any CSS color, 'none' = transparent), with a gradient band across the
 * middle (many colors).
 */
function twoHalvesSvg(width: number, height: number, left: string, right: string): string {
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">` +
    `<defs><linearGradient id="g"><stop offset="0" stop-color="#102030"/>` +
    `<stop offset="1" stop-color="#f0c080"/></linearGradient></defs>` +
    `<rect width="50%" height="100%" fill="${left}"/>` +
    `<rect x="50%" width="50%" height="100%" fill="${right}"/>` +
    `<rect y="45%" width="100%" height="10%" fill="url(#g)"/></svg>`
  );
}

/**
 * Decode, in the page, the bytes of the i-th converted image saved: its size,
 * the color [r, g, b, a] at (x, y), and all its pixels when asked.
 */
function decodeSaved(page: Page, i: number, x: number, y: number, all = false) {
  return page.evaluate(
    async ([i, x, y, all]) => {
      const saved = (window as any).e2eViewer.saved[i as number];
      const bitmap = await createImageBitmap(new Blob([saved.bytes]));
      const canvas = document.createElement('canvas');
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
      ctx.drawImage(bitmap, 0, 0);
      return {
        width: bitmap.width,
        height: bitmap.height,
        at: [...ctx.getImageData(x as number, y as number, 1, 1).data],
        pixels: all ? [...ctx.getImageData(0, 0, bitmap.width, bitmap.height).data] : [],
      };
    },
    [i, x, y, all] as const,
  );
}

/**
 * Convert the picture on screen with the Convert menu's item `label`.
 */
async function convertWith(page: Page, label: string) {
  await page.getByRole('button', { name: 'Convert' }).click();
  await page.getByRole('menuitem', { name: label }).click();
}

test('Convert saves the picture as PNG, JPEG, GIF or WebP, beside it, and opens it', async ({
  page,
}) => {
  await openFolderPicture(page);
  const saved = () => page.evaluate(() => (window as any).e2eViewer.saved.length as number);
  // Each conversion opens its file: the next one converts it in turn.
  const formats = [
    ['To PNG...', 'b.svg', 'b.png', 'png'],
    ['To JPEG...', 'b.png', 'b.jpg', 'jpg'],
    ['To GIF...', 'b.jpg', 'b.gif', 'gif'],
    ['To WebP...', 'b.gif', 'b.webp', 'webp'],
  ] as const;
  for (const [i, [label, source, name, extension]] of formats.entries()) {
    await convertWith(page, label);
    await expect.poll(saved).toBe(i + 1);
    const req = await page.evaluate((n) => {
      const r = (window as any).e2eViewer.saved[n];
      return { sourcePath: r.sourcePath, fileName: r.fileName, extension: r.extension };
    }, i);
    // Offered beside the picture (the main process puts the dialog in its
    // folder), under its name with the new extension.
    expect(req).toEqual({ sourcePath: `/pictures/${source}`, fileName: name, extension });
    await expect(page.locator('.zoom-note')).toHaveText(`Saved: ${name}`);
    // The new image is the one on screen now; the window stays as it is.
    await expect(page.getByRole('img', { name })).toBeVisible();
    // A real file of that format: the picture's size, its color.
    const d = await decodeSaved(page, i, 50, 25);
    expect([d.width, d.height]).toEqual([200, 100]);
    for (const [ch, want] of [0x33, 0xaa, 0x77, 255].entries()) {
      expect(Math.abs(d.at[ch] - want)).toBeLessThanOrEqual(3);
    }
  }
  expect(await viewerCount(page, 'shown')).toBe(1);
  await expect(page.locator('header.tb')).toBeVisible();
});

test("Convert dims the picture's own format, and every format with no picture", async ({
  page,
}) => {
  await installBridge(page, '');
  await page.goto('/');
  await page.getByRole('button', { name: 'Convert' }).click();
  for (const label of ['To PNG...', 'To JPEG...', 'To GIF...', 'To WebP...']) {
    await expect(page.getByRole('menuitem', { name: label })).toBeDisabled();
  }
  await page.keyboard.press('Escape');

  // A PNG (served as an SVG here: only the menu is looked at).
  await openWithApp(page, '/pictures/shot.png', svgImage(200, 100), 'image/svg+xml');
  await expect(page.getByRole('img', { name: 'shot.png' })).toBeVisible();
  await page.evaluate(() => (window as any).e2eViewer.setFullScreen(false));
  await page.getByRole('button', { name: 'Convert' }).click();
  await expect(page.getByRole('menuitem', { name: 'To PNG...' })).toBeDisabled();
  await expect(page.getByRole('menuitem', { name: 'To JPEG...' })).toBeEnabled();
  // The arrow keys skip the dimmed one.
  await expect(page.getByRole('menuitem', { name: 'To JPEG...' })).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(page.getByRole('menuitem', { name: 'To WebP...' })).toBeFocused();
});

test('Convert: WebP stays lossless from a lossless picture, JPEG puts it on white', async ({
  page,
}) => {
  await openWithApp(
    page,
    '/pictures/halves.svg',
    twoHalvesSvg(240, 120, 'none', '#c03070'),
    'image/svg+xml',
  );
  await expect(page.getByRole('img', { name: 'halves.svg' })).toBeVisible();
  await page.evaluate(() => (window as any).e2eViewer.setFullScreen(false));
  const saved = () => page.evaluate(() => (window as any).e2eViewer.saved.length as number);

  await convertWith(page, 'To PNG...');
  await expect.poll(saved).toBe(1);
  await convertWith(page, 'To WebP...');
  await expect.poll(saved).toBe(2);
  const png = await decodeSaved(page, 0, 10, 10, true);
  // From the PNG (now on screen): every pixel the same (the gradient's many
  // colors too), transparency kept.
  const webp = await decodeSaved(page, 1, 10, 10, true);
  expect(webp.pixels).toEqual(png.pixels);
  expect(webp.at[3]).toBe(0);

  // GIF (from the WebP): the transparent half stays transparent, the gradient
  // keeps its shades.
  await convertWith(page, 'To GIF...');
  await expect.poll(saved).toBe(3);
  const gif = await decodeSaved(page, 2, 10, 10, true);
  expect(gif.at[3]).toBe(0);
  let error = 0;
  let n = 0;
  for (let i = 0; i < png.pixels.length; i += 4) {
    if (png.pixels[i + 3] !== 255) continue;
    for (const ch of [0, 1, 2]) error += Math.abs(gif.pixels[i + ch] - png.pixels[i + ch]);
    n += 3;
  }
  expect(error / n).toBeLessThan(4);

  // JPEG (from the GIF): its transparent half turns white.
  await convertWith(page, 'To JPEG...');
  await expect.poll(saved).toBe(4);
  const jpeg = await decodeSaved(page, 3, 10, 10);
  for (const ch of [0, 1, 2]) expect(jpeg.at[ch]).toBeGreaterThanOrEqual(250);
  expect(jpeg.at[3]).toBe(255);
});

test('Convert: a canceled save dialog says nothing, the picture stays', async ({ page }) => {
  await openFolderPicture(page);
  await page.evaluate(() => ((window as any).e2eViewer.cancelSave = true));
  await convertWith(page, 'To PNG...');
  // The menu is usable again once the conversion is over.
  await page.getByRole('button', { name: 'Convert' }).click();
  await expect(page.getByRole('menuitem', { name: 'To PNG...' })).toBeEnabled();
  await expect(page.locator('.zoom-note')).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.getByRole('img', { name: 'b.svg' })).toBeVisible();
});

/**
 * Resize the picture on screen with the Resize menu's item that starts with
 * `percent`.
 */
async function resizeWith(page: Page, percent: number) {
  await page.getByRole('button', { name: 'Resize' }).click();
  await page.getByRole('menuitem', { name: new RegExp(`^${percent}%`) }).click();
}

test('Resize shows the size each percent gives, dimmed with no picture', async ({ page }) => {
  await installBridge(page, '');
  await page.goto('/');
  await page.getByRole('button', { name: 'Resize' }).click();
  for (const item of await page.getByRole('menu', { name: 'Resize' }).getByRole('menuitem').all()) {
    await expect(item).toBeDisabled();
  }
  await page.keyboard.press('Escape');

  await openFolderPicture(page);
  await page.getByRole('button', { name: 'Resize' }).click();
  // b.svg is 200 x 100.
  await expect(page.getByRole('menu', { name: 'Resize' }).getByRole('menuitem')).toHaveText([
    '25% (50 × 25)',
    '50% (100 × 50)',
    '75% (150 × 75)',
    '125% (250 × 125)',
    '150% (300 × 150)',
    '200% (400 × 200)',
  ]);
  await expect(page.getByRole('menuitem', { name: /^50%/ })).toBeEnabled();
});

test('Resize saves the picture at a percent of its size, beside it, and opens it', async ({
  page,
}) => {
  await openWithApp(
    page,
    '/pictures/halves.svg',
    twoHalvesSvg(240, 120, 'none', '#c03070'),
    'image/svg+xml',
  );
  await expect(page.getByRole('img', { name: 'halves.svg' })).toBeVisible();
  await page.evaluate(() => (window as any).e2eViewer.setFullScreen(false));
  const saved = () => page.evaluate(() => (window as any).e2eViewer.saved.length as number);
  const request = (i: number) =>
    page.evaluate((n) => {
      const r = (window as any).e2eViewer.saved[n];
      return { sourcePath: r.sourcePath, fileName: r.fileName, extension: r.extension };
    }, i);

  // An SVG: drawn again at twice its size, saved as a PNG (no SVG encoder).
  await resizeWith(page, 200);
  await expect.poll(saved).toBe(1);
  expect(await request(0)).toEqual({
    sourcePath: '/pictures/halves.svg',
    fileName: 'halves (200%).png',
    extension: 'png',
  });
  await expect(page.getByRole('img', { name: 'halves (200%).png' })).toBeVisible();
  await expect(page.locator('.zoom-note')).toHaveText('Saved: halves (200%).png');
  const big = await decodeSaved(page, 0, 400, 20);
  expect([big.width, big.height]).toEqual([480, 240]);
  expect(big.at).toEqual([0xc0, 0x30, 0x70, 255]);
  expect((await decodeSaved(page, 0, 20, 20)).at[3]).toBe(0);

  // That PNG (now on screen), resampled to half: its own format, its colors,
  // its transparency.
  await resizeWith(page, 50);
  await expect.poll(saved).toBe(2);
  expect(await request(1)).toEqual({
    sourcePath: '/pictures/halves (200%).png',
    fileName: 'halves (200%) (50%).png',
    extension: 'png',
  });
  const half = await decodeSaved(page, 1, 200, 10);
  expect([half.width, half.height]).toEqual([240, 120]);
  for (const [ch, want] of [0xc0, 0x30, 0x70, 255].entries()) {
    expect(Math.abs(half.at[ch] - want)).toBeLessThanOrEqual(2);
  }
  expect((await decodeSaved(page, 1, 10, 10)).at[3]).toBe(0);

  // A JPEG stays a JPEG.
  await convertWith(page, 'To JPEG...');
  await expect.poll(saved).toBe(3);
  await resizeWith(page, 75);
  await expect.poll(saved).toBe(4);
  expect((await request(3)).fileName).toBe('halves (200%) (50%) (75%).jpg');
  const jpeg = await decodeSaved(page, 3, 170, 10);
  expect([jpeg.width, jpeg.height]).toEqual([180, 90]);
  expect(Math.abs(jpeg.at[0] - 0xc0)).toBeLessThanOrEqual(6);
});

/**
 * An SVG image 400 x 200: black and white stripes 2 pixels wide on its left
 * half (fine detail, as text), plain blue on its right half.
 */
function stripesSvg(): string {
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200">' +
    '<defs><pattern id="s" width="4" height="200" patternUnits="userSpaceOnUse">' +
    '<rect width="2" height="200" fill="#000"/><rect x="2" width="2" height="200" fill="#fff"/>' +
    '</pattern></defs><rect width="200" height="200" fill="url(#s)"/>' +
    '<rect x="200" width="200" height="200" fill="#1060c0"/></svg>'
  );
}

/**
 * Open the stripes picture in a regular window, and start annotating it.
 * Gives a function from the picture's pixels to the page's.
 */
async function startAnnotating(page: Page) {
  await openWithApp(page, '/pictures/shot.svg', stripesSvg(), 'image/svg+xml');
  const img = page.getByRole('img', { name: 'shot.svg' });
  await expect(img).toBeVisible();
  await page.evaluate(() => (window as any).e2eViewer.setFullScreen(false));
  await page.getByRole('button', { name: 'Annotate' }).click();
  await expect(page.getByRole('toolbar', { name: 'Annotate' })).toBeVisible();
  const box = await img.boundingBox();
  if (!box) throw new Error('no layout');
  const k = box.width / 400;
  return (x: number, y: number) => ({ x: box.x + x * k, y: box.y + y * k });
}

/**
 * Drag the mouse between two points of the picture (its pixels).
 */
async function dragOn(
  page: Page,
  at: (x: number, y: number) => { x: number; y: number },
  from: [number, number],
  to: [number, number],
) {
  const a = at(...from);
  const b = at(...to);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 5 });
  await page.mouse.up();
}

/**
 * A left press of the mouse at `from` whose moves come as ANOTHER pointer (a
 * pen) up to `to`: what Chromium gives for a VirtualBox guest's pointer under
 * XWayland (pointerdown = pointer 1 "mouse", every pointermove = pointer 2
 * "pen"). `whileHeld` runs before the release, once the moves are in; the
 * release is the mouse's, at `from` (no move of the mouse itself).
 */
async function dragAsTwoPointers(
  page: Page,
  from: { x: number; y: number },
  to: { x: number; y: number },
  whileHeld: () => Promise<void>,
) {
  const cdp = await page.context().newCDPSession(page);
  const send = (
    type: string,
    x: number,
    y: number,
    pointerType: 'mouse' | 'pen',
    buttons: number,
  ) =>
    cdp.send('Input.dispatchMouseEvent', {
      type,
      x,
      y,
      button: 'left',
      buttons,
      clickCount: type === 'mouseMoved' ? 0 : 1,
      pointerType,
    });
  await send('mouseMoved', from.x, from.y, 'mouse', 0);
  await send('mousePressed', from.x, from.y, 'mouse', 1);
  for (let i = 1; i <= 5; i++) {
    const x = from.x + ((to.x - from.x) * i) / 5;
    const y = from.y + ((to.y - from.y) * i) / 5;
    await send('mouseMoved', x, y, 'pen', 1);
  }
  await whileHeld();
  await send('mouseReleased', from.x, from.y, 'mouse', 0);
  await cdp.detach();
}

test('Annotate: a rectangle, a blur and an arrow, undo / redo, saved as a new file', async ({
  page,
}) => {
  const at = await startAnnotating(page);
  const bar = page.getByRole('toolbar', { name: 'Annotate' });
  // Nothing to save yet.
  await expect(bar.getByRole('button', { name: 'Save as...' })).toBeDisabled();

  // A rectangle (the first tool), red, medium.
  await dragOn(page, at, [220, 20], [380, 90]);
  // A blur over the stripes.
  await bar.getByRole('button', { name: 'Blur' }).click();
  await dragOn(page, at, [20, 20], [180, 180]);
  // An arrow, blue and very thick.
  await bar.getByRole('button', { name: 'Arrow' }).click();
  await bar.getByRole('button', { name: 'Color #1d70e0' }).click();
  await bar.getByRole('button', { name: 'Very thick' }).click();
  await dragOn(page, at, [220, 180], [380, 120]);
  expect(await page.evaluate(() => (window as any).e2eViewer.unsaved)).toBe(true);

  // Undo the arrow, then redo it (the keys).
  await page.keyboard.press('Control+z');
  await expect(page.locator('.annotate-layer polygon')).toHaveCount(0);
  await page.keyboard.press('Control+Shift+z');
  await expect(page.locator('.annotate-layer polygon')).toHaveCount(1);
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+y');
  await expect(page.locator('.annotate-layer polygon')).toHaveCount(1);

  // Save as...: beside the picture, "(annotated)", a PNG (an SVG cannot be
  // saved again).
  await expect(bar.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
  await bar.getByRole('button', { name: 'Save as...' }).click();
  await expect
    .poll(() => page.evaluate(() => (window as any).e2eViewer.saved.length as number))
    .toBe(1);
  const req = await page.evaluate(() => {
    const r = (window as any).e2eViewer.saved[0];
    return { purpose: r.purpose, fileName: r.fileName, extension: r.extension };
  });
  expect(req).toEqual({ purpose: 'annotate', fileName: 'shot (annotated).png', extension: 'png' });
  // Annotating is over, the new file is on screen.
  await expect(page.getByRole('toolbar', { name: 'Annotate' })).toHaveCount(0);
  await expect(page.getByRole('img', { name: 'shot (annotated).png' })).toBeVisible();
  expect(await page.evaluate(() => (window as any).e2eViewer.unsaved)).toBe(false);

  // The file: the rectangle's red outline, the arrow's blue, the picture
  // elsewhere...
  const red = await decodeSaved(page, 0, 220, 50);
  expect(red.at).toEqual([0xe5, 0x38, 0x3b, 255]);
  expect((await decodeSaved(page, 0, 300, 55)).at).toEqual([0x10, 0x60, 0xc0, 255]);
  const arrow = await decodeSaved(page, 0, 300, 150);
  expect(arrow.at).toEqual([0x1d, 0x70, 0xe0, 255]);
  // ... and nothing of the stripes under the blur: a few soft colors, every
  // pixel close to the stripes' mean gray (its cell's noise, up to 12, and the
  // smooth enlarging's small overshoot between two cells), none black or
  // white.
  const all = await decodeSaved(page, 0, 0, 0, true);
  for (let y = 25; y < 175; y += 7) {
    for (let x = 25; x < 175; x += 3) {
      const o = (y * 400 + x) * 4;
      for (const ch of [0, 1, 2]) {
        expect(Math.abs(all.pixels[o + ch] - 128)).toBeLessThanOrEqual(28);
      }
    }
  }
});

test('Annotate: a rectangle is drawn when its moves come as another pointer', async ({ page }) => {
  const at = await startAnnotating(page);
  const rect = page.locator('.annotate-layer rect[stroke]');
  await dragAsTwoPointers(page, at(220, 20), at(380, 90), async () => {
    // The shape follows the moves while the button is held.
    await expect(rect).toHaveCount(1);
    expect(Number(await rect.getAttribute('width'))).toBeCloseTo(160, -1);
    expect(Number(await rect.getAttribute('height'))).toBeCloseTo(70, -1);
  });
  // The release ends it: a move with no button no longer reshapes it.
  await page.mouse.move(at(300, 150).x, at(300, 150).y);
  expect(Number(await rect.getAttribute('width'))).toBeCloseTo(160, -1);
});

test('Annotate: select a shape to move, restyle or delete it', async ({ page }) => {
  const at = await startAnnotating(page);
  const bar = page.getByRole('toolbar', { name: 'Annotate' });
  await dragOn(page, at, [220, 20], [380, 90]);
  // ESC unselects; a click on its outline selects it again, and shows its
  // color.
  await page.keyboard.press('Escape');
  await expect(page.locator('.annotate-layer .handle')).toHaveCount(0);
  await bar.getByRole('button', { name: 'Color #2bb673' }).click();
  const p = at(220, 50);
  await page.mouse.click(p.x, p.y);
  await expect(page.locator('.annotate-layer .handle')).toHaveCount(4);
  await expect(bar.getByRole('button', { name: 'Color #e5383b' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  // Dragged by its outline: it moves.
  await dragOn(page, at, [220, 50], [240, 70]);
  await expect(page.locator('.annotate-layer rect[stroke]')).toHaveAttribute('x', '240');
  // A new color is the selected shape's.
  await bar.getByRole('button', { name: 'Color #fcbf49' }).click();
  await expect(page.locator('.annotate-layer rect[stroke]')).toHaveAttribute('stroke', '#fcbf49');
  await page.keyboard.press('Delete');
  await expect(page.locator('.annotate-layer rect[stroke]')).toHaveCount(0);
  await page.keyboard.press('Control+z');
  await expect(page.locator('.annotate-layer rect[stroke]')).toHaveAttribute('stroke', '#fcbf49');
});

test('Annotate: picking a tool lets the shape just drawn go, its color stays', async ({ page }) => {
  const at = await startAnnotating(page);
  const bar = page.getByRole('toolbar', { name: 'Annotate' });
  await dragOn(page, at, [220, 20], [380, 90]);
  // The rectangle just drawn is selected (its handles).
  await expect(page.locator('.annotate-layer .handle')).toHaveCount(4);
  // The arrow tool, then another color: for the next arrow only.
  await page.keyboard.press('a');
  await expect(page.locator('.annotate-layer .handle')).toHaveCount(0);
  await bar.getByRole('button', { name: 'Color #2bb673' }).click();
  await expect(page.locator('.annotate-layer rect[stroke]')).toHaveAttribute('stroke', '#e5383b');
});

test('Annotate: Save writes over the picture, after the question', async ({ page }) => {
  // Save needs a picture of a type the app saves (an SVG is not): a real PNG
  // first, made by Save as..., then annotated again. (The question itself is
  // the main process's, after the stand-in here.)
  const at = await startAnnotating(page);
  await dragOn(page, at, [300, 100], [350, 150]);
  await page.getByRole('button', { name: 'Save as...' }).click();
  await expect(page.getByRole('img', { name: 'shot (annotated).png' })).toBeVisible();
  await page.getByRole('button', { name: 'Annotate' }).click();
  const bar = page.getByRole('toolbar', { name: 'Annotate' });
  await expect(bar).toBeVisible();
  await dragOn(page, at, [20, 20], [100, 100]);
  await bar.getByRole('button', { name: 'Save', exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => (window as any).e2eViewer.savedOver.length as number))
    .toBe(1);
  const req = await page.evaluate(() => {
    const r = (window as any).e2eViewer.savedOver[0];
    return { sourcePath: r.sourcePath, extension: r.extension };
  });
  expect(req).toEqual({ sourcePath: '/pictures/shot (annotated).png', extension: 'png' });
  await expect(page.getByRole('toolbar', { name: 'Annotate' })).toHaveCount(0);
  await expect(page.locator('.zoom-note')).toHaveText('Saved: shot (annotated).png');
});

test('Annotate: leaving with annotations not saved asks first', async ({ page }) => {
  const at = await startAnnotating(page);
  await dragOn(page, at, [220, 20], [380, 90]);
  // ESC unselects, then asks; "Keep annotating" keeps them.
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  const box = page.getByRole('alertdialog', { name: 'Discard your annotations?' });
  await expect(box).toBeVisible();
  await box.getByRole('button', { name: 'Keep annotating' }).click();
  await expect(box).toHaveCount(0);
  await expect(page.getByRole('toolbar', { name: 'Annotate' })).toBeVisible();

  // Closing the window (the main process asks the page first): Discard, then
  // the window is asked to close again.
  await page.evaluate(() => {
    (window as any).e2eViewer.confirmDiscard();
  });
  await box.getByRole('button', { name: 'Discard' }).click();
  await expect(page.getByRole('toolbar', { name: 'Annotate' })).toHaveCount(0);
  expect(await viewerCount(page, 'closed')).toBe(1);
  expect(await page.evaluate(() => (window as any).e2eViewer.unsaved)).toBe(false);
});

test('Annotate: File > Save as... saves the annotated picture, once there are annotations', async ({
  page,
}) => {
  const at = await startAnnotating(page);
  await page.getByRole('button', { name: 'File' }).click();
  await expect(page.getByRole('menuitem', { name: 'Save as...' })).toBeDisabled();
  await page.keyboard.press('Escape');
  await dragOn(page, at, [220, 20], [380, 90]);
  await page.getByRole('button', { name: 'File' }).click();
  await page.getByRole('menuitem', { name: 'Save as...' }).click();
  await expect
    .poll(() => page.evaluate(() => (window as any).e2eViewer.saved.length as number))
    .toBe(1);
  const req = await page.evaluate(() => {
    const r = (window as any).e2eViewer.saved[0];
    return { purpose: r.purpose, fileName: r.fileName };
  });
  expect(req).toEqual({ purpose: 'annotate', fileName: 'shot (annotated).png' });
  expect(await page.evaluate(() => (window as any).e2eViewer.copied)).toEqual([]);
  await expect(page.getByRole('toolbar', { name: 'Annotate' })).toHaveCount(0);
  await expect(page.getByRole('img', { name: 'shot (annotated).png' })).toBeVisible();
});

test('Annotate: Cancel with nothing drawn leaves at once; menus wait meanwhile', async ({
  page,
}) => {
  await startAnnotating(page);
  await page.getByRole('button', { name: 'Convert' }).click();
  await expect(page.getByRole('menuitem', { name: 'To PNG...' })).toBeDisabled();
  await page.keyboard.press('Escape');
  await page
    .getByRole('toolbar', { name: 'Annotate' })
    .getByRole('button', { name: 'Stop annotating' })
    .click();
  await expect(page.getByRole('toolbar', { name: 'Annotate' })).toHaveCount(0);
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
});

test('Settings > General > Esc key: close, leave full screen only, or leave then close', async ({
  page,
}) => {
  await openWithApp(page, '/pictures/small.svg', svgImage(200, 100), 'image/svg+xml');
  await expect(page.getByRole('img', { name: 'small.svg' })).toBeVisible();
  await expect.poll(() => viewerCount(page, 'shown')).toBe(1);
  const choose = async (label: string) => {
    await page.evaluate(() => (window as any).e2eViewer.setFullScreen(false));
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Settings' });
    await dialog.getByRole('button', { name: 'General', exact: true }).click();
    await dialog.getByRole('radio', { name: label }).check();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
  };
  const fullScreen = () => page.evaluate(() => (window as any).e2eViewer.setFullScreen(true));

  // The default: Esc closes the window, even in full screen.
  await page.evaluate(() => (window as any).e2eViewer.setFullScreen(false));
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'Settings' })
    .getByRole('button', { name: 'General', exact: true })
    .click();
  await expect(
    page.getByRole('radio', { name: 'Closes the window, even in full screen' }),
  ).toBeChecked();
  await page.keyboard.press('Escape');
  await fullScreen();
  await page.keyboard.press('Escape');
  await expect.poll(() => viewerCount(page, 'closed')).toBe(1);

  // Leaves full screen only: nothing in a window.
  await choose('Leaves full screen only');
  expect(await page.evaluate(() => (window as any).e2eViewer.escape)).toBe('leave-full-screen');
  await fullScreen();
  await page.keyboard.press('Escape');
  await expect.poll(() => viewerCount(page, 'toggled')).toBe(1);
  await page.evaluate(() => (window as any).e2eViewer.setFullScreen(false));
  await page.keyboard.press('Escape');
  expect(await viewerCount(page, 'closed')).toBe(1);
  expect(await viewerCount(page, 'toggled')).toBe(1);

  // Leaves full screen, then closes the window.
  await choose('Leaves full screen, then closes the window');
  await fullScreen();
  await page.keyboard.press('Escape');
  await expect.poll(() => viewerCount(page, 'toggled')).toBe(2);
  expect(await viewerCount(page, 'closed')).toBe(1);
  await page.evaluate(() => (window as any).e2eViewer.setFullScreen(false));
  await page.keyboard.press('Escape');
  await expect.poll(() => viewerCount(page, 'closed')).toBe(2);
});

test('a slow image (a sleeping drive): the window shows with a loading note', async ({ page }) => {
  // The picture answers after 2.5 s.
  let release = () => {};
  const answered = new Promise<void>((r) => (release = r));
  await page.route('**/e2e-images/**', async (route) => {
    await answered;
    await route.fulfill({ status: 200, contentType: 'image/svg+xml', body: svgImage(200, 100) });
  });
  await installBridge(page, '/pictures/slow.svg');
  await page.goto('/');
  // The window does not wait hidden: it shows, full screen, with the note.
  const note = page.getByRole('status').filter({ hasText: 'Loading slow.svg...' });
  await expect(note).toBeVisible();
  await expect.poll(() => viewerCount(page, 'shown')).toBe(1);
  await expect(page.getByRole('img', { name: 'slow.svg' })).toHaveCount(0);
  release();
  await expect(page.getByRole('img', { name: 'slow.svg' })).toBeVisible();
  await expect(note).toHaveCount(0);
});

test('with no picture, Esc and a click of the mouse wheel close the window too', async ({
  page,
}) => {
  await installBridge(page, '');
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Open an image...' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect.poll(() => viewerCount(page, 'closed')).toBe(1);
  await page.locator('main.viewer').click({ button: 'middle', position: { x: 20, y: 20 } });
  await expect.poll(() => viewerCount(page, 'closed')).toBe(2);
  // "Leaves full screen only": nothing in a window, as with a picture.
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  await dialog.getByRole('button', { name: 'General', exact: true }).click();
  await dialog.getByRole('radio', { name: 'Leaves full screen only' }).check();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await page.keyboard.press('Escape');
  expect(await viewerCount(page, 'closed')).toBe(2);
});

test('a click of the mouse wheel does what Esc does', async ({ page }) => {
  await openWithApp(page, '/pictures/small.svg', svgImage(200, 100), 'image/svg+xml');
  const img = page.getByRole('img', { name: 'small.svg' });
  await expect(img).toBeVisible();
  await expect.poll(() => viewerCount(page, 'shown')).toBe(1);
  // The default: it closes the window, even in full screen.
  await img.click({ button: 'middle' });
  await expect.poll(() => viewerCount(page, 'closed')).toBe(1);

  // Not while annotating (a regular window: the titlebar shows).
  await page.evaluate(() => (window as any).e2eViewer.setFullScreen(false));
  await page.getByRole('button', { name: 'Annotate' }).click();
  await expect(page.getByRole('toolbar', { name: 'Annotate' })).toBeVisible();
  await img.click({ button: 'middle' });
  await page.keyboard.press('Escape');
  await expect(page.getByRole('toolbar', { name: 'Annotate' })).toHaveCount(0);
  expect(await viewerCount(page, 'closed')).toBe(1);

  // The setting's other choices: here it leaves full screen only.
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  await dialog.getByRole('button', { name: 'General', exact: true }).click();
  await expect(dialog.getByRole('heading', { name: 'Esc key and wheel click' })).toBeVisible();
  // Not over Settings.
  await dialog
    .getByRole('heading', { name: 'Esc key and wheel click' })
    .click({ button: 'middle' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('radio', { name: 'Leaves full screen only' }).check();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await page.evaluate(() => (window as any).e2eViewer.setFullScreen(true));
  await img.click({ button: 'middle' });
  await expect.poll(() => viewerCount(page, 'toggled')).toBe(1);
  expect(await viewerCount(page, 'closed')).toBe(1);
});

test('an image opened while the window is open stays in it, as it is', async ({ page }) => {
  await openFolderPicture(page);
  const titlebar = page.locator('header.tb');
  // The window is open, a regular one (openFolderPicture left full screen).
  await page.evaluate(() => ((window as any).e2eViewer.open = true));
  await page.evaluate(() => (window as any).e2eViewer.openFiles(['/pictures/c.svg']));
  await expect(page.getByRole('img', { name: 'c.svg' })).toBeVisible();
  await expect.poll(() => viewerCount(page, 'shown')).toBe(2);
  expect(await page.evaluate(() => (window as any).e2eViewer.kept)).toBe(true);
  // Never drawn for full screen meanwhile: the titlebar stayed.
  await expect(titlebar).toBeVisible();
  await expect(page.locator('html')).not.toHaveClass(/viewer-full-screen/);

  // Hidden (closed): the next image goes full screen again.
  await page.evaluate(() => ((window as any).e2eViewer.open = false));
  await page.evaluate(() => (window as any).e2eViewer.openFiles(['/pictures/a.svg']));
  await expect(page.getByRole('img', { name: 'a.svg' })).toBeVisible();
  await expect(page.locator('html')).toHaveClass(/viewer-full-screen/);
});

test('an image opened into a window open with no picture goes full screen', async ({ page }) => {
  // Launched from the app menu: the window is open, a regular one, empty.
  await installBridge(page, '');
  await page.route('**/e2e-images/**', (route) =>
    route.fulfill({ status: 200, contentType: 'image/svg+xml', body: svgImage(200, 100) }),
  );
  await page.addInitScript(() => ((window as any).e2eViewer.open = true));
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Open an image...' })).toBeVisible();
  await page.evaluate(() => (window as any).e2eViewer.openFiles(['/pictures/a.svg']));
  await expect(page.getByRole('img', { name: 'a.svg' })).toBeVisible();
  // As from a hidden window: drawn for full screen, and the main process asked
  // to put it there.
  await expect(page.locator('html')).toHaveClass(/viewer-full-screen/);
  await expect.poll(() => viewerCount(page, 'shown')).toBe(1);
  expect(await page.evaluate(() => (window as any).e2eViewer.kept)).toBe(false);
});

test('full screen: near the top or the bottom, both bars; the name and sizes at the bottom', async ({
  page,
}) => {
  await openWithApp(page, '/pictures/small.svg', svgImage(400, 200), 'image/svg+xml');
  await expect(page.getByRole('img', { name: 'small.svg' })).toBeVisible();
  await expect.poll(() => viewerCount(page, 'shown')).toBe(1);
  const titlebar = page.locator('header.tb');
  const bottom = page.locator('footer.info-bar');
  const size = page.viewportSize();
  if (!size) throw new Error('no viewport');
  // In the middle: neither.
  await page.mouse.move(size.width / 2, size.height / 2);
  await expect(titlebar).toBeHidden();
  await expect(bottom).toBeHidden();
  // Near the bottom: both, the name (not in the titlebar) and the sizes below.
  await page.mouse.move(size.width / 2, size.height - 10);
  await expect(bottom).toBeVisible();
  await expect(titlebar).toBeVisible();
  await expect(bottom).toContainText('small.svg');
  await expect(bottom).toContainText('400 × 200 px');
  await expect(bottom).toContainText('2.4 MB');
  await expect(titlebar).not.toContainText('small.svg');
  // The name in the middle of the bar, the sizes at its right end.
  const nameBox = await bottom.locator('.info-name').boundingBox();
  const sizesBox = await bottom.locator('.info-details').boundingBox();
  if (!nameBox || !sizesBox) throw new Error('no bottom bar boxes');
  expect(Math.abs(nameBox.x + nameBox.width / 2 - size.width / 2)).toBeLessThan(2);
  expect(size.width - (sizesBox.x + sizesBox.width)).toBeLessThan(20);
  // Away: both go; near the top: both again.
  await page.mouse.move(size.width / 2, size.height / 2);
  await expect(bottom).toBeHidden();
  await page.mouse.move(size.width / 2, 10);
  await expect(bottom).toBeVisible();
  await expect(titlebar).toBeVisible();

  // A double-click on the titlebar itself (not a control) leaves full screen
  // (once it slid in).
  await expect.poll(async () => (await titlebar.boundingBox())?.y).toBe(0);
  const box = await titlebar.boundingBox();
  if (!box) throw new Error('no layout');
  await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
  await expect.poll(() => viewerCount(page, 'toggled')).toBe(1);
  // On one of its buttons: no.
  await page.getByRole('button', { name: 'Zoom in' }).dblclick();
  expect(await viewerCount(page, 'toggled')).toBe(1);

  // A regular window: the bottom bar stays, under the picture (not over it);
  // never the name in the titlebar.
  await page.evaluate(() => (window as any).e2eViewer.setFullScreen(false));
  await page.mouse.move(size.width / 2, size.height / 2);
  await page.waitForTimeout(500);
  await expect(bottom).toBeVisible();
  await expect(bottom).toContainText('small.svg');
  await expect(titlebar).not.toContainText('small.svg');
  const barBox = await bottom.boundingBox();
  const areaBox = await page.locator('main.viewer').boundingBox();
  if (!barBox || !areaBox) throw new Error('no layout');
  expect(areaBox.y + areaBox.height).toBeLessThanOrEqual(barBox.y + 0.5);
});
