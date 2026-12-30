<!-- SPDX-License-Identifier: LicenseRef-Tweakable -->
<!-- Copyright (c) Tweakable - https://tweakable.app/license -->

<script lang="ts">
  //============================================================================
  // AnnotateToolbar.svelte - Annotate's toolbar, at the bottom of the picture
  // while annotating: the tools (rectangle, blur, arrow), the color and the
  // thickness (of the next shape, and of the selected one), undo / redo,
  // delete, then Save, Save as... and Cancel (x).
  //
  // Only buttons: the viewer page owns the shapes (annotate.ts Annotations)
  // and does what each one asks.
  //============================================================================

  import { getAppContext } from '$lib/common/context.svelte';
  import { ANNOTATE_COLORS, type AnnotateTool, THICKNESS_STEPS } from './annotate';

  const context = getAppContext();

  const {
    tool,
    color,
    thicknessStep,
    styled,
    canUndo,
    canRedo,
    canDelete,
    canSave,
    canSaveOver,
    saveOverTitle,
    busy,
    isMac,
    onTool,
    onColor,
    onThickness,
    onUndo,
    onRedo,
    onDelete,
    onSave,
    onSaveAs,
    onStop,
  }: {
    tool: AnnotateTool;
    color: string;
    thicknessStep: number;
    /**
     * Do color and thickness apply (a rectangle or arrow tool, or one
     * selected)? A blur has neither.
     */
    styled: boolean;
    canUndo: boolean;
    canRedo: boolean;
    canDelete: boolean;
    /**
     * Anything to save (a shape drawn)?
     */
    canSave: boolean;
    /**
     * Can the picture's own file take the result (its format is one the app
     * encodes)? Else only Save as...
     */
    canSaveOver: boolean;
    saveOverTitle: string;
    busy: boolean;
    isMac: boolean;
    onTool: (tool: AnnotateTool) => void;
    onColor: (color: string) => void;
    onThickness: (step: number) => void;
    onUndo: () => void;
    onRedo: () => void;
    onDelete: () => void;
    onSave: () => void;
    onSaveAs: () => void;
    onStop: () => void;
  } = $props();

  /**
   * The buttons' names: their aria-label, and their tooltip with the key.
   */
  const names = $derived({
    undo: context.t('Undo', 'Annuler', 'Rückgängig machen', 'Deshacer', '元に戻す'),
    redo: context.t('Redo', 'Rétablir', 'Wiederholen', 'Rehacer', 'やり直す'),
    delete: context.t('Delete', 'Supprimer', 'Löschen', 'Eliminar', '削除'),
    stop: context.t(
      'Stop annotating',
      "Quitter l'annotation",
      'Beschriften beenden',
      'Dejar de anotar',
      '注釈を終了',
    ),
  });

  /**
   * A button's tooltip: its name, then its key in parentheses.
   */
  function withKey(name: string, key: string): string {
    return context.t(
      `${name} (${key})`,
      `${name} (${key})`,
      `${name} (${key})`,
      `${name} (${key})`,
      `${name}（${key}）`,
    );
  }

  const tools: { id: AnnotateTool; label: () => string; key: string }[] = [
    {
      id: 'rect',
      label: () => context.t('Rectangle', 'Rectangle', 'Rechteck', 'Rectángulo', '四角形'),
      key: 'R',
    },
    {
      id: 'blur',
      label: () => context.t('Blur', 'Flou', 'Weichzeichnen', 'Desenfoque', 'ぼかし'),
      key: 'B',
    },
    { id: 'arrow', label: () => context.t('Arrow', 'Flèche', 'Pfeil', 'Flecha', '矢印'), key: 'A' },
  ];

  const thicknessNames = () => [
    context.t('Thin', 'Fin', 'Dünn', 'Fino', '細'),
    context.t('Medium', 'Moyen', 'Mittel', 'Medio', '中'),
    context.t('Thick', 'Épais', 'Dick', 'Grueso', '太'),
    context.t('Very thick', 'Très épais', 'Sehr dick', 'Muy grueso', '極太'),
  ];

  /**
   * Is the color one of the presets (else the "any color" swatch shows it)?
   */
  const isPreset = $derived(ANNOTATE_COLORS.includes(color));
