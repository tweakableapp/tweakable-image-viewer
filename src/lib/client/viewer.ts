// SPDX-License-Identifier: LicenseRef-Tweakable
// Copyright (c) Tweakable - https://tweakable.app/license
//==============================================================================
// viewer.ts - the viewer's pure helpers: how big an image is shown, zooming
// and moving it, and its file name.
//
// The rule: an image bigger than the screen is scaled down so all of it is
// visible; a smaller one is shown at its real size, never scaled up. "Real
// size" = 1 image pixel per CSS pixel, so it follows the display's scale like
// a browser does.
//
// Zooming (the mouse wheel, a touchpad pinch) changes that scale around the
// pointer: the point of the image under it stays under it. The image's
// position is its center's offset from the box's center (`Pan`), kept so that
// an image bigger than the box never shows a gap on one side, and a smaller one
// stays centered.
//==============================================================================

import type { Label } from '$lib/common/i18n';

/**
 * The scale an image of this size is shown at in a box of this size: 1 (its
 * real size) when it fits, else the largest scale that shows all of it. An
 * image with no size of its own (an SVG without width / height) fills the box.
 */
export function fitScale(
  imageWidth: number,
  imageHeight: number,
  boxWidth: number,
  boxHeight: number,
): number {
  if (!(imageWidth > 0 && imageHeight > 0 && boxWidth > 0 && boxHeight > 0)) return 1;
  return Math.min(1, boxWidth / imageWidth, boxHeight / imageHeight);
}

/**
 * File > Print...: does the paper start in landscape for an image of this
 * size? For one wider than tall; portrait for a tall or square one, and for
 * one with no size of its own. The user can still turn it in the dialog.
 */
export function printLandscape(imageWidth: number, imageHeight: number): boolean {
  return imageWidth > 0 && imageHeight > 0 && imageWidth > imageHeight;
}

/**
 * The last part of a path (POSIX or Windows), for the messages.
 */
export function fileName(filePath: string): string {
  const parts = filePath.split(/[\\/]/);
  return parts[parts.length - 1] || filePath;
}

/**
 * A path's file name cut at its extension: `{ base, extension }` (the
 * extension without its dot, as written; '' when none). A leading dot is part
 * of the name (".hidden" has no extension).
 */
export function splitName(filePath: string): { base: string; extension: string } {
  const name = fileName(filePath);
  const dot = name.lastIndexOf('.');
  return dot > 0
    ? { base: name.slice(0, dot), extension: name.slice(dot + 1) }
    : { base: name, extension: '' };
}

/**
 * An offset in CSS pixels: here, the image's center from the box's center.
 */
export interface Pan {
  x: number;
  y: number;
}

/**
 * A mouse press being followed (a drag of the picture, a shape being drawn):
 * the pointer that pressed and the `buttons` bit of the button held.
 *
 * Chromium may give the moves of one press another pointer than its press: a
 * VirtualBox guest's absolute pointer under XWayland presses as pointer 1
 * (mouse) and moves as pointer 2 (pen). So a move or a release belongs to the
 * press when it comes from the same pointer OR, from another one, while that
 * button is still held (a move) / no longer held (a release).
 */
export interface Press {
  pointerId: number;
  button: number;
}

/**
 * The `buttons` bit of a `button` (0 left = 1, 1 middle = 4, 2 right = 2,
 * then 3 = 8, 4 = 16).
 */
function buttonBit(button: number): number {
  return button === 1 ? 4 : button === 2 ? 2 : 1 << button;
}

/**
 * The press a `pointerdown` starts.
 */
export function pressOf(e: { pointerId: number; button: number }): Press {
  return { pointerId: e.pointerId, button: buttonBit(e.button) };
}

/**
 * Does this `pointermove` move the press?
 */
export function movesPress(press: Press, e: { pointerId: number; buttons: number }): boolean {
  return e.pointerId === press.pointerId || (e.buttons & press.button) !== 0;
}

/**
 * Does this `pointerup` / `pointercancel` end the press?
 */
export function endsPress(press: Press, e: { pointerId: number; buttons: number }): boolean {
  return e.pointerId === press.pointerId || (e.buttons & press.button) === 0;
}

/**
 * The least horizontal travel (CSS pixels) a swipe needs: a press of the left
 * or right button dragged across the picture, then released.
 */
