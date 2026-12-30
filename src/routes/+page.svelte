<!-- SPDX-License-Identifier: LicenseRef-Tweakable -->
<!-- Copyright (c) Tweakable - https://tweakable.app/license -->

<script lang="ts">
  //============================================================================
  // The viewer: the image opened with this app (the file manager's "Open with",
  // or this app as the default for a file type), centered on a plain
  // background. An image bigger than the window is scaled down so all of it is
  // visible; a smaller one is shown at its real size, never scaled up (fitScale
  // in lib/client/viewer.ts).
  //
  // The page gets the paths from window.tweakable.onOpenFiles and their URLs
  // from window.tweakable.viewer.imageUrl (electron/preload.cjs): the main
  // process serves the opened files on its twk-image: protocol
  // (electron/viewer.cjs). A new image replaces the shown one only once it is
  // decoded and painted; then the page asks for the window full screen
  // (viewer.shown), so the window never shows half a picture or the previous
  // one. ESC (or a click of the mouse wheel) asks to hide the window
  // (viewer.close) - or leaves full screen, as the user chose in Settings >
  // General > Esc key and wheel click: the main process has the page clear the
  // image first (viewer.onClear), and the app stays ready in the background
  // for the next one.
  //
  // The mouse wheel (with or without Ctrl / Cmd, or a touchpad pinch) zooms
  // the picture around the pointer, Ctrl / Cmd + click shows it at its real
  // size (100%), a double-click anywhere switches between full screen and a
  // regular window, and dragging moves a picture bigger than the window (the
  // rules are in lib/client/viewer.ts). The titlebar's zoom control does the
  // same from the middle of the window (pictureActions in
  // viewerMode.svelte.ts). A new picture starts at its fit size again. Full
  // screen, the pointer hides after a moment without moving.
  //
  // Convert > To PNG / JPEG / GIF / WebP saves the picture in another format,
  // Resize > 25% ... 200% at another size; the new image then opens
  // (saveNewImage; the rules in lib/client/convert.ts and resize.ts).
  // Annotate draws rectangles, arrows and blurs over it, saved over its file
  // or as a new one (lib/client/annotateSession.svelte.ts). File > Save as...
  // saves a copy of the picture (savePictureAs), File > Print... prints it
  // (printPicture: on paper the page shows only its print sheet, the picture
  // fitted to the page).
  //============================================================================

  import { getAppContext } from '$lib/common/context.svelte';
  import { followAppearancePrefs } from '$lib/client/appearancePrefs.svelte';
  import {
    clampPan,
    endsPress,
    escapeAction,
    fileName,
    fitScale,
    movesPress,
    type Pan,
    panForZoom,
    type Press,
    pressOf,
    printLandscape,
    swipeStep,
    viewerInk,
    wheelZoomFactor,
    zoomStep,
  } from '$lib/client/viewer';
  import {
    PICTURE_OPENED_EVENT,
    canPrint,
    canSaveAs,
    openImagePicker,
    painted,
    picture,
    pictureActions,
    toggleFullScreen,
    viewerKeys,
    viewerLook,
    viewerMode,
    viewerSort,
  } from '$lib/client/viewerMode.svelte';
  import {
    type ConvertFormat,
    convertImage,
    convertedFileName,
    decodeToCanvas,
    encodeCanvas,
    encodeSettings,
    formatInfo,
    formatOfPath,
    freeCanvas,
    resizeFormat,
    resizeImage,
  } from '$lib/client/convert';
  import { resizedFileName } from '$lib/client/resize';
  import { type Point } from '$lib/client/annotate';
  import { AnnotateSession } from '$lib/client/annotateSession.svelte';
  import AnnotateLayer from '$lib/client/AnnotateLayer.svelte';
  import AnnotateToolbar from '$lib/client/AnnotateToolbar.svelte';
  import { onMount, tick, untrack } from 'svelte';
  import DiscardDialog from '$lib/client/DiscardDialog.svelte';
  import EdgeArrows from '$lib/client/EdgeArrows.svelte';

  /**
   * The app's Context: the `context.t(en, fr, de, es, ja)` i18n pattern.
   */
  const context = getAppContext();

  /**
   * An image on screen: its URL, file name and own size (0 x 0 = none of its
   * own, e.g. an SVG without width / height).
   */
  interface ShownImage {
    url: string;
    name: string;
    width: number;
    height: number;
  }

  let shown = $state<ShownImage | null>(null);
  let errorMsg = $state('');

  /**
   * The viewing area's size, in CSS pixels.
   */
  let boxWidth = $state(0);
  let boxHeight = $state(0);

  /**
   * The scale the picture fits the area at (the one it opens at), and the one
   * it is shown at: the user's zoom once they zoomed (`zoomScale`), else the
   * fit scale, which follows the window's size.
   */
  const fit = $derived(shown ? fitScale(shown.width, shown.height, boxWidth, boxHeight) : 1);
  let zoomScale = $state<number | null>(null);
  const scale = $derived(zoomScale ?? fit);
  const hasOwnSize = $derived(!!shown && shown.width > 0 && shown.height > 0);

  /**
   * Where the user moved the picture (its center from the area's center), and
   * where it is drawn: kept inside the area for the current size.
   */
  let pan = $state<Pan>({ x: 0, y: 0 });
  const drawnPan = $derived(
    shown && hasOwnSize
      ? clampPan(pan, shown.width * scale, shown.height * scale, boxWidth, boxHeight)
      : { x: 0, y: 0 },
  );
  /**
   * Is the picture bigger than the area (so it can be dragged)?
   */
  const canDrag = $derived(
    !!shown &&
      hasOwnSize &&
      (shown.width * scale > boxWidth + 0.5 || shown.height * scale > boxHeight + 0.5),
  );

  /**
   * The zoom, said for a moment after it changed ("150%").
   */
  let zoomNote = $state('');
  let zoomNoteTimer: ReturnType<typeof setTimeout> | undefined;

  /**
   * Zoom by `factor` with `pointer` (from the area's center) staying on the
   * same point of the picture. A step that would pass 100% stops on it.
   */
  function zoomAt(factor: number, pointer: Pan) {
    if (!shown || !hasOwnSize) return;
    const next = zoomStep(scale, factor, fit);
    if (next === scale) return;
    pan = clampPan(
      panForZoom(drawnPan, scale, next, pointer),
      shown.width * next,
      shown.height * next,
      boxWidth,
      boxHeight,
    );
    zoomScale = next;
    showNote(`${Math.round(next * 100)}%`);
  }

  /**
   * Say something for a moment at the bottom of the area (the zoom, "Last
   * image").
   */
  function showNote(text: string, ms = 1200) {
    zoomNote = text;
    clearTimeout(zoomNoteTimer);
    zoomNoteTimer = setTimeout(() => (zoomNote = ''), ms);
  }

  /**
   * Back to the size and place the picture opened at.
   */
  function resetZoom() {
    zoomScale = null;
    pan = { x: 0, y: 0 };
    zoomNote = '';
  }

  let viewerEl = $state<HTMLElement | null>(null);

  /**
   * The wheel over the picture zooms IT. With Ctrl / Cmd (a touchpad pinch
   * too), it zooms the picture, not the whole window (the root layout's own
   * Ctrl + wheel): taken in the capture phase and stopped here.
   */
  function onWheel(e: WheelEvent) {
    if (!shown || !viewerEl) return;
    e.preventDefault();
    e.stopPropagation();
    const rect = viewerEl.getBoundingClientRect();
    zoomAt(wheelZoomFactor(e.deltaY), {
      x: e.clientX - rect.left - rect.width / 2,
      y: e.clientY - rect.top - rect.height / 2,
    });
  }

  /**
   * Dragging the picture: where the drag started, and the picture's place then.
   */
  let drag = $state<{ press: Press; x: number; y: number; pan: Pan } | null>(null);

  /**
   * A swipe under way: a press of the left button (when the picture fits, so
   * it cannot be dragged) or of the right button, followed until its release,
   * which shows the previous / next image when it travelled far enough
   * sideways (swipeStep). Where it started, and where the pointer is now.
   */
  let swipe: { press: Press; x: number; y: number; atX: number; atY: number } | null = null;

  function onPointerDown(e: PointerEvent) {
    // A button over the picture (the edge arrows) is just clicked.
    if (e.target instanceof Element && e.target.closest('button')) return;
    // Annotating: the left button draws, moves or reshapes a shape; the
    // middle one moves the picture.
    if (annotate.annot && shown && viewerEl) {
      if (e.button === 0 && annotate.pointerDown(e, toImage(e), scale)) {
        e.preventDefault();
        viewerEl.setPointerCapture(e.pointerId);
        return;
      }
      if (e.button !== 1) return;
      e.preventDefault();
      if (!canDrag) return;
      viewerEl.setPointerCapture(e.pointerId);
      drag = { press: pressOf(e), x: e.clientX, y: e.clientY, pan: drawnPan };
      return;
    }
    // Ctrl / Cmd + click on the picture: its real size (100%), the point
    // under the pointer staying under it.
    if (e.button === 0 && (e.ctrlKey || e.metaKey) && e.target instanceof HTMLImageElement) {
      if (!viewerEl) return;
      e.preventDefault();
      const rect = viewerEl.getBoundingClientRect();
      zoomAt(1 / scale, {
        x: e.clientX - rect.left - rect.width / 2,
        y: e.clientY - rect.top - rect.height / 2,
      });
      return;
    }
    if (!viewerEl || !shown) return;
    const plain = !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey;
    if (plain && (e.button === 2 || (e.button === 0 && !canDrag))) {
      viewerEl.setPointerCapture(e.pointerId);
      swipe = { press: pressOf(e), x: e.clientX, y: e.clientY, atX: e.clientX, atY: e.clientY };
      return;
    }
    if (e.button !== 0) return;
    viewerEl.setPointerCapture(e.pointerId);
    drag = { press: pressOf(e), x: e.clientX, y: e.clientY, pan: drawnPan };
  }

  function onPointerMove(e: PointerEvent) {
    wakePointer();
    if (annotate.annot && shown) {
      if (annotate.pointerMove(e, toImage(e))) return;
      if (!drag) annotate.hover(toImage(e), scale);
    }
    if (viewerEl) {
      const x = e.clientX - viewerEl.getBoundingClientRect().left;
      edge = x < EDGE_PX ? 'left' : x > boxWidth - EDGE_PX ? 'right' : null;
    }
    overArrow = isOverArrowZone(e.clientX, e.clientY);
    if (swipe && movesPress(swipe.press, e)) {
      swipe.atX = e.clientX;
      swipe.atY = e.clientY;
    }
    if (!drag || !movesPress(drag.press, e) || !shown) return;
    pan = clampPan(
      { x: drag.pan.x + e.clientX - drag.x, y: drag.pan.y + e.clientY - drag.y },
      shown.width * scale,
      shown.height * scale,
      boxWidth,
      boxHeight,
    );
  }

  /**
   * A double-click anywhere in the viewer, while a picture is open, switches
   * between full screen and a regular window (as the titlebar's maximize
   * button and F11 do). Not on a button (the error message's).
   */
  function onDoubleClick(e: MouseEvent) {
    // Annotating, a double-click is two clicks on the shapes.
    if (annotate.annot) return;
    if (e.button !== 0 || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    if (!shown || (e.target instanceof Element && e.target.closest('button'))) return;
    e.preventDefault();
    // A double-click selects text: none may stay (else it shows in a Settings
    // window opened later).
    window.getSelection()?.removeAllRanges();
    toggleFullScreen();
  }

  function onPointerUp(e: PointerEvent) {
    if (drag && endsPress(drag.press, e)) drag = null;
    if (swipe && endsPress(swipe.press, e)) {
      // The release's own place when it is the pointer that pressed (another
      // one's may lag behind the moves).
      if (e.pointerId === swipe.press.pointerId) {
        swipe.atX = e.clientX;
        swipe.atY = e.clientY;
      }
      const step = swipeStep(swipe.atX - swipe.x, swipe.atY - swipe.y);
      swipe = null;
      if (step) go(step);
    }
    annotate.pointerUp(e);
  }

  /**
   * A press taken away (the window lost the pointer): no swipe from it.
   */
  function onPointerCancel(e: PointerEvent) {
    swipe = null;
    onPointerUp(e);
  }

  // --- Annotate -------------------------------------------------------------
  // Shapes drawn over the picture (lib/client/annotate.ts: an outlined
  // rectangle, a blur, an arrow), each editable until saved, with undo / redo;
  // Save writes them into the picture's file (after a question), Save as...
  // into a new one. While annotating: no previous / next, no double-click full
  // screen, the wheel still zooms, the middle button moves the picture. The
  // session itself: lib/client/annotateSession.svelte.ts; this page gives it
  // the picture and the pointer's positions in the picture's own pixels.

  const annotate = new AnnotateSession({
    picturePath: () => (shown && hasOwnSize ? currentPath : ''),
    readBytes: readPictureBytes,
    afterSaved,
    showError: (message) => (errorMsg = message),
    takenElsewhere,
    t: context.t.bind(context),
  });

  /**
   * A pointer position in the picture's own pixels.
   */
  function toImage(e: { clientX: number; clientY: number }): Point {
    if (!viewerEl || !shown) return { x: 0, y: 0 };
    const rect = viewerEl.getBoundingClientRect();
    const left = rect.left + rect.width / 2 + drawnPan.x - (shown.width * scale) / 2;
    const top = rect.top + rect.height / 2 + drawnPan.y - (shown.height * scale) / 2;
    return { x: (e.clientX - left) / scale, y: (e.clientY - top) / scale };
  }

  /**
   * The bytes of the picture at `source`, from its file (the main process
   * reads only a file the page may show). Throws when there are none.
   */
  async function readPictureBytes(source: string): Promise<Uint8Array> {
    const raw = await window.tweakable?.viewer?.imageBytes?.(source);
    if (!raw) throw new Error('no bytes');
    return new Uint8Array(raw);
  }

  /**
   * A save of the picture at `source` ended (the main process's answer): the
   * saved file is shown in its place - unless another picture came meanwhile
   * (its neighbors follow: it may be in another folder) - and said; `failed`
   * when it could not be written.
   */
  async function afterSaved(
    result: { path?: unknown; error?: unknown } | undefined,
    source: string,
    failed: string,
  ) {
    if (result?.path) {
      const saved = String(result.path);
      // A name chosen again (or Save over) replaced that file.
      fileChanged(saved);
      if (currentPath === source) await showImage(saved, { stay: true });
      showNote(
        context.t(
          `Saved: ${fileName(saved)}`,
          `Enregistrée : ${fileName(saved)}`,
          `Gespeichert: ${fileName(saved)}`,
          `Guardado: ${fileName(saved)}`,
          `保存しました：${fileName(saved)}`,
        ),
        2500,
      );
    } else if (result?.error) {
      errorMsg = failed;
    }
  }

  /**
   * The files this page saved over (Annotate > Save, or a name chosen again in
   * a save dialog), each with a count: their URL gets it, so no copy of the
   * old picture (the browser's, the decoded neighbors) is shown again, even
   * saved within the same millisecond at the same size (the main process's
   * URL already carries the file's version). The twk-image: protocol ignores
   * the query.
   */
  const changedFiles: Record<string, number> = {};

  function fileChanged(filePath: string) {
    changedFiles[filePath] = (changedFiles[filePath] ?? 0) + 1;
    ahead = {};
  }

  /**
   * The URL to show a file (window.tweakable.viewer.imageUrl), past any copy
   * of an older version of it.
   */
  async function imageUrlOf(filePath: string): Promise<string> {
    const url = String((await window.tweakable?.viewer?.imageUrl?.(filePath)) ?? '');
    const version = changedFiles[filePath];
    if (!version || !url.startsWith('twk-image:')) return url;
    return `${url}${url.includes('?') ? '&' : '?'}saved=${version}`;
  }

  /**
   * Full screen, the pointer hides after POINTER_HIDE_MS without moving over
   * the picture, and comes back with the next move. Never over a previous /
   * next arrow's zone: the arrow stays, ready for the next click.
   */
  let pointerIdle = $state(false);
  let pointerTimer: ReturnType<typeof setTimeout> | undefined;
  const POINTER_HIDE_MS = 2000;

  /**
   * Is the pointer over a previous / next arrow's zone (set as it moves).
   */
  let overArrow = false;

  /**
   * Is this point in the zone of the previous / next arrow on the edge the
   * pointer is near. By its place, not the element under the pointer: a zone
   * not shown yet lets the pointer through (its first move in finds the
   * picture).
   */
  function isOverArrowZone(x: number, y: number): boolean {
    if (!edge || !viewerEl) return false;
    const zone = viewerEl.querySelector(`.edge-arrow.is-${edge}`);
    if (!zone) return false;
    const r = zone.getBoundingClientRect();
    return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
  }

  function wakePointer() {
    pointerIdle = false;
    clearTimeout(pointerTimer);
    pointerTimer = setTimeout(() => {
      if (!overArrow) pointerIdle = true;
    }, POINTER_HIDE_MS);
  }

  // What the titlebar shows of the picture, and its zoom control's actions.
  $effect(() => {
    picture.name = shown?.name ?? '';
    picture.path = shown ? currentPath : '';
    picture.width = shown?.width ?? 0;
    picture.height = shown?.height ?? 0;
    picture.scale = scale;
    picture.zoomable = hasOwnSize;
  });

  /**
   * Counts the images asked for, so a slow one never replaces a newer one.
   */
  let requested = 0;

  /**
   * Has the window shown what the page just painted: the main process puts it
   * full screen, in front.
   */
  async function showWindow(mine: number, hadPicture: boolean) {
    // A window already open on a picture stays as it is (where it is, full
    // screen or not): the main process only brings it to the front. An open
    // window with no picture (a launch from the app menu) is treated as a
    // hidden one.
    const keep = hadPicture && !!(await window.tweakable?.viewer?.isOpen?.());
    if (mine !== requested) return;
    // Else drawn for the full screen window it is about to be (no titlebar),
    // before it shows: the main process confirms, or says otherwise.
    if (!keep) viewerMode.fullScreen = true;
    windowPending = true;
    await tick();
    await painted();
    if (mine !== requested) return;
    windowPending = false;
    window.tweakable?.viewer?.shown?.(keep);
  }

  /**
   * An opened image asked for the window, which is not shown yet: a previous /
   * next taken meanwhile (it supersedes that image) asks for it instead.
   */
  let windowPending = false;

  /**
   * The image being read, once that takes longer than SLOW_LOAD_MS: its file
   * name, shown with a spinner ('' = none).
   */
  let loadingName = $state('');
  const SLOW_LOAD_MS = 700;

  /**
   * Decode the image at this path, then show it in place of the current one.
   */
  async function showImage(filePath: string, { stay = false } = {}) {
    const mine = ++requested;
    // Was a picture on screen when this one was asked (showWindow)?
    const hadPicture = !!shown;
    const name = fileName(filePath);
    // Slow (a sleeping external drive, a network folder): say so, and an
    // opened image no longer waits hidden - the window shows with the note.
    const slowTimer = setTimeout(() => {
      if (mine !== requested) return;
      loadingName = name;
      if (!stay || windowPending) void showWindow(mine, hadPicture);
    }, SLOW_LOAD_MS);
    const url = await imageUrlOf(filePath);
    // A neighbor decoded ahead is ready at once.
    const img = (url && ahead[url]) || new Image();
    try {
      if (!url) throw new Error('no URL');
      if (!img.src) img.src = url;
      await img.decode();
    } catch {
      clearTimeout(slowTimer);
      if (mine !== requested) return;
      loadingName = '';
      errorMsg = context.t(
        `This file cannot be shown as an image: ${name}.`,
        `Ce fichier ne peut pas être affiché comme une image : ${name}.`,
        `Diese Datei kann nicht als Bild angezeigt werden: ${name}.`,
        `Este archivo no se puede mostrar como imagen: ${name}.`,
        `このファイルは画像として表示できません：${name}。`,
      );
      shown = null;
      nav = { prev: null, next: null };
      // Previous / next landed on a broken file: still in its folder, so
      // they go on from it.
      currentPath = stay ? filePath : '';
      if (stay) void refreshNeighbors(filePath);
      if (!stay || windowPending) await showWindow(mine, hadPicture);
      return;
    }
    clearTimeout(slowTimer);
    if (mine !== requested) return;
    loadingName = '';
    shown = { url, name, width: img.naturalWidth, height: img.naturalHeight };
    resetZoom();
    errorMsg = '';
    currentPath = filePath;
    // Its file's size, for the full screen bottom bar.
    picture.bytes = -1;
    void window.tweakable?.viewer?.fileSize?.(filePath).then((n: unknown) => {
      if (currentPath === filePath) picture.bytes = typeof n === 'number' ? n : -1;
    });
    // Kept decoded: it becomes a neighbor of the next one.
    ahead = { ...ahead, [url]: img };
    void refreshNeighbors(filePath);
    // Previous / next keep the window as it is (full screen or not).
    if (!stay || windowPending) await showWindow(mine, hadPicture);
  }

  /**
   * The picture on screen (its path), and the previous / next images of its
   * folder in the Sort menu's order (electron/folder.cjs; null at an end).
   */
  let currentPath = $state('');
  let nav = $state<{ prev: string | null; next: string | null }>({ prev: null, next: null });

  /**
   * The neighbors, decoded ahead (by URL), so previous / next show at once.
   */
  let ahead: Record<string, HTMLImageElement> = {};

  async function refreshNeighbors(filePath: string) {
    const r = await window.tweakable?.viewer?.neighbors?.(filePath);
    if (filePath !== currentPath) return;
    nav = { prev: r?.prev ?? null, next: r?.next ?? null };
    // Only the current picture and its neighbors stay decoded.
    const kept: Record<string, HTMLImageElement> = {};
    if (shown && ahead[shown.url]) kept[shown.url] = ahead[shown.url];
    for (const p of [nav.prev, nav.next]) {
      if (!p) continue;
      const url = await imageUrlOf(p);
      if (!url) continue;
      let im = ahead[url];
      if (!im) {
        im = new Image();
        im.src = url;
        im.decode().catch(() => {});
      }
      kept[url] = im;
    }
    if (filePath === currentPath) ahead = kept;
  }

  // Another order (the Sort menu): other neighbors.
  $effect(() => {
    void viewerSort.by;
    void viewerSort.descending;
    const path = untrack(() => currentPath);
    if (path) void refreshNeighbors(path);
  });

  /**
   * Show the previous (-1) or next (1) image of the folder; at an end, say so.
   */
  function go(step: -1 | 1) {
    if (!currentPath) return;
    const target = step < 0 ? nav.prev : nav.next;
    if (!target) {
      showNote(
        step < 0
          ? context.t(
              'First image',
              'Première image',
              'Erstes Bild',
              'Primera imagen',
              '最初の画像',
            )
          : context.t(
              'Last image',
              'Dernière image',
              'Letztes Bild',
              'Última imagen',
              '最後の画像',
            ),
      );
      return;
    }
    void showImage(target, { stay: true });
  }

  /**
   * Convert > To ... and Resize > ...: a new image made from the picture on
   * screen (decoded again from its file by `make`, lib/client/convert.ts),
   * saved where the user says (the main process's save dialog, in the
   * picture's folder, under `fileName(format)`). The saved file then replaces
   * the picture on screen, the window staying as it is.
   */
  async function saveNewImage(job: {
    purpose: 'convert' | 'resize';
    busyNote: string;
    failed: string;
    make: (
      bytes: Uint8Array,
      source: string,
    ) => Promise<{ bytes: Uint8Array; format: ConvertFormat }>;
    fileName: (source: string, format: ConvertFormat) => string;
  }) {
    const source = currentPath;
    if (!shown || !source || picture.busy) return;
    picture.busy = true;
    // Said at once (a big picture takes a moment), and painted before the
    // work starts.
    showNote(job.busyNote, 60_000);
    await tick();
    await painted();
    try {
      let made: { bytes: Uint8Array; format: ConvertFormat };
      try {
        made = await job.make(await readPictureBytes(source), source);
      } catch {
        zoomNote = '';
        errorMsg = job.failed;
        return;
      }
      zoomNote = '';
      const result = await window.tweakable?.viewer?.saveConverted?.({
        purpose: job.purpose,
        sourcePath: source,
        fileName: job.fileName(source, made.format),
        extension: formatInfo(made.format).extension,
        bytes: made.bytes,
      });
      await afterSaved(
        result,
        source,
        context.t(
          'The new image could not be saved.',
          "La nouvelle image n'a pas pu être enregistrée.",
          'Das neue Bild konnte nicht gespeichert werden.',
          'No se pudo guardar la nueva imagen.',
          '新しい画像を保存できませんでした。',
        ),
      );
    } finally {
      picture.busy = false;
    }
  }

  /**
   * File > Save as... (Ctrl / Cmd + Shift + S): while annotating, the
   * annotated picture (the toolbar's Save as...); else a copy of the picture's
   * file, its bytes as they are (the main process's save dialog, in its folder
   * under its own name). The saved file then replaces the picture on screen,
   * as after Convert.
   */
  async function savePictureAs() {
    if (!canSaveAs()) return;
    if (annotate.annot) {
      await annotate.saveAnnotated(false);
      return;
    }
    const source = currentPath;
    if (!shown || !source) return;
    picture.busy = true;
    try {
      const result = await window.tweakable?.viewer?.saveCopy?.(source);
      await afterSaved(
        result,
        source,
        context.t(
          'The image could not be saved.',
          "L'image n'a pas pu être enregistrée.",
          'Das Bild konnte nicht gespeichert werden.',
          'No se pudo guardar la imagen.',
          '画像を保存できませんでした。',
        ),
      );
    } finally {
      picture.busy = false;
    }
  }

  /**
   * File > Print...: the picture the print sheet shows while the print dialog
   * is open (null = no sheet), and its <img>.
   */
  let printSheet = $state<{ url: string; name: string } | null>(null);
  let printImg = $state<HTMLImageElement | undefined>();

  /**
   * File > Print... (Ctrl / Cmd + P): the picture's file as it is on screen
   * (upright, the first frame of an animation), alone on the paper and fitted
   * to it (the print sheet), the paper starting in the picture's orientation
   * (printLandscape). The window prints itself (window.tweakable.viewer.print,
   * electron/print.cjs): the system's print dialog, over the window - or,
   * with no printer installed, the same sheet saved as a PDF.
   */
  async function printPicture() {
    if (!canPrint() || !shown) return;
    const current = shown;
    const source = currentPath;
    // An earlier failure's message is about another try.
    errorMsg = '';
    picture.busy = true;
    printSheet = { url: current.url, name: current.name };
    try {
      await tick();
      // Decoded before the dialog: what it prints is ready.
      await printImg?.decode().catch(() => {});
      const result = await window.tweakable?.viewer?.print?.({
        landscape: printLandscape(current.width, current.height),
        sourcePath: source,
      });
      if (result?.printed) {
        showNote(
          context.t(
            `Sent to the printer: ${current.name}`,
            `Envoyée à l'imprimante : ${current.name}`,
            `An den Drucker gesendet: ${current.name}`,
            `Enviado a la impresora: ${current.name}`,
            `プリンターに送信しました：${current.name}`,
          ),
          2400,
        );
      } else if (result?.saved) {
        showNote(
          context.t(
            `Saved as a PDF: ${result.saved}`,
            `Enregistrée en PDF : ${result.saved}`,
            `Als PDF gespeichert: ${result.saved}`,
            `Guardado como PDF: ${result.saved}`,
            `PDFとして保存しました：${result.saved}`,
          ),
          2400,
        );
      } else if (result?.error) {
        errorMsg = context.t(
          'The image could not be printed.',
          "L'image n'a pas pu être imprimée.",
          'Das Bild konnte nicht gedruckt werden.',
          'No se pudo imprimir la imagen.',
          '画像を印刷できませんでした。',
        );
      }
    } finally {
      printSheet = null;
      picture.busy = false;
    }
  }

  /**
   * Move `node` to the end of <body>: the print sheet, so that on paper it is
   * the only thing shown (everything else in <body> is hidden there).
   */
  function toBody(node: HTMLElement) {
    document.body.appendChild(node);
    return { destroy: () => node.remove() };
  }

  /**
   * Convert > To ...: the picture encoded in `format`.
   */
  function convertPicture(format: ConvertFormat) {
    const { name } = formatInfo(format);
    return saveNewImage({
      purpose: 'convert',
      busyNote: context.t(
        'Converting...',
        'Conversion...',
        'Wird konvertiert...',
        'Convirtiendo...',
        '変換しています...',
      ),
      failed: context.t(
        `This image could not be converted to ${name}.`,
        `Cette image n'a pas pu être convertie en ${name}.`,
        `Dieses Bild konnte nicht in ${name} konvertiert werden.`,
        `No se pudo convertir esta imagen a ${name}.`,
        `この画像を${name}に変換できませんでした。`,
      ),
      make: async (bytes, source) => ({
        bytes: await convertImage(bytes, source, format, boxWidth, boxHeight),
        format,
      }),
      fileName: (source) => convertedFileName(source, format),
    });
  }

  /**
   * Resize > ...: the picture at `percent` of its own size, in its own format
   * (lib/client/resize.ts: Lanczos-3).
   */
  function resizePicture(percent: number) {
    return saveNewImage({
      purpose: 'resize',
      busyNote: context.t(
        'Resizing...',
        'Redimensionnement...',
        'Größe wird geändert...',
        'Cambiando el tamaño...',
        'サイズを変更しています...',
      ),
      failed: context.t(
        `This image could not be resized to ${percent}%.`,
        `Cette image n'a pas pu être redimensionnée à ${percent} %.`,
        `Die Größe dieses Bildes konnte nicht auf ${percent} % geändert werden.`,
        `No se pudo cambiar el tamaño de esta imagen al ${percent}%.`,
        `この画像を${percent}%にサイズ変更できませんでした。`,
      ),
      make: (bytes, source) => resizeImage(bytes, source, percent),
      fileName: (source, format) => resizedFileName(source, percent, formatInfo(format).extension),
    });
  }

  /**
   * Near which side edge the pointer is (the arrows there show), if any.
   * EDGE_PX is also the width of an arrow's zone (`.edge-arrow`).
   */
  let edge = $state<'left' | 'right' | null>(null);
  const EDGE_PX = 120;

  /**
   * The window is about to hide (on Linux it just did): clear the picture and
   * say when that is painted, so the next show never starts with a frame of
   * this one.
   */
  async function clearForHide() {
    // The main process asks only when nothing waits to be saved.
    await annotate.stop(true);
    requested++;
    windowPending = false;
    loadingName = '';
    shown = null;
    currentPath = '';
    nav = { prev: null, next: null };
    resetZoom();
    errorMsg = '';
    await tick();
    await painted();
    window.tweakable?.viewer?.cleared?.();
  }

  /**
   * ESC closes the picture (hides the window) or leaves full screen, as the
   * user chose (viewerKeys.escape). Not when something else used it (the
   * Settings modal closing, a menu, annotating).
   */
  function onKeydown(e: KeyboardEvent) {
    if (e.defaultPrevented) return;
    // The question before discarding annotations: ESC keeps them.
    if (annotate.discardBox) {
      if (e.key === 'Escape') {
        e.preventDefault();
        annotate.discardBox.resolve(false);
      }
      return;
    }
    if (annotate.onKey(e)) return;
    if (annotate.annot && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) return;
    // ← / →: the previous / next image of the folder. Not while Settings or a
    // menu is open, nor in a text field.
    if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !e.ctrlKey && !e.metaKey) {
      if (e.altKey || e.shiftKey || !currentPath || takenElsewhere(e)) return;
      e.preventDefault();
      go(e.key === 'ArrowLeft' ? -1 : 1);
      return;
    }
    if (e.key !== 'Escape') return;
    // A titlebar menu is open: ESC closes it.
    if (document.querySelector(':popover-open')) return;
    if (doEscapeAction('the Esc key')) e.preventDefault();
  }

  /**
   * Close the window, leave full screen, or nothing: the user's choice for ESC
   * and the middle click (Settings > General; escapeAction in
   * lib/client/viewer.ts). `why` names the cause in the main process's log.
   * True when it did something.
   */
  function doEscapeAction(why: string): boolean {
    const action = escapeAction(viewerKeys.escape, viewerMode.fullScreen);
    if (action === 'none') return false;
    if (action === 'leave-full-screen') toggleFullScreen();
    else window.tweakable?.viewer?.close?.(why);
    return true;
  }

  /**
   * May a middle click (the mouse wheel's button) act as ESC now? Not while
   * annotating or asking about annotations, nor over a menu, Settings or a
   * text field.
   */
  function middleClickActs(e: MouseEvent): boolean {
    if (e.button !== 1 || e.defaultPrevented) return false;
    return !annotate.discardBox && !annotate.annot && !takenElsewhere(e);
  }

  /**
   * Whether this key / click belongs to something else than the picture: a
   * titlebar menu or Settings is open, or it is in a text field.
   */
  function takenElsewhere(e: Event): boolean {
    if (document.querySelector(':popover-open, [aria-modal="true"]')) return true;
    const t = e.target;
    return (
      t instanceof HTMLElement &&
      (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))
    );
  }

  /**
   * The middle button pressed: no auto-scroll, no paste (Linux); the click
   * itself acts (onAuxClick).
   */
  function onMiddleDown(e: MouseEvent) {
    if (middleClickActs(e)) e.preventDefault();
  }

  /**
   * A middle click does what ESC does, as the user chose.
   */
  function onAuxClick(e: MouseEvent) {
    if (!middleClickActs(e)) return;
    e.preventDefault();
    doEscapeAction('a click of the mouse wheel');
  }

  /**
   * A file opened with the app (a file manager, File > Open...): shown, once
   * any annotations not saved are discarded (else it is not opened).
   */
  async function openFromOutside(filePath: string) {
    if (!(await annotate.stop())) return;
    // Nothing may cover it (the Settings window closes).
    window.dispatchEvent(new Event(PICTURE_OPENED_EVENT));
    void showImage(filePath);
  }

  // The files the app was launched with, then any opened while it runs: the
  // first one is shown.
  onMount(() => {
    const stopFiles = window.tweakable?.onOpenFiles?.((paths: unknown[]) => {
      const first = paths.find((p): p is string => typeof p === 'string');
      if (!first) return;
      void openFromOutside(first);
    });
    // Hiding the window with annotations not saved: ask, then go on.
    const stopDiscard = window.tweakable?.viewer?.onConfirmDiscard?.(async () => {
      if (!(await annotate.stop())) return;
      window.tweakable?.viewer?.close?.('annotations discarded');
    });
    const stopClear = window.tweakable?.viewer?.onClear?.(() => void clearForHide());
    pictureActions.zoomBy = (factor) => zoomAt(factor, { x: 0, y: 0 });
    pictureActions.resetZoom = resetZoom;
    pictureActions.saveAs = () => void savePictureAs();
    pictureActions.print = () => void printPicture();
    pictureActions.convert = (format) => void convertPicture(format);
    pictureActions.resize = (percent) => void resizePicture(percent);
    pictureActions.annotate = () => void (annotate.annot ? annotate.stop() : annotate.start());
    // Not passive (it cancels the window's own zoom), and before the root
    // layout's listener.
    const el = viewerEl;
    el?.addEventListener('wheel', onWheel, { passive: false, capture: true });
    return () => {
      stopFiles?.();
      stopClear?.();
      stopDiscard?.();
      el?.removeEventListener('wheel', onWheel, { capture: true });
      pictureActions.zoomBy = () => {};
      pictureActions.resetZoom = () => {};
      pictureActions.saveAs = () => {};
      pictureActions.print = () => {};
      pictureActions.convert = () => {};
      pictureActions.resize = () => {};
      pictureActions.annotate = () => {};
      picture.name = '';
      picture.path = '';
      clearTimeout(zoomNoteTimer);
      clearTimeout(pointerTimer);
    };
  });

  followAppearancePrefs();
