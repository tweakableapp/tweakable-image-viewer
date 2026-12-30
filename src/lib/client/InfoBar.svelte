<!-- SPDX-License-Identifier: LicenseRef-Tweakable -->
<!-- Copyright (c) Tweakable - https://tweakable.app/license -->

<script lang="ts">
  //============================================================================
  // InfoBar.svelte - the bar under the picture: its file name in the middle
  // (selectable, to copy it), its size in pixels and its file's size on the
  // right. In a regular window it is always there, below the picture, in the
  // titlebar's colors. Full screen
  // (`overlay`) it lies over the picture, dark, and the root layout shows it
  // together with the titlebar when the pointer comes near the top or the
  // bottom edge (`revealed`).
  //============================================================================

  import { getAppContext } from '$lib/common/context.svelte';
  import { formatFileSize } from './viewer';
  import { picture } from './viewerMode.svelte';

  const { overlay, revealed }: { overlay: boolean; revealed: boolean } = $props();

  const context = getAppContext();

  const fileSize = $derived(formatFileSize(picture.bytes));
</script>

<footer class="info-bar" class:is-overlay={overlay} class:is-revealed={revealed}>
  <span class="info-name" title={picture.name}>{picture.name}</span>
  <span class="info-details">
    {#if picture.width > 0 && picture.height > 0}
      <span class="info-detail">{picture.width} × {picture.height} px</span>
    {/if}
    {#if picture.bytes >= 0}
      <span class="info-detail"
        >{context.t(fileSize.en, fileSize.fr, fileSize.de, fileSize.es, fileSize.ja)}</span
      >
    {/if}
  </span>
</footer>

<style>
  /*
   * A regular window: below the picture, small, in the titlebar's colors.
   * Three columns: the name centered in the bar, the sizes at the right end.
   * The sides share what the name leaves; a long name takes the left side
   * too (then no longer centered) before its ellipsis, the sizes always shown.
   */
  .info-bar {
    --info-bg: #e8e8ea;
    --info-text: #1a1a1a;
    --info-muted: #6b6b70;
    --info-border: #d4d4d8;
    flex: 0 0 auto;
    display: grid;
    grid-template-columns: 1fr minmax(0, auto) 1fr;
    align-items: center;
    gap: 18px;
    min-height: 24px;
    padding: 2px 16px;
    border-top: 1px solid var(--info-border);
    background: var(--info-bg);
    color: var(--info-text);
    font-family: system-ui, sans-serif;
    font-size: 12px;
  }
  @media (prefers-color-scheme: dark) {
    .info-bar {
      --info-bg: #232327;
      --info-text: #f0f0f2;
      --info-muted: #a0a0a8;
      --info-border: #3a3a40;
    }
  }
  /*
   * Full screen: over the picture, as the full screen titlebar (its colors),
   * out of the way until revealed. Hidden for real while away (visibility).
   */
  .info-bar.is-overlay {
    --info-text: #f0f0f2;
    --info-muted: #b4b4bc;
    position: fixed;
    left: 0;
    right: 0;
    bottom: 0;
    z-index: 900;
    min-height: 32px;
    padding: 4px 16px;
    border-top: none;
    background: rgba(22, 22, 24, 0.82);
    font-size: 13px;
    backdrop-filter: blur(10px);
    visibility: hidden;
    opacity: 0;
    transform: translateY(100%);
    transition:
      opacity 0.14s ease,
      transform 0.14s ease,
      visibility 0s linear 0.14s;
  }
  .info-bar.is-overlay.is-revealed {
    visibility: visible;
    opacity: 1;
    transform: none;
    transition:
      opacity 0.14s ease,
      transform 0.14s ease;
  }
  /* Selectable, to copy the name; cut with an ellipsis when too long. */
  .info-name {
    grid-column: 2;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    user-select: text;
    cursor: text;
  }
  .info-details {
    grid-column: 3;
    justify-self: end;
    display: flex;
    gap: 18px;
  }
  .info-detail {
    flex: none;
    color: var(--info-muted);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
</style>
