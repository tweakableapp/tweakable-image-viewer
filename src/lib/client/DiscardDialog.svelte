<!-- SPDX-License-Identifier: LicenseRef-Tweakable -->
<!-- Copyright (c) Tweakable - https://tweakable.app/license -->

<script lang="ts">
  //============================================================================
  // DiscardDialog.svelte - the question before annotations not saved are
  // discarded (ESC, Cancel, an image opened, the window closed): Keep
  // annotating, or Discard (the default button). Over the picture only.
  //============================================================================

  import { getAppContext } from '$lib/common/context.svelte';

  /**
   * `onanswer(true)` = discard them; false = keep annotating.
   */
  const { onanswer }: { onanswer: (discard: boolean) => void } = $props();

  const context = getAppContext();
</script>

<div class="discard-scrim" role="presentation" onpointerdown={(e) => e.stopPropagation()}>
  <div class="discard-box" role="alertdialog" aria-modal="true" aria-labelledby="discard-title">
    <p id="discard-title">
      {context.t(
        'Discard your annotations?',
        'Abandonner vos annotations ?',
        'Deine Beschriftungen verwerfen?',
        '¿Descartar tus anotaciones?',
        '注釈を破棄しますか？',
      )}
    </p>
    <div class="discard-actions">
      <button class="ui-btn" type="button" onclick={() => onanswer(false)}
        >{context.t(
          'Keep annotating',
          'Continuer à annoter',
          'Weiter beschriften',
          'Seguir anotando',
          '注釈を続ける',
        )}</button
      >
      <!-- svelte-ignore a11y_autofocus -->
      <button class="ui-btn primary" type="button" autofocus onclick={() => onanswer(true)}
        >{context.t('Discard', 'Abandonner', 'Verwerfen', 'Descartar', '破棄')}</button
      >
    </div>
  </div>
</div>

<style>
  .discard-scrim {
    position: absolute;
    inset: 0;
    z-index: 10;
    display: flex;
    align-items: center;
    justify-content: center;
    background: rgba(0, 0, 0, 0.45);
    cursor: default;
  }
  .discard-box {
    min-width: 280px;
    padding: 18px 20px 16px;
    border-radius: 12px;
    background: var(--bg, #ffffff);
    color: var(--text, #1a1a1a);
    box-shadow: 0 12px 40px rgba(0, 0, 0, 0.4);
  }
  .discard-box p {
    margin: 0 0 16px;
    font-size: 15px;
  }
  .discard-actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }
</style>
