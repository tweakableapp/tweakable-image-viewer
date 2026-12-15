<!-- SPDX-License-Identifier: LicenseRef-Tweakable -->
<!-- Copyright (c) Tweakable - https://tweakable.app/license -->

<script lang="ts">
  //============================================================================
  // TitlebarMenu.svelte - a menu in the titlebar: a button with its name
  // ("File") that opens a list of actions under it.
  //
  // Generic on purpose: give it a `label` and its `items` (a label, an optional
  // shortcut shown at the right, what to do), and put one per menu in
  // Titlebar.svelte. Adding an action = adding an item there.
  //
  // The list is a native popover: the browser puts it above everything (the
  // titlebar clips what overflows it), closes it on a click outside and on
  // ESC, and CSS anchors it under its button. The arrow keys move through the
  // items; Enter runs one.
  //============================================================================

  /**
   * One action of a menu.
   */
  export interface TitlebarMenuItem {
    label: string;
    /**
     * The keyboard shortcut to show beside the label (the shortcut itself is
     * wired where the action lives).
     */
    shortcut?: string;
    /**
     * A choice among others (the Sort menu): shown with a check mark when
     * true. Absent = a plain action.
     */
    checked?: boolean;
    /**
     * A thin line above this item, to group the ones after it.
     */
    separatorBefore?: boolean;
    /**
     * Shown but not usable (dimmed, skipped by the arrow keys).
     */
    disabled?: boolean;
    onSelect: () => void;
  }

  const { label, items }: { label: string; items: TitlebarMenuItem[] } = $props();

  /**
   * Unique per menu: the popover's id, and its CSS anchor's name.
   */
  const uid = $props.id();
  const anchor = `--tb-menu-${uid}`;

  let button = $state<HTMLButtonElement | null>(null);
  let list = $state<HTMLDivElement | null>(null);
  let open = $state(false);

  /**
   * The actions the keyboard goes through: the usable ones.
   */
  const ITEMS = '[role^="menuitem"]:not(:disabled)';

  /**
   * Opening puts the focus on the first action, so the keyboard works at once.
   */
  function onToggle(e: ToggleEvent) {
    open = e.newState === 'open';
    if (open) list?.querySelector<HTMLButtonElement>(ITEMS)?.focus();
  }

  function select(item: TitlebarMenuItem) {
    list?.hidePopover();
    // The closed popover gives the focus back to its button: let it go, so the
    // keys that follow (the viewer's arrows) draw no focus ring around it.
    button?.blur();
    item.onSelect();
  }

  /**
   * Arrow keys (and Home / End) move through the actions, around the ends; ESC
   * closes the menu.
   */
  function onKeydown(e: KeyboardEvent) {
    // ESC closes the menu and nothing else (taken here, so the page's own ESC
    // - close the picture - does not run too); the focus goes back to the
    // menu's button.
    if (e.key === 'Escape') {
      e.preventDefault();
      list?.hidePopover();
      button?.focus();
      return;
    }
    const buttons = [...(list?.querySelectorAll<HTMLButtonElement>(ITEMS) ?? [])];
    if (!buttons.length) return;
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    let next = -1;
    if (e.key === 'ArrowDown') next = (at + 1) % buttons.length;
    else if (e.key === 'ArrowUp') next = (at - 1 + buttons.length) % buttons.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = buttons.length - 1;
    if (next < 0) return;
    e.preventDefault();
    buttons[next].focus();
  }
</script>

<button
  class="menu-btn"
  class:is-open={open}
  type="button"
  popovertarget={uid}
  aria-haspopup="menu"
  aria-expanded={open}
  bind:this={button}
  style:anchor-name={anchor}
  >{label}<svg class="menu-arrow" viewBox="0 0 10 10" aria-hidden="true"
    ><path d="M2 3.75 5 6.75 8 3.75" /></svg
  ></button
