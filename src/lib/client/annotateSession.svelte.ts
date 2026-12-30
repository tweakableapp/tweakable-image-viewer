// SPDX-License-Identifier: LicenseRef-Tweakable
// Copyright (c) Tweakable - https://tweakable.app/license
//==============================================================================
// annotateSession.svelte.ts - Annotate, as the viewer page runs it: the shapes
// over the picture on screen (annotate.ts Annotations), the picture's own
// pixels they are drawn on (decoded again from its file), the toolbar's state,
// the keys and the pointer while annotating, the question before annotations
// are discarded, and saving (over the picture's file, or as a new one).
//
// The page owns the picture (which one is on screen, its geometry, showing a
// saved file): it hands that in through AnnotateHost, and passes pointer
// positions already in the picture's own pixels.
//==============================================================================

import {
  ANNOTATE_COLORS,
  type AnnotateTool,
  Annotations,
  DEFAULT_THICKNESS_STEP,
  HIT_TOLERANCE_SCREEN,
  type Point,
  type Shape,
  THICKNESS_STEPS,
  annotatedFileName,
  thicknessPixels,
} from './annotate';
import { BlurCache, renderAnnotated } from './annotateRender';
import {
  decodeToCanvas,
  encodeCanvas,
  encodeSettings,
  formatInfo,
  formatOfPath,
  freeCanvas,
  resizeFormat,
} from './convert';
import { type Press, endsPress, movesPress, pressOf } from './viewer';
import { picture } from './viewerMode.svelte';

/**
 * What the session needs from the viewer page.
 */
export interface AnnotateHost {
  /**
   * The path of the picture on screen that can be annotated (one with a size
   * of its own), '' when none.
   */
  picturePath: () => string;
  /**
   * The bytes of the picture at `source`, from its file (throws when none).
   */
  readBytes: (source: string) => Promise<Uint8Array>;
  /**
   * A save ended (the main process's answer): show the saved file and say
   * so, or show `failed`.
   */
  afterSaved: (
    result: { path?: unknown; error?: unknown } | undefined,
    source: string,
    failed: string,
  ) => Promise<void>;
  showError: (message: string) => void;
  /**
   * Whether this key belongs to something else (a menu, Settings, a field).
   */
  takenElsewhere: (e: Event) => boolean;
  t: (en: string, fr: string, de: string, es: string, ja: string) => string;
}

export class AnnotateSession {
  /**
   * The shapes over the picture (null = not annotating).
   */
  annot = $state.raw<Annotations | null>(null);
  /**
   * What the screen and the toolbar show (copies of annot's, refreshed by
   * sync).
   */
  shapes = $state.raw<readonly Shape[]>([]);
  selected = $state<number | null>(null);
  canUndo = $state(false);
  canRedo = $state(false);
  /**
   * Whether annotations wait to be saved (the main process is told too).
   */
  dirty = $state(false);
  /**
   * The tool, color and thickness step of the next shape (and of the selected
   * one, when it has them).
   */
  tool = $state<AnnotateTool>('rect');
  color = $state(ANNOTATE_COLORS[0]);
  step = $state(DEFAULT_THICKNESS_STEP);
  saving = $state(false);
  /**
   * The pointer's look over the picture (cursorAt).
   */
  cursor = $state('crosshair');
  /**
   * The question before annotations are discarded (DiscardDialog.svelte):
   * resolves to true for Discard.
   */
  discardBox = $state<{ resolve: (discard: boolean) => void } | null>(null);

  /**
   * The picture's own pixels the shapes are drawn on, and the blurs' cells.
   */
  source = $state.raw<{ canvas: HTMLCanvasElement; blurs: BlurCache } | null>(null);
  /**
   * The press drawing, moving or reshaping a shape, if any.
   */
  private press: Press | null = null;

  /**
   * The save under way (saveAs / saveOver), if any.
   */
  private save: Promise<void> | null = null;

  constructor(private readonly host: AnnotateHost) {}

  /**
   * After each change: what the screen draws, the toolbar's state, and the
   * main process told whether annotations wait to be saved.
   */
  sync() {
    const a = this.annot;
    this.shapes = a?.shapes ?? [];
    this.selected = a?.selected ?? null;
    this.canUndo = !!a?.canUndo;
    this.canRedo = !!a?.canRedo;
    const dirty = !!a?.dirty;
    if (dirty !== this.dirty) window.tweakable?.viewer?.setAnnotationsUnsaved?.(dirty);
    this.dirty = dirty;
    picture.annotationsUnsaved = dirty;
  }

