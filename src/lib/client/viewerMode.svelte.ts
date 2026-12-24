// SPDX-License-Identifier: LicenseRef-Tweakable
// Copyright (c) Tweakable - https://tweakable.app/license
//==============================================================================
// What the viewer's parts share: the window's mode, the picture on screen, and
// what the titlebar can ask of it.
//
// - viewerMode: is the window full screen? The root layout then draws the
//   titlebar as a bar that shows near the top edge, and the viewer page draws
//   no hint (a full screen window only ever shows a picture). The main process
//   says when it changes (window.tweakable.viewer, electron/preload.cjs).
// - picture: the image on screen, as the titlebar shows it (its name, the
//   scale it is shown at). The viewer page keeps it up to date.
// - pictureActions: the titlebar's zoom control, its File > Save as... and
//   Print..., its Convert and Resize menus and its Annotate button act on the
//   picture through these; the viewer page puts its own functions in.
// - canSaveAs / canPrint / closeViewerWindow: File > Save as... and File >
//   Print... allowed now? and File > Close.
// - viewerLook: the background color around the picture (Settings >
//   Appearance), kept by the main process.
// - viewerKeys: what the Esc key (and the wheel click) does (Settings >
//   General), kept by the main process.
// - viewerSort: the order previous / next go through the picture's folder
//   (the Sort menu), kept by the main process.
//==============================================================================

import type { ConvertFormat } from './convert';
import {
  DEFAULT_ESCAPE_MODE,
  DEFAULT_VIEWER_BACKGROUND,
  type EscapeMode,
  normalizeEscapeMode,
  normalizeViewerBackground,
} from './viewer';

/**
 * The window event the viewer page sends when an image is opened with the app
 * (a file manager's double-click, File > Open...): what covers the picture
 * (the Settings window) closes on it.
 */
export const PICTURE_OPENED_EVENT = 'viewer:picture-opened';

/**
 * Is the window full screen (showing an opened image)?
 */
export const viewerMode = $state({ fullScreen: false });

/**
 * The background color around the picture (Settings > Appearance), as the main
 * process keeps it.
 */
export const viewerLook = $state({ background: DEFAULT_VIEWER_BACKGROUND });

/**
 * Follow the background color: call once, from the root layout. Returns the
 * function that stops following.
 */
export function followViewerBackground(): () => void {
  const bridge = window.tweakable?.viewer;
  if (!bridge?.getBackground) return () => {};
  void bridge
    .getBackground()
    .then((c: unknown) => (viewerLook.background = normalizeViewerBackground(c)));
  return (
    bridge.onBackground?.((c: string) => (viewerLook.background = normalizeViewerBackground(c))) ??
    (() => {})
  );
}

/**
 * The order previous / next go through the picture's folder (the Sort menu),
 * as the main process keeps it (electron/folder.cjs).
 */
export interface ViewerSort {
  by: 'name' | 'modified' | 'size' | 'type';
  descending: boolean;
}

export const viewerSort = $state<ViewerSort>({ by: 'name', descending: false });

/**
 * A sort from the main process, kept only when valid.
 */
function takeSort(v: unknown): void {
  const s = v && typeof v === 'object' ? (v as Partial<ViewerSort>) : {};
  if (s.by && ['name', 'modified', 'size', 'type'].includes(s.by)) viewerSort.by = s.by;
  viewerSort.descending = s.descending === true;
}

/**
 * Follow the sort: call once, from the root layout. Returns the function that
 * stops following.
 */
export function followViewerSort(): () => void {
  const bridge = window.tweakable?.viewer;
  if (!bridge?.getSort) return () => {};
  void bridge.getSort().then(takeSort);
  return bridge.onSort?.(takeSort) ?? (() => {});
}

/**
 * What the Esc key and the wheel click do (Settings > General > Esc key and
 * wheel click), as the main process keeps it.
 */
export const viewerKeys = $state<{ escape: EscapeMode }>({ escape: DEFAULT_ESCAPE_MODE });

function takeEscape(v: unknown): void {
  viewerKeys.escape = normalizeEscapeMode(v);
}

/**
 * Follow the Esc mode: call once, from the root layout. Returns the function
 * that stops following.
 */
export function followViewerKeys(): () => void {
  const bridge = window.tweakable?.viewer;
  if (!bridge?.getEscape) return () => {};
  void bridge.getEscape().then(takeEscape);
  return bridge.onEscape?.(takeEscape) ?? (() => {});
}

/**
 * Change what the Esc key and the wheel click do: kept by the main process.
 */