export const SWIPE_MIN_PX = 80;

/**
 * The step a swipe asks for, from the press to the release: dragged to the
 * left = the next image (1), to the right = the previous one (-1), as on a
 * touch screen; 0 when too short or not mostly horizontal (its horizontal
 * travel at least twice its vertical one).
 */
export function swipeStep(dx: number, dy: number): -1 | 0 | 1 {
  if (Math.abs(dx) < SWIPE_MIN_PX || Math.abs(dx) < 2 * Math.abs(dy)) return 0;
  return dx < 0 ? 1 : -1;
}

/**
 * The most an image is zoomed in: 32 screen pixels per image pixel.
 */
export const ZOOM_MAX = 32;
/**
 * How far below its fit scale an image can be zoomed out.
 */
const ZOOM_OUT_RANGE = 10;
/**
 * One notch of a mouse wheel zooms by this much.
 */
const WHEEL_STEP = 1.1;

/**
 * The smallest scale an image may be shown at: a tenth of the scale it fits
 * the box at.
 */
export function minScale(fit: number): number {
  return fit / ZOOM_OUT_RANGE;
}

/**
 * `scale` kept within what the viewer allows for an image whose fit scale is
 * `fit`.
 */
export function clampScale(scale: number, fit: number): number {
  return Math.min(ZOOM_MAX, Math.max(minScale(fit), scale));
}

/**
 * The scale one zoom step (`factor`, from the wheel, a pinch or the titlebar's
 * zoom control) goes to from `scale`, kept within the viewer's limits. A step
 * that would pass the image's real size (1, "100%") stops on it, so 100% is
 * always one of the stops; the next step goes on from there.
 */
export function zoomStep(scale: number, factor: number, fit: number): number {
  const next = clampScale(scale * factor, fit);
  if ((scale < 1 && next > 1) || (scale > 1 && next < 1)) return 1;
  return next;
}

/**
 * How much one wheel event zooms (above 1 = in, below 1 = out), from its
 * `deltaY`. A mouse wheel turns in notches (a large delta each): one step per
 * event, whatever the notch's size on this machine. A touchpad pinch arrives as
 * many small deltas: each zooms in proportion, 1% per unit.
 */
export function wheelZoomFactor(deltaY: number): number {
  if (!deltaY) return 1;
  if (Math.abs(deltaY) >= 50) return deltaY < 0 ? WHEEL_STEP : 1 / WHEEL_STEP;
  return Math.exp(-deltaY * 0.01);
}

/**
 * Where the image's center goes when the scale changes from `scale` to `next`
 * with the pointer at `pointer` (measured from the box's center): the point of
 * the image under the pointer stays under it.
 */
export function panForZoom(pan: Pan, scale: number, next: number, pointer: Pan): Pan {
  if (!(scale > 0)) return pan;
  const ratio = next / scale;
  return {
    x: pointer.x - (pointer.x - pan.x) * ratio,
    y: pointer.y - (pointer.y - pan.y) * ratio,
  };
}

/**
 * `pan` kept within the box: along a side where the shown image (its size in
 * CSS pixels) is bigger than the box, it moves until its edge meets the box's;
 * along a side where it fits, it stays centered.
 */
export function clampPan(
  pan: Pan,
  shownWidth: number,
  shownHeight: number,
  boxWidth: number,
  boxHeight: number,
): Pan {
  const limitX = Math.max(0, (shownWidth - boxWidth) / 2);
  const limitY = Math.max(0, (shownHeight - boxHeight) / 2);
  // "+ 0": a limit of 0 gives a plain 0, never -0.
  return {
    x: Math.min(limitX, Math.max(-limitX, pan.x)) + 0,
    y: Math.min(limitY, Math.max(-limitY, pan.y)) + 0,
  };
}

/**
 * The viewer's background color when the user picked none (a near-black that
 * keeps the eye on the picture).
 */
export const DEFAULT_VIEWER_BACKGROUND = '#141414';

/**
 * The colors Settings > Appearance offers in one click (a custom one is
 * possible too).
 */