>
<!-- The keys only move the focus between the menu's own buttons. -->
<div
  class="menu-list"
  id={uid}
  popover
  role="menu"
  tabindex="-1"
  aria-label={label}
  style:position-anchor={anchor}
  bind:this={list}
  ontoggle={onToggle}
  onkeydown={onKeydown}
>
  {#each items as item (item.label)}
    {#if item.separatorBefore}<div class="menu-sep" role="separator"></div>{/if}
    <button
      class="menu-item"
      type="button"
      role={item.checked === undefined ? 'menuitem' : 'menuitemradio'}
      aria-checked={item.checked === undefined ? undefined : item.checked}
      disabled={item.disabled}
      onclick={() => select(item)}
    >
      {#if items.some((i) => i.checked !== undefined)}
        <span class="menu-check" aria-hidden="true">{item.checked ? '✓' : ''}</span>
      {/if}
      <span class="menu-label">{item.label}</span>
      {#if item.shortcut}<kbd>{item.shortcut}</kbd>{/if}
    </button>
  {/each}
</div>

<style>
  /*
   * The colors come from the titlebar this sits in (its --tb-* variables), so
   * a menu follows its theme. The button reads as a menu at rest: a light
   * background and a down arrow after its name.
   */
  .menu-btn {
    /* A button, not part of the titlebar's drag region. */
    -webkit-app-region: no-drag;
    align-self: center;
    flex: 0 0 auto;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    margin-left: 10px;
    padding: 3px 7px 3px 9px;
    border: none;
    border-radius: 6px;
    background: var(--tb-menu-rest, rgba(0, 0, 0, 0.05));
    color: inherit;
    font: inherit;
    font-size: 13px;
    cursor: pointer;
  }
  .menu-btn:hover,
  .menu-btn.is-open {
    background: var(--tb-menu-hover, rgba(0, 0, 0, 0.1));
  }
  .menu-arrow {
    width: 10px;
    height: 10px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.5;
    stroke-linecap: round;
    stroke-linejoin: round;
    opacity: 0.75;
    transition: transform 0.12s ease;
  }
  .menu-btn.is-open .menu-arrow {
    transform: rotate(180deg);
  }
  .menu-list {
    /*
     * Clickable: the list belongs to the titlebar, whose drag region (a
     * regular window) would otherwise take its clicks to move the window.
     */
    -webkit-app-region: no-drag;
    /* Under its button, left edges aligned (CSS anchor positioning). */
    position: fixed;
    inset: auto;
    top: calc(anchor(bottom) + 4px);
    left: anchor(left);
    margin: 0;
    min-width: 200px;
    padding: 5px;
    border: 1px solid var(--tb-border-strong, #c4c4cc);
    border-radius: 9px;
    background: var(--tb-menu-bg, var(--tb-bg, #e8e8ea));
    color: var(--tb-text, #1a1a1a);
    box-shadow: 0 10px 30px rgba(0, 0, 0, 0.3);
    font-family: system-ui, sans-serif;
  }
  .menu-item {
    width: 100%;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 28px;
    padding: 7px 10px;
    border: none;
    border-radius: 6px;
    background: none;
    color: inherit;
    font: inherit;
    font-size: 13px;
    text-align: left;
    cursor: pointer;
  }
  .menu-item:hover,
  .menu-item:focus-visible {
    background: var(--tb-hover, rgba(0, 0, 0, 0.06));
    outline: none;
  }
  .menu-item:disabled {
    opacity: 0.45;
    background: none;
    cursor: default;
  }
  .menu-label {
    flex: 1;
  }
  /* The check mark column of a menu of choices. */
  .menu-check {
    width: 12px;
    flex: none;
    /* Closer to its label than the item's gap (meant for the shortcut). */
    margin-right: -18px;
  }
  .menu-sep {
    height: 1px;
    margin: 4px 6px;
    background: var(--tb-border-strong, #c4c4cc);
  }
  .menu-item kbd {
    font: inherit;
    font-size: 12px;
    color: var(--tb-muted, #6b6b70);
  }
</style>
