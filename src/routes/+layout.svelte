<!-- SPDX-License-Identifier: LicenseRef-Tweakable -->
<!-- Copyright (c) Tweakable - https://tweakable.app/license -->

<script lang="ts">
  //============================================================================
  // Root layout. Four jobs:
  //  1. Create the app's shared Context here (getAppContext), seeded with the
  //     server-loaded language (+layout.server.ts), so the titlebar, the page
  //     and the Settings modal all get the same reactive language from the
  //     first render. The language is also reported to the app's main process,
  //     for its native strings (tray menu, application menu, recovery dialog).
  //  2. Mount the app's OWN custom titlebar (Titlebar.svelte - the window is
  //     frameless, electron/main.cjs). It carries the Assistant button (never
  //     remove it), the Settings gear, and the window controls. While the
  //     window is full screen (showing an image, viewerMode.svelte.ts) the bar
  //     lies over the picture and shows only when the pointer comes near the
  //     top edge.
  //  3. Mount the app's OWN Settings modal (AppSettings) once, over every
  //     route. The titlebar's gear opens it (a window event) - fully malleable.
  //  4. Wire the app-window zoom: Ctrl/Cmd + wheel anywhere (that a pane didn't
  //     already claim) zooms the whole window, through the app's own main
  //     process (persisted).
  // It also wires the viewer's window-wide keys: Ctrl/Cmd + O opens an image,
  // Ctrl/Cmd + Shift + S saves it as another file (File > Save as...),
  // Ctrl/Cmd + P prints it (File > Print...), F11 switches between full
  // screen and a regular window.
  //============================================================================

  import { onMount } from 'svelte';
  import { getAppContext } from '$lib/common/context.svelte';
  import Titlebar from '$lib/client/Titlebar.svelte';
  import {
    followViewerBackground,
    followViewerMode,
    followViewerKeys,
    followViewerSort,
    openImagePicker,
    picture,
    pictureActions,
    toggleFullScreen,
    viewerMode,
  } from '$lib/client/viewerMode.svelte';
  import AppSettings from '$lib/client/AppSettings.svelte';
  import InfoBar from '$lib/client/InfoBar.svelte';
  import RecoveryCard from '$lib/client/RecoveryCard.svelte';
  // The app's shared look (color tokens + buttons/inputs), applied to every
  // page.
  import '$lib/client/ui.css';
  import type { LayoutProps } from './$types';

  const { children, data }: LayoutProps = $props();

  /**
   * Seed the shared Context with the server-loaded language on this first call.
   * Reading `data` once to seed is intentional (language is set for the
   * session), so silence the reactivity hint.
   */
  // svelte-ignore state_referenced_locally
  const context = getAppContext(data?.lang);

  // Report the language to the main process at load and on every change
  // (Settings > General). The page's own lang too: it picks the right glyphs
  // (Japanese, not Chinese, forms of the same characters) and line breaking.
  // Effects run in the browser only; standalone runs have no bridge.
  $effect(() => {
    const lang = context.getCurrentLang();
    document.documentElement.lang = lang;
    window.tweakable?.setLang?.(lang);
  });

  /**
   * True while an apply is in progress: the backend restarts + the page reloads
   * (or, for a main-process change, the app relaunches). The core signals the
   * start the moment the user confirms Apply - before the rebuild - so the
   * loading indicator appears immediately; it keeps the window feeling present
   * (it never closes).
   */
  let reloading = $state(false);

  // Follow the viewer window's full screen state (viewerMode.svelte.ts).
  onMount(followViewerMode);
  onMount(followViewerBackground);
  onMount(followViewerSort);
  onMount(followViewerKeys);

  /**
   * Full screen: are the bars shown over the picture (the titlebar at the top,
   * the picture's name and sizes at the bottom: InfoBar.svelte)? Both show
   * while the pointer is within BAR_ZONE of the top or the bottom edge, or on
   * one of them, and go away a moment after the pointer left (BAR_HIDE_MS), or
   * at once when the pointer leaves the window. The previous / next arrows'
   * zones stop short of those strips (`.edge-arrow` in +page.svelte).
   */
  let barRevealed = $state(false);
  let barHideTimer: ReturnType<typeof setTimeout> | undefined;
  const BAR_ZONE = 44;
  const BAR_HIDE_MS = 350;

  function onPointerMove(e: MouseEvent) {
    if (!viewerMode.fullScreen) return;
    const onBar = e.target instanceof Element && !!e.target.closest('.app-bar, .info-bar');
    if (e.clientY <= BAR_ZONE || e.clientY >= window.innerHeight - BAR_ZONE || onBar) {
      clearTimeout(barHideTimer);
      barHideTimer = undefined;
      barRevealed = true;
    } else if (barRevealed && barHideTimer === undefined) {
      barHideTimer = setTimeout(() => {
        barHideTimer = undefined;
        barRevealed = false;
      }, BAR_HIDE_MS);
    }
  }

  function onPointerLeave() {
    clearTimeout(barHideTimer);
    barHideTimer = undefined;
    barRevealed = false;
  }

  // Each time the window goes full screen the bar starts hidden.
  $effect(() => {
    if (viewerMode.fullScreen) barRevealed = false;
  });

  /**
   * The viewer's window-wide keys.
   */
  function onKeydown(e: KeyboardEvent) {
    if (e.defaultPrevented) return;
    const mod = (e.ctrlKey || e.metaKey) && !e.altKey;
    if (mod && !e.shiftKey && e.key.toLowerCase() === 'o') {
      e.preventDefault();
      openImagePicker();
    } else if (mod && e.shiftKey && e.key.toLowerCase() === 's') {
      e.preventDefault();
      pictureActions.saveAs();
    } else if (mod && !e.shiftKey && e.key.toLowerCase() === 'p') {
      e.preventDefault();
      pictureActions.print();
    } else if (e.key === 'F11' && (picture.name || viewerMode.fullScreen)) {
      e.preventDefault();
      toggleFullScreen();
    }
  }

  // Full screen, the window has no edge to draw: the titlebar's ring around a
  // regular window (html.window-edge, ui.css) would frame the picture.
  $effect(() => {
    document.documentElement.classList.toggle('viewer-full-screen', viewerMode.fullScreen);
  });
  // Full screen with the bars shown: what sits at the bottom of the picture
  // (the zoom note) moves above the bottom bar.
  $effect(() => {
    document.documentElement.classList.toggle(
      'viewer-bars-revealed',
      viewerMode.fullScreen && barRevealed,
    );
  });

  onMount(() => {
    const tw = typeof window !== 'undefined' ? window.tweakable : undefined;

    // Tell the main process the app has mounted/hydrated, so its "never became
    // ready" watchdog knows the page actually came up (a load that finishes but
    // never mounts is a blank screen the in-app boundary can't catch).
    // Best-effort - standalone runs have no bridge.
    tw?.recovery?.ready?.();

    // An apply started - show ONLY the slim top progress line, leaving the page
    // fully visible. The window is NOT restarted for an in-place apply (soft
    // reload / HMR), so a full-screen overlay would only flash an "Updating..."
    // screen over an otherwise-usable page (a full relaunch replaces the window
    // anyway). On success the page reloads, clearing it (a fresh page mounts
    // with reloading = false); if the apply FAILS (build error, no reload),
    // onApplyAborted clears it so the line isn't left up.
    tw?.lifecycle?.onReloading(() => (reloading = true));
    tw?.lifecycle?.onApplyAborted(() => (reloading = false));

    // Ctrl/Cmd + wheel zooms the whole app window. A pane that wants its own
    // zoom (e.g. the home page's bottom pane) handles the event in the capture
    // phase and stops propagation, so this bubble-phase handler only fires for
    // the rest of the window. preventDefault stops Chromium's own ctrl+wheel
    // zoom - we apply a persisted factor in the main process instead
    // (window.tweakable.win.zoomBy), so it survives relaunches.
    const win = tw?.win;
    if (!win?.zoomBy) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      void win.zoomBy(e.deltaY < 0 ? 0.1 : -0.1);
    };
    window.addEventListener('wheel', onWheel, { passive: false });
    return () => window.removeEventListener('wheel', onWheel);
  });