  /**
   * Start annotating the picture on screen: its pixels are decoded again from
   * its file (the blurs are made of them, the saved file is drawn on them).
   */
  async start() {
    const source = this.host.picturePath();
    if (this.annot || !source || picture.busy) return;
    picture.busy = true;
    try {
      const { canvas, rgba } = await decodeToCanvas(await this.host.readBytes(source), source);
      if (this.host.picturePath() !== source) {
        freeCanvas(canvas);
        return;
      }
      this.source = { canvas, blurs: new BlurCache(rgba, canvas.width, canvas.height) };
      this.annot = new Annotations(canvas.width, canvas.height);
      picture.annotating = true;
      this.cursor = 'crosshair';
      this.sync();
    } catch {
      this.host.showError(
        this.host.t(
          'This image cannot be annotated.',
          'Cette image ne peut pas être annotée.',
          'Dieses Bild kann nicht beschriftet werden.',
          'Esta imagen no se puede anotar.',
          'この画像には注釈を付けられません。',
        ),
      );
    } finally {
      picture.busy = false;
    }
  }

  /**
   * Stop annotating. With annotations not saved, ask first (unless
   * `discard`): false when the user keeps annotating.
   */
  async stop(discard = false): Promise<boolean> {
    // A save under way ends first (a saved picture ends annotating itself).
    if (this.save) await this.save;
    if (!this.annot) return true;
    if (this.annot.dirty && !discard && !(await this.askDiscard())) return false;
    this.end();
    return true;
  }

  /**
   * Leave annotating: the shapes and the decoded picture are dropped.
   */
  private end() {
    if (this.source) freeCanvas(this.source.canvas);
    this.annot = null;
    this.source = null;
    this.press = null;
    picture.annotating = false;
    this.sync();
  }

  private askDiscard(): Promise<boolean> {
    this.discardBox?.resolve(false);
    return new Promise((resolve) => {
      this.discardBox = {
        resolve: (discard) => {
          this.discardBox = null;
          resolve(discard);
        },
      };
    });
  }

  /**
   * The style the next shape gets.
   */
  private style() {
    return {
      color: this.color,
      thickness: thicknessPixels(this.step, this.annot?.width ?? 0, this.annot?.height ?? 0),
    };
  }

  /**
   * A shape just selected shows its color and thickness in the toolbar (the
   * current step kept when it gives the same pixels: on a small picture
   * several steps do).
   */
  private followSelection() {
    const a = this.annot;
    const sel = a?.selectedShape;
    if (!a || !sel || sel.kind === 'blur') return;
    this.color = sel.color;
    if (thicknessPixels(this.step, a.width, a.height) === sel.thickness) return;
    const step = THICKNESS_STEPS.findIndex(
      (_, i) => thicknessPixels(i, a.width, a.height) === sel.thickness,
    );
    if (step >= 0) this.step = step;
  }

  /**
   * Pick the tool of the next shape: the selected shape is let go, so the
   * color and thickness picked next are the new shape's, not its.
   */
  setTool(tool: AnnotateTool) {
    this.tool = tool;
    if (this.annot && this.annot.selected !== null) {
      this.annot.selected = null;
      this.sync();
    }
  }

  setColor(color: string) {
    this.color = color;
    this.annot?.styleSelected({ color });
    this.sync();
  }

  setThickness(step: number) {
    this.step = step;
    const a = this.annot;
    if (a) a.styleSelected({ thickness: thicknessPixels(step, a.width, a.height) });
    this.sync();
  }

  undo() {
    this.annot?.undo();
    this.sync();
  }

  redo() {
    this.annot?.redo();
    this.sync();
  }

  deleteSelected() {
    this.annot?.deleteSelected();
    this.sync();
  }

  /**
   * The pointer's look at `p` (picture pixels; `scale` = the zoom): on a
   * handle, which way it reshapes; on a shape, move; elsewhere, draw.
   */
  hover(p: Point, scale: number) {
    const hit = this.annot?.hitTest(p, HIT_TOLERANCE_SCREEN / scale);
    this.cursor = !hit
      ? 'crosshair'
      : hit.part === 'nw' || hit.part === 'se'
        ? 'nwse-resize'
        : hit.part === 'ne' || hit.part === 'sw'
          ? 'nesw-resize'
          : 'move';
  }

  /**
   * The left button pressed at `p`: select, move or reshape a shape, or start
   * a new one. False when it does nothing (not annotating, or saving).
   */
  pointerDown(e: PointerEvent, p: Point, scale: number): boolean {
    if (!this.annot || this.saving) return false;
    this.press = pressOf(e);
    this.annot.pointerDown(p, this.tool, this.style(), scale);
    this.followSelection();
    this.sync();
    return true;
  }

