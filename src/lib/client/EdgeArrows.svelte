<!-- SPDX-License-Identifier: LicenseRef-Tweakable -->
<!-- Copyright (c) Tweakable - https://tweakable.app/license -->

<script lang="ts">
  //============================================================================
  // EdgeArrows.svelte - previous / next: an arrow at each side edge of the
  // picture, shown while the pointer is near that edge, dimmed at an end of
  // the folder (a click there says so). The page owns where the pointer is
  // and what previous / next do.
  //============================================================================

  import { getAppContext } from '$lib/common/context.svelte';

  const {
    hasPrev,
    hasNext,
    shownAt,
    width,
    ongo,
  }: {
    /**
     * Whether the folder has an image before / after this one.
     */
    hasPrev: boolean;
    hasNext: boolean;
    /**
     * The side whose arrow shows (the pointer is near it, and moving), if
     * any.
     */
    shownAt: 'left' | 'right' | null;
    /**
     * How wide each arrow's zone is, in CSS pixels.
     */
    width: number;
    /**
     * Go to the previous (-1) or next (1) image.
     */
    ongo: (step: -1 | 1) => void;
  } = $props();

  const context = getAppContext();

  /**
   * Each arrow's name and tooltip, with its key.
   */
  const prevLabel = $derived(
    context.t(
      'Previous image (←)',
      'Image précédente (←)',
      'Vorheriges Bild (←)',
      'Imagen anterior (←)',
      '前の画像（←）',
    ),
  );
  const nextLabel = $derived(
    context.t(
      'Next image (→)',
      'Image suivante (→)',
      'Nächstes Bild (→)',
      'Imagen siguiente (→)',
      '次の画像（→）',
    ),
  );
</script>

<button
  class="edge-arrow is-left"
  class:is-visible={shownAt === 'left'}
  class:is-inactive={!hasPrev}
  type="button"
  tabindex="-1"
  aria-disabled={!hasPrev}
  aria-label={prevLabel}
  title={hasPrev
    ? prevLabel
    : context.t('First image', 'Première image', 'Erstes Bild', 'Primera imagen', '最初の画像')}
  style:width="{width}px"
  onclick={() => ongo(-1)}
  ><span class="edge-arrow-disc"
    ><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5 8 12l7 7" /></svg></span
  ></button
>
<button
  class="edge-arrow is-right"
  class:is-visible={shownAt === 'right'}
  class:is-inactive={!hasNext}
  type="button"
  tabindex="-1"
  aria-disabled={!hasNext}
  aria-label={nextLabel}
  title={hasNext
    ? nextLabel
    : context.t('Last image', 'Dernière image', 'Letztes Bild', 'Última imagen', '最後の画像')}
  style:width="{width}px"
  onclick={() => ongo(1)}
  ><span class="edge-arrow-disc"
    ><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7" /></svg></span
  ></button
>

<style>
  /*
   * Previous / next: round, see-through, shown while the pointer is near their
   * edge (and not idle), dimmed at an end of the folder. Not clickable while
   * hidden. The button is the whole see-through zone around its disc, `width`
   * wide (the page's EDGE_PX) and as tall as the area: easy to click, while the
   * disc itself covers little of the picture. In a regular window the titlebar
   * and the bottom bar are outside the area; full screen they lie over it,
   * shown near the top or bottom edge (BAR_ZONE in +layout.svelte): the zone
   * stops short of those strips.
   */
  .edge-arrow {
    position: absolute;
    top: 0;
    bottom: 0;
    display: flex;
    align-items: center;
    padding: 0 18px;
    border: none;
    background: none;
    cursor: pointer;
    opacity: 0;
    pointer-events: none;
    transition: opacity 0.15s ease;
  }
  .edge-arrow.is-left {
    left: 0;
    justify-content: flex-start;
  }
  .edge-arrow.is-right {
    right: 0;
    justify-content: flex-end;
  }
  :global(html.viewer-full-screen) .edge-arrow {
    top: 44px;
    bottom: 44px;
  }
  .edge-arrow.is-visible {
    opacity: 1;
    pointer-events: auto;
  }
  .edge-arrow-disc {
    flex: none;
    width: 56px;
    height: 56px;
    display: flex;
    align-items: center;
    justify-content: center;
    border-radius: 50%;
    background: rgba(32, 32, 34, 0.62);
    /* A light ring and a shadow: it shows on any background color. */
    box-shadow:
      0 0 0 1px rgba(255, 255, 255, 0.22),
      0 2px 12px rgba(0, 0, 0, 0.35);
    color: #f4f4f6;
    backdrop-filter: blur(6px);
  }
  .edge-arrow:hover .edge-arrow-disc {
    background: rgba(32, 32, 34, 0.82);
  }
  /* At an end of the folder: still there, but dimmed, with nothing to hover. */
  .edge-arrow.is-visible.is-inactive {
    opacity: 0.35;
    cursor: default;
  }
  .edge-arrow.is-inactive:hover .edge-arrow-disc {
    background: rgba(32, 32, 34, 0.62);
  }
  .edge-arrow svg {
    width: 30px;
    height: 30px;
    fill: none;
    stroke: currentColor;
    stroke-width: 2.6;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
</style>
