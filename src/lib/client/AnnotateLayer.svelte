<!-- SPDX-License-Identifier: LicenseRef-Tweakable -->
<!-- Copyright (c) Tweakable - https://tweakable.app/license -->

<script lang="ts">
  //============================================================================
  // AnnotateLayer.svelte - Annotate's shapes on screen: an SVG laid exactly
  // over the picture, in the picture's own pixels (its viewBox), so it follows
  // the zoom and the drag with no math of its own.
  //
  // Only draws: the viewer page takes the pointer (pointer-events: none here).
  // The geometry is annotate.ts's, the same the saved file is drawn with
  // (annotateRender.ts); a blur shows its cells (BlurCache) on the viewer's
  // background, so nothing of the picture shows through it either.
  //============================================================================

  import { type Shape, arrowGeometry, drawOrder, handlesOf } from './annotate';
  import type { BlurCache } from './annotateRender';

  const {
    shapes,
    selected,
    width,
    height,
    scale,
    panX,
    panY,
    blurs,
  }: {
    shapes: readonly Shape[];
    selected: number | null;
    /**
     * The picture's own size, the scale it is shown at, and its offset from
     * the area's center (as the <img>).
     */
    width: number;
    height: number;
    scale: number;
    panX: number;
    panY: number;
    blurs: BlurCache;
  } = $props();

  const selectedShape = $derived(shapes.find((s) => s.id === selected) ?? null);
  /**
   * The handles keep their size on screen, whatever the zoom.
   */
  const handleRadius = $derived(6 / scale);
  const hairline = $derived(1.5 / scale);
</script>

<svg
  class="annotate-layer"
  viewBox="0 0 {width} {height}"
  preserveAspectRatio="none"
  aria-hidden="true"
  style:width="{width * scale}px"
  style:height="{height * scale}px"
  style:transform="translate(calc(-50% + {panX}px), calc(-50% + {panY}px))"
>
  {#each drawOrder(shapes) as s (s.id)}
    {#if s.kind === 'blur'}
      {#if s.w > 0 && s.h > 0}
        <rect x={s.x} y={s.y} width={s.w} height={s.h} class="blur-under" />
        <image
          href={blurs.patch(s).url}
          x={s.x}
          y={s.y}
          width={s.w}
          height={s.h}
          preserveAspectRatio="none"
        />
      {/if}
    {:else if s.kind === 'rect'}
      <rect
        x={s.x}
        y={s.y}
        width={s.w}
        height={s.h}
        fill="none"
        stroke={s.color}
        stroke-width={s.thickness}
        stroke-linejoin="miter"
      />
    {:else}
      {@const g = arrowGeometry(s, width, height)}
      <line
        x1={g.shaft.x1}
        y1={g.shaft.y1}
        x2={g.shaft.x2}
        y2={g.shaft.y2}
        stroke={s.color}
        stroke-width={s.thickness}
        stroke-linecap="round"
      />
      <polygon points={g.head.map((p) => `${p.x},${p.y}`).join(' ')} fill={s.color} />
    {/if}
  {/each}

  {#if selectedShape}
    <!-- A blur's edge (a rectangle shows its own outline; the handles say it is
      selected). -->
    {#if selectedShape.kind === 'blur'}
      <rect
        class="selection"
        x={selectedShape.x}
        y={selectedShape.y}
        width={selectedShape.w}
        height={selectedShape.h}
        stroke-width={hairline}
        stroke-dasharray="{4 / scale} {3 / scale}"
      />
    {/if}
    {#each handlesOf(selectedShape) as h (h.part)}
      <circle class="handle" cx={h.x} cy={h.y} r={handleRadius} stroke-width={hairline} />
    {/each}
  {/if}
</svg>

<style>
  /* Over the picture, which is centered in the area: the same place. */
  .annotate-layer {
    position: absolute;
    left: 50%;
    top: 50%;
    overflow: visible;
    pointer-events: none;
  }
  .annotate-layer image {
    image-rendering: auto;
  }
  .blur-under {
    fill: var(--viewer-bg, #141414);
  }
  .selection {
    fill: none;
    stroke: #ffffff;
    mix-blend-mode: difference;
  }
  .handle {
    fill: #ffffff;
    stroke: #1d70e0;
  }
</style>