  /**
   * The pointer moved to `p`: true when it was drawing / moving a shape.
   */
  pointerMove(e: PointerEvent, p: Point): boolean {
    if (!this.annot || !this.press || !movesPress(this.press, e)) return false;
    this.annot.pointerMove(p);
    this.sync();
    return true;
  }

  pointerUp(e: PointerEvent) {
    if (!this.annot || !this.press || !endsPress(this.press, e)) return;
    this.press = null;
    this.annot.pointerUp();
    this.sync();
  }

  /**
   * The keys while annotating: undo / redo, delete, the tools, ESC
   * (unselect, then stop), the arrow keys move the selected shape. True when
   * the key was taken.
   */
  onKey(e: KeyboardEvent): boolean {
    const a = this.annot;
    if (!a || this.host.takenElsewhere(e)) return false;
    // Saving: the shapes are being drawn into the file, none may change.
    if (this.saving) {
      e.preventDefault();
      return true;
    }
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();
    if (mod && key === 'z') {
      if (e.shiftKey) this.redo();
      else this.undo();
    } else if (mod && key === 'y') {
      this.redo();
    } else if (!mod && (e.key === 'Delete' || e.key === 'Backspace')) {
      this.deleteSelected();
    } else if (e.key === 'Escape') {
      if (a.selected !== null) {
        a.selected = null;
        this.sync();
      } else {
        void this.stop();
      }
    } else if (!mod && !e.altKey && (key === 'r' || key === 'b' || key === 'a')) {
      this.setTool(key === 'r' ? 'rect' : key === 'b' ? 'blur' : 'arrow');
    } else if (!mod && e.key.startsWith('Arrow')) {
      // Nothing else for the arrow keys while annotating (no previous / next).
      const step = e.shiftKey ? 10 : 1;
      const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
      const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
      a.nudgeSelected(dx, dy);
      this.sync();
    } else {
      return false;
    }
    e.preventDefault();
    return true;
  }

  /**
   * Save the annotated picture: over its own file (`over`, in its own format,
   * after the main process's question) or as a new file (Save as...: the
   * same save dialog as Convert, "photo (annotated).jpg"). Once saved,
   * annotating stops and the saved file is shown.
   */
  async saveAnnotated(over: boolean) {
    if (this.save) return;
    this.save = this.saveNow(over);
    try {
      await this.save;
    } finally {
      this.save = null;
    }
  }

  private async saveNow(over: boolean) {
    const { t } = this.host;
    const source = this.host.picturePath();
    const a = this.annot;
    const from = this.source;
    if (!a || !from || this.saving || !source) return;
    const format = over ? formatOfPath(source) : resizeFormat(source);
    if (!format) return;
    const { extension } = formatInfo(format);
    this.saving = true;
    let canvas: HTMLCanvasElement | null = null;
    try {
      let bytes: Uint8Array;
      try {
        canvas = renderAnnotated(
          from.canvas,
          a.shapes,
          from.blurs,
          encodeSettings(source, format).background,
        );
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('no canvas');
        bytes = await encodeCanvas(canvas, ctx, source, format);
      } catch {
        this.host.showError(
          t(
            'The annotated image could not be made.',
            "L'image annotée n'a pas pu être créée.",
            'Das beschriftete Bild konnte nicht erstellt werden.',
            'No se pudo crear la imagen anotada.',
            '注釈付きの画像を作成できませんでした。',
          ),
        );
        return;
      }
      const result = over
        ? await window.tweakable?.viewer?.saveOver?.({ sourcePath: source, extension, bytes })
        : await window.tweakable?.viewer?.saveConverted?.({
            purpose: 'annotate',
            sourcePath: source,
            fileName: annotatedFileName(
              source,
              t('annotated', 'annotée', 'beschriftet', 'anotada', '注釈付き'),
              extension,
            ),
            extension,
            bytes,
          });
      if (result?.path) this.end();
      await this.host.afterSaved(
        result,
        source,
        t(
          'The annotated image could not be saved.',
          "L'image annotée n'a pas pu être enregistrée.",
          'Das beschriftete Bild konnte nicht gespeichert werden.',
          'No se pudo guardar la imagen anotada.',
          '注釈付きの画像を保存できませんでした。',
        ),
      );
    } finally {
      if (canvas) freeCanvas(canvas);
      this.saving = false;
    }
  }
}