</script>

<!-- The pointer events stop here: a click on the bar draws nothing. -->
<div
  class="annotate-bar"
  role="toolbar"
  tabindex="-1"
  aria-label={context.t('Annotate', 'Annoter', 'Beschriften', 'Anotar', '注釈')}
  onpointerdown={(e) => e.stopPropagation()}
  ondblclick={(e) => e.stopPropagation()}
>
  <div class="group">
    {#each tools as t (t.id)}
      {@const label = t.label()}
      <button
        class="bar-btn"
        class:is-on={tool === t.id}
        type="button"
        aria-pressed={tool === t.id}
        aria-label={label}
        title={withKey(label, t.key)}
        onclick={() => onTool(t.id)}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          {#if t.id === 'rect'}
            <rect x="4" y="6" width="16" height="12" rx="1" />
          {:else if t.id === 'blur'}
            <rect x="4" y="6" width="16" height="12" rx="1" class="soft" />
            <path d="M8 10h2M14 10h2M11 14h2M7 14h1M16 14h1" />
          {:else}
            <path d="M5 19 18 6M11 6h7v7" />
          {/if}
        </svg>
      </button>
    {/each}
  </div>

  <div class="sep"></div>

  <div class="group" class:is-off={!styled}>
    {#each ANNOTATE_COLORS as c (c)}
      <button
        class="swatch"
        class:is-on={color === c}
        type="button"
        style:--swatch={c}
        aria-pressed={color === c}
        aria-label={context.t(`Color ${c}`, `Couleur ${c}`, `Farbe ${c}`, `Color ${c}`, `色${c}`)}
        title={c}
        disabled={!styled}
        onclick={() => onColor(c)}
      ></button>
    {/each}
    <label
      class="swatch any"
      class:is-on={!isPreset}
      style:--swatch={isPreset ? 'transparent' : color}
      title={context.t('Other color', 'Autre couleur', 'Andere Farbe', 'Otro color', 'その他の色')}
    >
      <input
        type="color"
        value={color}
        disabled={!styled}
        aria-label={context.t(
          'Other color',
          'Autre couleur',
          'Andere Farbe',
          'Otro color',
          'その他の色',
        )}
        oninput={(e) => onColor(e.currentTarget.value)}
      />
    </label>
  </div>

  <div class="sep"></div>

  <div class="group" class:is-off={!styled}>
    {#each THICKNESS_STEPS as _, step (step)}
      <button
        class="bar-btn"
        class:is-on={thicknessStep === step}
        type="button"
        aria-pressed={thicknessStep === step}
        aria-label={thicknessNames()[step]}
        title={thicknessNames()[step]}
        disabled={!styled}
        onclick={() => onThickness(step)}
      >
        <span class="thickness" style:height="{[1.5, 3, 5, 8][step]}px"></span>
      </button>
    {/each}
  </div>

  <div class="sep"></div>

  <div class="group">
    <button
      class="bar-btn"
      type="button"
      aria-label={names.undo}
      title={withKey(names.undo, isMac ? '⌘Z' : 'Ctrl+Z')}
      disabled={!canUndo || busy}
      onclick={onUndo}
    >
      <svg viewBox="0 0 24 24" aria-hidden="true"
        ><path d="M9 14 4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11" /></svg
      >
    </button>
    <button
      class="bar-btn"
      type="button"
      aria-label={names.redo}
      title={withKey(names.redo, isMac ? '⇧⌘Z' : 'Ctrl+Y')}
      disabled={!canRedo || busy}
      onclick={onRedo}
    >
      <svg viewBox="0 0 24 24" aria-hidden="true"
        ><path d="m15 14 5-5-5-5M20 9H9.5a5.5 5.5 0 0 0 0 11H13" /></svg
      >
    </button>
    <button
      class="bar-btn"
      type="button"
      aria-label={names.delete}
      title={withKey(names.delete, context.t('Del', 'Suppr', 'Entf', 'Supr', 'Del'))}
      disabled={!canDelete || busy}
      onclick={onDelete}
    >
      <svg viewBox="0 0 24 24" aria-hidden="true"
        ><path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12M10.5 11v5M13.5 11v5" /></svg
      >
    </button>
  </div>

  <div class="sep"></div>

  <div class="group">
    <button
      class="text-btn"
      type="button"
      title={saveOverTitle}
      disabled={!canSave || !canSaveOver || busy}
      onclick={onSave}>{context.t('Save', 'Enregistrer', 'Speichern', 'Guardar', '保存')}</button
    >
    <button class="text-btn" type="button" disabled={!canSave || busy} onclick={onSaveAs}
      >{context.t(
        'Save as...',
        'Enregistrer sous...',
        'Speichern unter...',
        'Guardar como...',
        '名前を付けて保存...',
      )}</button
    >
  </div>

  <div class="sep"></div>

  <!-- Stop annotating (asks first when something is not saved). -->
  <button
    class="bar-btn"
    type="button"
    aria-label={names.stop}
    title={withKey(names.stop, context.t('Esc', 'Échap', 'Esc', 'Esc', 'Esc'))}
    disabled={busy}
    onclick={onStop}
  >
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
  </button>
</div>

<style>
  /*
   * A dark, see-through bar at the bottom of the area: it reads on any
   * picture, as the previous / next arrows.
   */
  .annotate-bar {
    position: absolute;
    left: 50%;
    bottom: 18px;
    transform: translateX(-50%);
    z-index: 5;
    display: flex;
    align-items: center;
    gap: 6px;
    /* Its own width (a centered box would get half the area to lay out). */
    width: max-content;
    max-width: calc(100% - 24px);
    flex-wrap: wrap;
    justify-content: center;
    padding: 6px 8px;
    border-radius: 12px;
    background: rgba(32, 32, 34, 0.86);
    box-shadow:
      0 0 0 1px rgba(255, 255, 255, 0.18),
      0 4px 18px rgba(0, 0, 0, 0.4);
    backdrop-filter: blur(6px);
    color: #f4f4f6;
    font-family: system-ui, sans-serif;
    font-size: 13px;
    cursor: default;
    user-select: none;
  }
  .group {
    display: flex;
    align-items: center;
    gap: 3px;
  }
  .group.is-off {
    opacity: 0.4;
  }
  .sep {
    width: 1px;
    height: 22px;
    background: rgba(255, 255, 255, 0.2);
  }
  .bar-btn,
  .text-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border: none;
    border-radius: 7px;
    background: none;
    color: inherit;
    font: inherit;
    cursor: pointer;
  }
  .bar-btn {
    width: 32px;
    height: 32px;
    padding: 0;
  }
  .text-btn {
    height: 32px;
    padding: 0 10px;
  }
  .bar-btn:hover:not(:disabled),
  .text-btn:hover:not(:disabled) {
    background: rgba(255, 255, 255, 0.12);
  }
  .bar-btn.is-on {
    background: rgba(255, 255, 255, 0.24);
  }
  .bar-btn:disabled,
  .text-btn:disabled {
    opacity: 0.4;
    cursor: default;
  }
  .group.is-off .bar-btn:disabled {
    opacity: 1;
  }
  .bar-btn svg {
    width: 20px;
    height: 20px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.8;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .bar-btn svg .soft {
    stroke-dasharray: 2 2;
  }
  .thickness {
    width: 18px;
    border-radius: 4px;
    background: currentColor;
  }
  .swatch {
    position: relative;
    width: 20px;
    height: 20px;
    padding: 0;
    border: 2px solid rgba(255, 255, 255, 0.35);
    border-radius: 50%;
    background: var(--swatch);
    cursor: pointer;
  }
  .swatch:disabled {
    cursor: default;
  }
  .swatch.is-on {
    border-color: #ffffff;
    box-shadow: 0 0 0 2px rgba(255, 255, 255, 0.35);
  }
  /* "Other color": a rainbow until a color of its own is picked. */
  .swatch.any {
    background:
      linear-gradient(var(--swatch), var(--swatch)),
      conic-gradient(#e5383b, #fcbf49, #2bb673, #1d70e0, #8e44ad, #e5383b);
    overflow: hidden;
  }
  .swatch.any input {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    opacity: 0;
    cursor: pointer;
  }
</style>