</script>

<svelte:window onmousemove={onPointerMove} onkeydown={onKeydown} />
<svelte:document onmouseleave={onPointerLeave} />

<div class="app-frame">
  <!-- Full screen, the bar lies over the picture and shows near the top
       edge only (barRevealed), or while one of its menus is open. -->
  <div class="app-bar" class:is-overlay={viewerMode.fullScreen} class:is-revealed={barRevealed}>
    <Titlebar />
  </div>
  <div class="app-content">
    <svelte:boundary>
      {@render children()}

      {#snippet failed(error: any)}
        <!-- A client-side render crash in a page component lands here
             (SvelteKit's own +error.svelte only catches load / SSR / navigation
             errors). The Titlebar above sits OUTSIDE this boundary, so its
             Assistant button stays reachable to fix the app or restore a
             version. -->
        <RecoveryCard detail={String((error && (error.stack || error.message)) || error)} />
      {/snippet}
    </svelte:boundary>

    {#if reloading}
      <!-- Apply/restart loading state: ONLY a slim indeterminate line pinned to
           the content's top edge, page left fully visible. The window is not
           restarted for an in-place apply, so no full-screen overlay (it would
           only flash over the page). -->
      <div
        class="app-loading-bar"
        role="status"
        aria-live="polite"
        aria-label={context.t(
          'Updating the app…',
          "Mise à jour de l'application…",
          'App wird aktualisiert…',
          'Actualizando la app…',
          'アプリを更新しています…',
        )}
      ></div>
    {/if}
  </div>
  <!-- The picture's name and sizes: below it in a regular window; full screen,
       over it and shown with the titlebar (not while annotating there: its
       toolbar is at the bottom). -->
  {#if picture.name && !(viewerMode.fullScreen && picture.annotating)}
    <InfoBar overlay={viewerMode.fullScreen} revealed={barRevealed} />
  {/if}
</div>

<AppSettings />

<style>
  /*
   * Japanese wraps between phrases, not between any two characters (Chromium
   * reads the page's lang, set from the app's language above).
   */
  :global(html:lang(ja) body) {
    word-break: auto-phrase;
  }

  /* No window edge ring (ui.css html.window-edge) in full screen. */
  :global(html.viewer-full-screen)::after {
    display: none;
  }

  .app-bar {
    flex: 0 0 auto;
  }
  /*
   * Full screen: over the picture, out of the way until revealed. Hidden for
   * real while away (visibility), so the keyboard does not land on it.
   */
  .app-bar.is-overlay {
    position: fixed;
    top: 0;
    left: 0;
    right: 0;
    z-index: 900;
    visibility: hidden;
    opacity: 0;
    transform: translateY(-100%);
    transition:
      opacity 0.14s ease,
      transform 0.14s ease,
      visibility 0s linear 0.14s;
  }
  .app-bar.is-overlay.is-revealed,
  .app-bar.is-overlay:has(:global(:popover-open)) {
    visibility: visible;
    opacity: 1;
    transform: none;
    transition:
      opacity 0.14s ease,
      transform 0.14s ease;
  }

  /*
   * The frame owns the viewport: titlebar on top, the page filling the rest.
   * (The page's own root uses height: 100% against .app-content, a real box.)
   */
  .app-frame {
    height: 100dvh;
    width: 100%;
    display: flex;
    flex-direction: column;
  }
  .app-content {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    /*
     * Anchor the loading line to the content area (it sits over the page top,
     * not the titlebar, so the Assistant button stays reachable while an apply
     * is in flight).
     */
    position: relative;
  }

  /*
   * Apply/restart loading indicator: a slim full-width indeterminate bar pinned
   * to the top edge of the content area. The page stays fully visible under it
   * (no dimming overlay) - the window is not restarted for an in-place apply,
   * so the line is enough to say "updating".
   */
  .app-loading-bar {
    position: absolute;
    top: 0;
    left: 0;
    right: 0;
    height: 3px;
    overflow: hidden;
    background: rgba(194, 84, 44, 0.16);
    z-index: 2001;
  }
  .app-loading-bar::before {
    content: '';
    position: absolute;
    top: 0;
    bottom: 0;
    width: 40%;
    background: #c2542c;
    animation: app-loading-slide 1.15s ease-in-out infinite;
  }
  @keyframes app-loading-slide {
    from {
      left: -40%;
    }
    to {
      left: 100%;
    }
  }
</style>