export function setViewerEscape(mode: EscapeMode): void {
  takeEscape(mode);
  void window.tweakable?.viewer?.setEscape?.(mode);
}

/**
 * Change the sort (the Sort menu): kept by the main process, which says it
 * back (onSort).
 */
export function setViewerSort(change: Partial<ViewerSort>): void {
  const next = { ...viewerSort, ...change };
  takeSort(next);
  void window.tweakable?.viewer?.setSort?.(next);
}

/**
 * Pick the background color (Settings > Appearance): shown at once, kept by
 * the main process.
 */
export async function setViewerBackground(color: string): Promise<void> {
  viewerLook.background = normalizeViewerBackground(color);
  const kept = await window.tweakable?.viewer?.setBackground?.(viewerLook.background);
  if (typeof kept === 'string') viewerLook.background = normalizeViewerBackground(kept);
}

/**
 * The picture on screen: its file name ('' = none) and path, its own size (0 x
 * 0 = none of its own), its file's size in bytes (-1 = not known yet), the
 * scale it is shown at (1 = its real size), whether it can be zoomed (an image
 * with no size of its own cannot), whether a new image is being made from it
 * (Convert, Resize), whether it is being annotated (Annotate) and whether
 * those annotations wait to be saved.
 */
export const picture = $state({
  name: '',
  path: '',
  width: 0,
  height: 0,
  bytes: -1,
  scale: 1,
  zoomable: false,
  busy: false,
  annotating: false,
  annotationsUnsaved: false,
});

/**
 * What the titlebar asks of the picture: zoom by a factor (around the middle
 * of the window), go back to the scale it opened at, save it as another file
 * (File > Save as...), print it (File > Print...), convert it to another
 * format (Convert > To ...), resize it (Resize > a percent) or start / stop
 * annotating it (Annotate).
 * The viewer page sets them; until then they do nothing.
 */
export const pictureActions: {
  zoomBy: (factor: number) => void;
  resetZoom: () => void;
  saveAs: () => void;
  print: () => void;
  convert: (format: ConvertFormat) => void;
  resize: (percent: number) => void;
  annotate: () => void;
} = {
  zoomBy: () => {},
  resetZoom: () => {},
  saveAs: () => {},
  print: () => {},
  convert: () => {},
  resize: () => {},
  annotate: () => {},
};

/**
 * May File > Save as... (Ctrl / Cmd + Shift + S) save now? With a picture,
 * no new image being made, and while annotating only once there are
 * annotations to save.
 */
export function canSaveAs(): boolean {
  return !!picture.path && !picture.busy && (!picture.annotating || picture.annotationsUnsaved);
}

/**
 * May File > Print... (Ctrl / Cmd + P) print now? With a picture, none being
 * made or printed, and not while annotating (the picture's file is printed,
 * not the shapes over it).
 */
export function canPrint(): boolean {
  return !!picture.path && !picture.busy && !picture.annotating;
}

/**
 * File > Close (Ctrl / Cmd + W): close the window, as its close button does
 * (the app keeps running; annotations not saved are asked about first).
 */
export function closeViewerWindow(): void {
  window.tweakable?.viewer?.close?.('File > Close');
}

/**
 * Let the user pick an image to open (File > Open..., Ctrl + O, the button of
 * the empty window): the main process shows the file picker and hands the
 * picked file over like one opened with the app.
 */
export function openImagePicker(): void {
  void window.tweakable?.viewer?.pickImage?.();
}

/**
 * Switch between full screen and a regular window (the titlebar's maximize
 * button while full screen, F11).
 */
export function toggleFullScreen(): void {
  window.tweakable?.viewer?.toggleFullScreen?.();
}

/**
 * Follow the window's full screen state: call once, from the root layout.
 * Returns the function that stops following.
 */
export function followViewerMode(): () => void {
  const bridge = window.tweakable?.viewer;
  if (!bridge?.onFullScreen) return () => {};
  // The first answer may come late: it never undoes what happened meanwhile
  // (the page drawing for an opened image, the main process telling a change).
  const before = viewerMode.fullScreen;
  let told = false;
  void bridge.isFullScreen?.().then((full: unknown) => {
    if (!told && viewerMode.fullScreen === before) viewerMode.fullScreen = !!full;
  });
  return bridge.onFullScreen((full: boolean) => {
    told = true;
    viewerMode.fullScreen = full;
  });
}

/**
 * Resolves once what the page just changed is on screen: after two animation
 * frames, or after a short wait if frames do not come (a hidden window may get
 * none).
 */
export function painted(): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, 50);
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        clearTimeout(timer);
        resolve();
      }),
    );
  });
}