</script>

<svelte:window onkeydown={onKeydown} onmousedown={onMiddleDown} onauxclick={onAuxClick} />

<!-- The pointer events are the mouse's drag of the picture. -->
<main
  class="viewer"
  class:can-drag={canDrag}
  class:is-dragging={!!drag}
  class:pointer-idle={pointerIdle && viewerMode.fullScreen && !!shown && !drag && !annotate.annot}
  style:cursor={annotate.annot && !drag ? annotate.cursor : undefined}
  bind:this={viewerEl}
  bind:clientWidth={boxWidth}
  bind:clientHeight={boxHeight}
  onpointerdown={onPointerDown}
  onpointermove={onPointerMove}
  onpointerup={onPointerUp}
  onpointercancel={onPointerCancel}
  ondblclick={onDoubleClick}
  onpointerleave={() => {
    edge = null;
    overArrow = false;
  }}
  style:--viewer-bg={viewerLook.background}
  style:--viewer-ink={viewerInk(viewerLook.background)}
>
  {#if shown}
    <img
      class="picture"
      class:no-own-size={!hasOwnSize}
      src={shown.url}
      alt={shown.name}
      draggable="false"
      style={hasOwnSize
        ? `width:${shown.width * scale}px;height:${shown.height * scale}px;` +
          `transform:translate(${drawnPan.x}px,${drawnPan.y}px)`
        : undefined}
    />
  {:else if !viewerMode.fullScreen}
    <!-- Full screen shows only a picture (none while the window hides). -->
    <div class="empty">
      <button class="ui-btn open-btn" type="button" onclick={openImagePicker}>
        {context.t(
          'Open an image...',
          'Ouvrir une image...',
          'Ein Bild öffnen...',
          'Abrir una imagen...',
          '画像を開く...',
        )}
      </button>
    </div>
  {/if}

  {#if loadingName}
    <!-- A slow image (a sleeping drive...): over the previous one, if any. -->
    <div class="loading" role="status">
      <span class="spinner" aria-hidden="true"></span>
      <span class="loading-name">
        {context.t(
          `Loading ${loadingName}...`,
          `Chargement de ${loadingName}...`,
          `${loadingName} wird geladen...`,
          `Cargando ${loadingName}...`,
          `${loadingName}を読み込んでいます...`,
        )}
      </span>
    </div>
  {/if}

  {#if shown && annotate.annot && annotate.source}
    <AnnotateLayer
      shapes={annotate.shapes}
      selected={annotate.selected}
      width={annotate.annot.width}
      height={annotate.annot.height}
      {scale}
      panX={drawnPan.x}
      panY={drawnPan.y}
      blurs={annotate.source.blurs}
    />
    <AnnotateToolbar
      tool={annotate.tool}
      color={annotate.color}
      thicknessStep={annotate.step}
      styled={annotate.tool !== 'blur' ||
        annotate.shapes.some((s) => s.id === annotate.selected && s.kind !== 'blur')}
      canUndo={annotate.canUndo}
      canRedo={annotate.canRedo}
      canDelete={annotate.selected !== null}
      canSave={annotate.dirty}
      canSaveOver={!!formatOfPath(currentPath)}
      saveOverTitle={formatOfPath(currentPath)
        ? context.t(
            `Save into ${shown.name} (it is replaced)`,
            `Enregistrer dans ${shown.name} (elle est remplacée)`,
            `In ${shown.name} speichern (wird ersetzt)`,
            `Guardar en ${shown.name} (se reemplaza)`,
            `${shown.name}に保存（置き換えられます）`,
          )
        : context.t(
            'This type of image cannot be saved again: use Save as...',
            "Ce type d'image ne peut pas être réenregistré : utilisez Enregistrer sous...",
            'Diese Bildart kann nicht erneut gespeichert werden: Nutze „Speichern unter...“',
            'Este tipo de imagen no se puede volver a guardar: usa Guardar como...',
            'この種類の画像は上書き保存できません：「名前を付けて保存...」を使ってください。',
          )}
      busy={annotate.saving}
      isMac={window.tweakable?.platform === 'darwin'}
      onTool={(tool) => annotate.setTool(tool)}
      onColor={(color) => annotate.setColor(color)}
      onThickness={(step) => annotate.setThickness(step)}
      onUndo={() => annotate.undo()}
      onRedo={() => annotate.redo()}
      onDelete={() => annotate.deleteSelected()}
      onSave={() => void annotate.saveAnnotated(true)}
      onSaveAs={() => void annotate.saveAnnotated(false)}
      onStop={() => void annotate.stop()}
    />
  {/if}

  {#if annotate.discardBox}
    <DiscardDialog onanswer={(discard) => annotate.discardBox?.resolve(discard)} />
  {/if}

  <!--
    Previous / next, near the side edges (the arrow keys do the same). Both
    show while the folder holds another image: at an end, that side's arrow
    is inactive (a click says "First image" / "Last image", as the keys do).
  -->
  {#if currentPath && (nav.prev || nav.next) && !annotate.annot}
    <EdgeArrows
      hasPrev={!!nav.prev}
      hasNext={!!nav.next}
      shownAt={pointerIdle ? null : edge}
      width={EDGE_PX}
      ongo={go}
    />
  {/if}

  {#if zoomNote}
    <div class="zoom-note" aria-live="polite">{zoomNote}</div>
  {/if}

  {#if errorMsg}
    <!-- Keyed on the message: each new one slides in again. -->
    {#key errorMsg}
      <div class="error-pill" role="alert">
        <span>{errorMsg}</span>
        <button
          class="ui-icon-btn"
          type="button"
          aria-label={context.t('Dismiss', 'Fermer', 'Schließen', 'Cerrar', '閉じる')}
          onclick={() => (errorMsg = '')}>&times;</button
        >
      </div>
    {/key}
  {/if}
</main>

{#if printSheet}
  <!-- File > Print...: on paper, only this (moved to the end of <body>). -->
  <div class="print-sheet" use:toBody>
    <img bind:this={printImg} src={printSheet.url} alt={printSheet.name} />
  </div>
{/if}

<style>
  /*
   * Fill the app area below the titlebar (the root layout's .app-content, a
   * flex box) with the viewer's plain background.
   */
  .viewer {
    --viewer-bg: #141414;
    position: relative;
    flex: 1;
    width: 100%;
    height: 100%;
    min-height: 0;
    overflow: hidden;
    display: flex;
    align-items: center;
    justify-content: center;
    background: var(--viewer-bg);
    font-family: system-ui, sans-serif;
    /* A double-click here switches full screen: it never selects text. */
    user-select: none;
  }
  .picture {
    display: block;
    flex: none;
    user-select: none;
  }
  /* A picture bigger than the area is moved by dragging it. */
  .viewer.can-drag {
    cursor: grab;
  }
  .viewer.is-dragging {
    cursor: grabbing;
  }
  .viewer.pointer-idle {
    cursor: none;
  }
  /* An image with no size of its own (an SVG): fit it to the area. */
  .picture.no-own-size {
    width: 100%;
    height: 100%;
    object-fit: contain;
  }
  .empty {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 18px;
    margin: 0 24px;
  }
  /*
   * In the color that reads on the viewer's background (--viewer-ink: light
   * on a dark one, dark on a light one), whatever the app's theme.
   */
  .open-btn {
    padding: 7px 16px;
    font-size: 0.95rem;
    color: var(--viewer-ink);
    border-color: color-mix(in srgb, var(--viewer-ink) 40%, transparent);
  }
  .open-btn:hover:not(:disabled) {
    background: color-mix(in srgb, var(--viewer-ink) 10%, transparent);
    border-color: color-mix(in srgb, var(--viewer-ink) 60%, transparent);
  }

  /*
   * A slow image: a spinner and its name, centered, on a dark pill that reads
   * over any background or picture.
   */
  .loading {
    position: absolute;
    left: 50%;
    top: 50%;
    transform: translate(-50%, -50%);
    display: flex;
    align-items: center;
    gap: 12px;
    max-width: calc(100% - 48px);
    padding: 10px 18px;
    border-radius: 999px;
    background: rgba(20, 20, 20, 0.78);
    color: #f0f0f2;
    font-size: 0.95rem;
    pointer-events: none;
  }
  .loading-name {
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .spinner {
    flex: 0 0 auto;
    width: 18px;
    height: 18px;
    border: 2px solid rgba(240, 240, 242, 0.25);
    border-top-color: #f0f0f2;
    border-radius: 50%;
    animation: spin 0.8s linear infinite;
  }
  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .spinner {
      animation-duration: 2.4s;
    }
  }
  /* The zoom, said for a moment at the bottom of the area. */
  .zoom-note {
    position: absolute;
    left: 50%;
    bottom: 28px;
    transition: bottom 0.14s ease;
    transform: translateX(-50%);
    padding: 6px 14px;
    border-radius: 999px;
    background: rgba(20, 20, 20, 0.78);
    color: #f0f0f2;
    font-size: 0.95rem;
    font-variant-numeric: tabular-nums;
    pointer-events: none;
  }
  /* Full screen, above the bottom bar while it shows. */
  :global(html.viewer-bars-revealed) .zoom-note {
    bottom: 56px;
  }

  /*
   * A file that could not be shown, until dismissed (or replaced by the next
   * message).
   */
  .error-pill {
    position: fixed;
    left: 50%;
    bottom: 24px;
    transform: translateX(-50%);
    /* Above the settings window (1000), below a right-click menu (1100). */
    z-index: 1050;
    max-width: min(720px, calc(100% - 32px));
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 12px 12px 12px 22px;
    font-size: 1.05rem;
    font-weight: 600;
    line-height: 1.35;
    color: #fff;
    background: var(--danger);
    border-radius: 14px;
    box-shadow: 0 8px 28px rgba(0, 0, 0, 0.3);
    /* Slides up into view, so a new message catches the eye. */
    animation: error-pill-in 0.25s ease-out;
  }
  @keyframes error-pill-in {
    from {
      opacity: 0;
      transform: translate(-50%, 12px);
    }
  }
  .error-pill .ui-icon-btn {
    color: #fff;
    font-size: 1.25rem;
  }

  /*
   * File > Print...: the print sheet is never on screen. On paper it is all
   * there is: the rest of <body> is hidden (the window's ring too), and the
   * picture fills the page's printable area, its shape kept, centered.
   */
  .print-sheet {
    display: none;
  }
  @media print {
    :global(body > :not(.print-sheet)) {
      display: none !important;
    }
    :global(html::after) {
      content: none !important;
    }
    .print-sheet {
      display: block;
      position: fixed;
      inset: 0;
    }
    .print-sheet img {
      display: block;
      width: 100%;
      height: 100%;
      object-fit: contain;
    }
  }
</style>