export const VIEWER_BACKGROUND_PRESETS: ({ color: string } & Label)[] = [
  { color: '#000000', en: 'Black', fr: 'Noir', de: 'Schwarz', es: 'Negro', ja: '黒' },
  {
    color: DEFAULT_VIEWER_BACKGROUND,
    en: 'Charcoal (default)',
    fr: 'Anthracite (par défaut)',
    de: 'Anthrazit (Standard)',
    es: 'Antracita (predeterminado)',
    ja: 'チャコール（既定）',
  },
  {
    color: '#2e2e2e',
    en: 'Dark gray',
    fr: 'Gris foncé',
    de: 'Dunkelgrau',
    es: 'Gris oscuro',
    ja: 'ダークグレー',
  },
  { color: '#7f7f7f', en: 'Gray', fr: 'Gris', de: 'Grau', es: 'Gris', ja: 'グレー' },
  {
    color: '#d6d6d6',
    en: 'Light gray',
    fr: 'Gris clair',
    de: 'Hellgrau',
    es: 'Gris claro',
    ja: 'ライトグレー',
  },
  { color: '#ffffff', en: 'White', fr: 'Blanc', de: 'Weiß', es: 'Blanco', ja: '白' },
];

/**
 * A background color as stored: `#rrggbb` in lowercase, or the default for
 * anything else.
 */
export function normalizeViewerBackground(value: unknown): string {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)
    ? value.toLowerCase()
    : DEFAULT_VIEWER_BACKGROUND;
}

/**
 * A file's size for people, in every language of the app (1 KB = 1024 bytes,
 * as Windows and Dolphin count): "512 B", "84 KB", "2.4 MB" / "2,4 Mo" /
 * "2,4 MB".
 */
export function formatFileSize(bytes: number): Label {
  if (!(bytes >= 0)) return { en: '', fr: '', de: '', es: '', ja: '' };
  const units = [
    ['B', 'o'],
    ['KB', 'Ko'],
    ['MB', 'Mo'],
    ['GB', 'Go'],
  ];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  // Whole bytes and kilobytes; one decimal from megabytes on, under 100.
  const digits = unit >= 2 && value < 100 ? 1 : 0;
  const n = value.toFixed(digits);
  return {
    en: `${n} ${units[unit][0]}`,
    fr: `${n.replace('.', ',')} ${units[unit][1]}`,
    de: `${n.replace('.', ',')} ${units[unit][0]}`,
    es: `${n.replace('.', ',')} ${units[unit][0]}`,
    ja: `${n} ${units[unit][0]}`,
  };
}

/**
 * What the Esc key and a click of the mouse wheel do with a picture open
 * (Settings > General > Esc key and wheel click):
 * - 'close': closes the window, even in full screen (the default);
 * - 'leave-full-screen': leaves full screen, and nothing in a window;
 * - 'leave-then-close': leaves full screen, and closes a window.
 */
export type EscapeMode = 'close' | 'leave-full-screen' | 'leave-then-close';

export const ESCAPE_MODES: readonly EscapeMode[] = [
  'close',
  'leave-full-screen',
  'leave-then-close',
];

export const DEFAULT_ESCAPE_MODE: EscapeMode = 'close';

/**
 * An Esc mode as kept, or the default for anything else.
 */
export function normalizeEscapeMode(value: unknown): EscapeMode {
  return ESCAPE_MODES.includes(value as EscapeMode) ? (value as EscapeMode) : DEFAULT_ESCAPE_MODE;
}

/**
 * What Esc (and a click of the mouse wheel) does now: close the window, leave
 * full screen, or nothing - the same with a picture open or not (an empty
 * window closes too).
 */
export function escapeAction(
  mode: EscapeMode,
  fullScreen: boolean,
): 'close' | 'leave-full-screen' | 'none' {
  if (fullScreen) return mode === 'close' ? 'close' : 'leave-full-screen';
  return mode === 'leave-full-screen' ? 'none' : 'close';
}

/**
 * The text color that reads on this background (the empty window's button):
 * dark on a light color, light on a dark one (WCAG relative luminance).
 */
export function viewerInk(background: string): string {
  const hex = normalizeViewerBackground(background);
  const lin = (i: number): number => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const luminance = 0.2126 * lin(1) + 0.7152 * lin(3) + 0.0722 * lin(5);
  return luminance > 0.25 ? '#1a1a1a' : '#e8e8ea';
}
