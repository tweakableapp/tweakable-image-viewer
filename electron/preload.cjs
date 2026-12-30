// SPDX-License-Identifier: LicenseRef-Tweakable
// Copyright (c) Tweakable - https://tweakable.app/license
//==============================================================================
// electron/preload.cjs - THIS APP's own preload (malleable).
//
// Runs with contextIsolation + sandbox, so the renderer only ever sees what
// this file explicitly bridges. The app owns its whole wiring: the core injects
// nothing into the page, and this bridge (`window.tweakable`) talks only to the
// APP's OWN main process (electron/main.cjs), which relays to the core where
// needed. The app front-end mostly talks to its own backend over HTTP (its real
// capability surface); this is for the few things the renderer wants from its
// own main process: the custom titlebar (window controls + Assistant summon),
// the persisted window zoom, the app's own theme (nativeTheme), an About
// channel. Grow it as the app needs - it is plain Electron IPC you fully
// control.
//
// A listener (`onX(cb)`) returns nothing, or a function: the bridge clones
// what an exposed function returns, and `ipcRenderer.on` returns the
// ipcRenderer object itself, which cannot cross (the page then throws
// "An object could not be cloned").
//==============================================================================

const { contextBridge, ipcRenderer } = require('electron');

/**
 * The app's display name (from tweakable.json), read synchronously for the
 * titlebar.
 */
const appName = ipcRenderer.sendSync('app:get-name');
/**
 * The app icon (a small PNG data URL, '' when none), read synchronously so the
 * titlebar paints it with the name.
 */
const appIcon = ipcRenderer.sendSync('app:get-icon') || '';
/**
 * The icon's inner shape alone (a white-on-transparent PNG data URL, '' when
 * the app has none), which the titlebar paints in its text color; read
 * synchronously like the icon.
 */
const appGlyph = ipcRenderer.sendSync('app:get-glyph') || '';
/**
 * App + running-core versions, read synchronously so the titlebar paints them
 * with the name.
 */
const versions = ipcRenderer.sendSync('app:get-versions') || {};
/**
 * The licensing badge for the titlebar, read synchronously so it paints with
 * the name; refreshed live via onLicense. '' when the app is free/registered
 * (no pill).
 */
const licenseTag = ipcRenderer.sendSync('app:get-license') || '';

contextBridge.exposeInMainWorld('tweakable', {
  core: { stack: 'desktop/electron' },
  // The OS platform, so the titlebar can defer to the native macOS
  // traffic-light buttons (hide its own window controls + inset its content to
  // clear them).
  platform: process.platform,
  appName,
  appIcon,
  appGlyph,
  // Versions for the titlebar: the app's own (manifest - this copy's number),
  // the running core's (via the core) and the official version the app is
  // based on (via the core; it may arrive later, through onVersions).
  appVersion: versions.app || '',
  coreVersion: versions.core || '',
  officialVersion: versions.official || '',
  // The same three, read again now (the official one may have arrived since
  // the preload ran).
  readVersions: () => ipcRenderer.sendSync('app:get-versions') || {},
  // Live version updates: a dev-runtime HMR apply changes the app version
  // WITHOUT reloading the page, so the static appVersion above would lag until
  // the next relaunch. The main process pushes the fresh versions ({ app,
  // core, official }) here after such an apply (and when the core tells the
  // official version); the titlebar re-renders its version line.
  onVersions: (cb) => {
    ipcRenderer.on('app:versions', (_e, v) => cb(v || {}));
  },
  // Licensing badge for the titlebar: the initial value + live updates from the
  // core (a serial entered in the assistant clears the trial pill without a
  // relaunch). '' means show no pill.
  license: licenseTag,
  onLicense: (cb) => {
    ipcRenderer.on('app:license', (_e, v) => cb(v || ''));
  },
  // Files the user opened WITH this app ("Open with" / this app as the default
  // for a file type): cb(paths) gets their absolute paths - those the app was
  // launched with, then any opened while it runs. Call it once at startup; it
  // returns an unsubscribe function. The page cannot read local files itself:
  // hand the paths to the backend, which can.
  onOpenFiles: (cb) => {
    const handler = (_e, paths) => cb(Array.isArray(paths) ? paths : []);
    ipcRenderer.on('app:open-files', handler);
    void ipcRenderer.invoke('app:open-files-listen').then((queued) => {
      if (Array.isArray(queued) && queued.length) cb(queued);
    });
    return () => ipcRenderer.removeListener('app:open-files', handler);
  },
  // The viewer window (electron/main.cjs, electron/viewer.cjs).
  viewer: {
    // The URL to show an image opened with this app (a path onOpenFiles
    // gave), served by the main process; '' for anything else.
    imageUrl: (filePath) => ipcRenderer.invoke('viewer:image-url', filePath),
    // The opened image is decoded and painted: show the window full screen,
    // in front - or, `keep`, the open window as it is (a picture was in it).
    shown: (keep) => ipcRenderer.send('viewer:shown', keep === true),
    // ESC: hide the window (the app stays ready; `why` names the cause in
    // the log); the main process first asks
    // the page to clear the image (onClear).
    close: (why) => ipcRenderer.send('viewer:close', String(why ?? '')),
    // cb() when the page must clear the image, before the window hides (on
    // Linux: just after, see HIDE_BEFORE_CLEAR in main.cjs); call cleared()
    // once it is painted. Returns an unsubscribe function.
    onClear: (cb) => {
      const handler = () => cb();
      ipcRenderer.on('viewer:clear', handler);
      return () => ipcRenderer.removeListener('viewer:clear', handler);
    },
    cleared: () => ipcRenderer.send('viewer:cleared'),
    // Is the window full screen: now (a promise), and cb(full) on each change.
    // onFullScreen returns an unsubscribe function.
    isFullScreen: () => ipcRenderer.invoke('viewer:full-screen-get'),
    // Is the window open (shown, even minimized)? An opened image stays in it
    // as it is, else the window goes full screen for it.
    isOpen: () => ipcRenderer.invoke('viewer:is-open'),
    // Switch between full screen and a regular window (the picture stays).
    toggleFullScreen: () => ipcRenderer.send('viewer:toggle-full-screen'),
    // Show the app's file picker; the picked image arrives through
    // onOpenFiles like one opened with the app. Resolves to true if one was
    // picked.
    pickImage: () => ipcRenderer.invoke('viewer:pick-image'),
    // Convert, Resize and Annotate: the bytes of a picture on screen (a
    // Uint8Array, null for a file it may not show), then the save dialog for
    // the new bytes: saveConverted({ purpose: 'convert' | 'resize' |
    // 'annotate', sourcePath, fileName, extension, bytes }) resolves to
    // { path } once saved, { canceled: true } or { error }.
    imageBytes: (filePath) => ipcRenderer.invoke('viewer:image-bytes', filePath),
    // The size in bytes of a picture on screen (-1 = unknown).
    fileSize: (filePath) => ipcRenderer.invoke('viewer:file-size', filePath),
    saveConverted: (request) => ipcRenderer.invoke('viewer:save-converted', request),
    // File > Save as...: the save dialog for a copy of the picture on screen
    // (saveCopy(sourcePath): the same answers as saveConverted).
    saveCopy: (sourcePath) => ipcRenderer.invoke('viewer:save-copy', String(sourcePath ?? '')),
    // File > Print...: once the page's print sheet shows the picture, the
    // system's print dialog (print({ landscape, sourcePath }): the paper's
    // starting orientation, and the picture's file - with no printer
    // installed it names the PDF saved instead). Resolves to
    // { printed: true }, { saved: <the PDF's name> }, { canceled: true } or
    // { error }.
    print: (request) =>
      ipcRenderer.invoke('viewer:print', {
        landscape: request?.landscape === true,
        sourcePath: String(request?.sourcePath ?? ''),
      }),
    // Annotate: save over the picture's own file once the user confirmed
    // (saveOver({ sourcePath, extension, bytes }): the same answers as
    // saveConverted); tell the main process whether annotations wait to be
    // saved; cb() when hiding the window waits for the user to discard them
    // (then close() again). onConfirmDiscard returns an unsubscribe function.
    saveOver: (request) => ipcRenderer.invoke('viewer:save-over', request),
    setAnnotationsUnsaved: (unsaved) =>
      ipcRenderer.send('viewer:annotations-unsaved', unsaved === true),
    onConfirmDiscard: (cb) => {
      const handler = () => cb();
      ipcRenderer.on('viewer:confirm-discard', handler);
      return () => ipcRenderer.removeListener('viewer:confirm-discard', handler);
    },
    onFullScreen: (cb) => {
      const handler = (_e, full) => cb(Boolean(full));
      ipcRenderer.on('viewer:full-screen', handler);
      return () => ipcRenderer.removeListener('viewer:full-screen', handler);
    },
    // The previous and next images of a picture on screen, in its folder's
    // order: { prev, next, index, count } (absolute paths, null at an end);
    // the page may show them.
    neighbors: (filePath) => ipcRenderer.invoke('viewer:neighbors', filePath),
    // That order (the Sort menu): { by: 'name' | 'modified' | 'size' |
    // 'type', descending }: now, set it, and cb(sort) on each change.
    getSort: () => ipcRenderer.invoke('viewer:sort-get'),
    setSort: (sort) => ipcRenderer.invoke('viewer:sort-set', sort),
    onSort: (cb) => {
      const handler = (_e, sort) => cb(sort);
      ipcRenderer.on('viewer:sort', handler);
      return () => ipcRenderer.removeListener('viewer:sort', handler);
    },
    // What the Esc key does ('close' | 'leave-full-screen' |
    // 'leave-then-close'): now (a promise), set it (resolves to the mode
    // kept), and cb(mode) on each change. onEscape returns an unsubscribe
    // function.
    getEscape: () => ipcRenderer.invoke('viewer:escape-get'),
    setEscape: (mode) => ipcRenderer.invoke('viewer:escape-set', mode),
    onEscape: (cb) => {
      const handler = (_e, mode) => cb(String(mode));
      ipcRenderer.on('viewer:escape', handler);
      return () => ipcRenderer.removeListener('viewer:escape', handler);
    },
    // The background color around the picture (`#rrggbb`): now (a promise),
    // set it (resolves to the color kept), and cb(color) on each change.
    // onBackground returns an unsubscribe function.
    getBackground: () => ipcRenderer.invoke('viewer:background-get'),
    setBackground: (color) => ipcRenderer.invoke('viewer:background-set', color),
    onBackground: (cb) => {
      const handler = (_e, color) => cb(String(color));
      ipcRenderer.on('viewer:background', handler);
      return () => ipcRenderer.removeListener('viewer:background', handler);
    },
  },
  // Links opened with this app (a `mailto:` link when it is the user's default
  // email app - `urlSchemes` in tweakable.json): `cb(links)` gets those the app
  // was launched with, then any clicked while it runs. The page parses them.
  onOpenUrls: (cb) => {
    const handler = (_e, urls) => cb(Array.isArray(urls) ? urls : []);
    ipcRenderer.on('app:open-urls', handler);
    void ipcRenderer.invoke('app:open-urls-listen').then((queued) => {
      if (Array.isArray(queued) && queued.length) cb(queued);
    });
    return () => ipcRenderer.removeListener('app:open-urls', handler);
  },
  // Whether this app is the user's default for `<scheme>:` links (action
  // 'status'), or make it so ('set'): resolves to { state: 'default' |
  // 'not-default' | 'unavailable', reason?, opened? } - `opened` = Windows'
  // own Default apps page was opened for the user to pick the app there.
  defaultHandler: (scheme, action) => ipcRenderer.invoke('app:default-handler', scheme, action),
  // Whether this app starts at login, in the background (action 'status'),
  // or switch it ('on' / 'off'): resolves to { state: 'on' | 'off' |
  // 'unavailable', blocked?, reason? } - the core owns the login entry once
  // tweakable.json declares "startAtLogin": true. `blocked` = switched off in
  // Windows Task Manager.
  startAtLogin: (action) => ipcRenderer.invoke('app:start-at-login', action),
  // The tray's Settings item: the main process asks the page to open its
  // Settings. Returns a function that stops listening.
  onShowSettings: (cb) => {
    const handler = () => cb();
    ipcRenderer.on('app:show-settings', handler);
    return () => ipcRenderer.removeListener('app:show-settings', handler);
  },
  // About: what the app can say about itself (manifest + its own runtime
  // versions).
  info: () => ipcRenderer.invoke('app:info'),
  // The app's language ('en', 'fr', 'de', 'es', 'ja'), for the native strings
  // the main process draws (tray menu, application menu, recovery dialog). Call
  // it at load and whenever the language changes.
  setLang: (lang) => ipcRenderer.send('app:lang', String(lang)),
  // Open an http(s) page in the user's browser (never inside the app window):
  // resolves to false if it could not be.
  openUrl: (url) => ipcRenderer.invoke('shell:open-url', url),
  // Frameless-window controls + persisted window zoom for the app's own
  // titlebar/pages.
  win: {
    minimize: () => ipcRenderer.invoke('win:minimize'),
    toggleMaximize: () => ipcRenderer.invoke('win:toggle-maximize'),
    isMaximized: () => ipcRenderer.invoke('win:is-maximized'),
    onMaximized: (cb) => {
      ipcRenderer.on('win:maximized', (_e, m) => cb(Boolean(m)));
    },
    close: () => ipcRenderer.invoke('win:close'),
    // Window zoom (a persisted factor applied to the whole window;
    // Ctrl/Cmd+wheel drives it).
    getZoom: () => ipcRenderer.invoke('win:zoom-get'),
    zoomBy: (delta) => ipcRenderer.invoke('win:zoom-by', delta),
    setZoom: (factor) => ipcRenderer.invoke('win:zoom-set', factor),
    resetZoom: () => ipcRenderer.invoke('win:zoom-reset'),
    onZoom: (cb) => {
      ipcRenderer.on('win:zoom', (_e, z) => cb(Number(z)));
    },
    // Whether the titlebar shows its zoom control (a persisted app pref).
    // Ctrl/Cmd+wheel zoom works either way; this only toggles the on-screen - /
    // % / + buttons.
    getZoomControl: () => ipcRenderer.invoke('win:zoom-control-get'),
    setZoomControl: (v) => ipcRenderer.invoke('win:zoom-control-set', v),
    // Whether the titlebar shows the app's own version / the Tweakable versions
    // (official + Core): two persisted app prefs.
    getAppVersionShown: () => ipcRenderer.invoke('win:app-version-shown-get'),
    setAppVersionShown: (v) => ipcRenderer.invoke('win:app-version-shown-set', v),
    getTweakableVersionsShown: () => ipcRenderer.invoke('win:tweakable-versions-shown-get'),
    setTweakableVersionsShown: (v) => ipcRenderer.invoke('win:tweakable-versions-shown-set', v),
  },
  // The app's global shortcuts (electron/global-shortcuts.cjs): keys that work
  // from anywhere. get / set / suspend / confirm resolve to { shortcuts: [{ id,
  // label, key, defaultKey, status, systemKey }], system, waylandFallback };
  // onChange receives that state again when it changes later (under Wayland
  // the desktop answers after a while); confirm asks the desktop to hold the
  // keys it does not hold yet; configure opens the system's keyboard settings
  // when the desktop offers it; onPressed receives the id of a pressed
  // shortcut. onChange / onPressed return an unsubscribe function.
  shortcuts: {
    get: () => ipcRenderer.invoke('shortcuts:get'),
    set: (id, accel) => ipcRenderer.invoke('shortcuts:set', id, accel),
    suspend: (on) => ipcRenderer.invoke('shortcuts:suspend', !!on),
    confirm: () => ipcRenderer.invoke('shortcuts:confirm'),
    configure: () => ipcRenderer.invoke('shortcuts:configure'),
    onChange: (cb) => {
      const handler = (_e, state) => cb(state);
      ipcRenderer.on('shortcuts:changed', handler);
      return () => ipcRenderer.removeListener('shortcuts:changed', handler);
    },
    onPressed: (cb) => {
      const handler = (_e, id) => cb(String(id));
      ipcRenderer.on('shortcuts:pressed', handler);
      return () => ipcRenderer.removeListener('shortcuts:pressed', handler);
    },
  },
  // The app's own theme (system | light | dark), backed by nativeTheme in the
  // main process so the renderer's prefers-color-scheme follows it live.
  theme: {
    get: () => ipcRenderer.invoke('theme:get'),
    set: (next) => ipcRenderer.invoke('theme:set', next),
  },
  // App lifecycle signals from the main process. onReloading fires when an
  // apply starts (the core signals it the moment the user confirms, before the
  // rebuild) and when the main process reloads the page in place - the UI shows
  // a loading overlay so the window feels like it stays put (it does) rather
  // than closing and reopening. onApplyAborted fires if that apply then FAILS
  // (build error, no reload) so the UI clears the overlay again. On success the
  // page reload clears it (a fresh page mounts without it).
  lifecycle: {
    onReloading: (cb) => {
      ipcRenderer.on('app:reloading', () => cb());
    },
    onApplyAborted: (cb) => {
      ipcRenderer.on('app:apply-aborted', () => cb());
    },
  },
  // The human-approval gate's pending-review count, fed by the core (it owns
  // the git history
  // + apply gate). The titlebar shows a "changes to review" indicator when it
  //   is > 0. get for
  // the initial value on mount, onPending for live updates.
  review: {
    getPending: () => ipcRenderer.invoke('review:pending-get'),
    onPending: (cb) => {
      ipcRenderer.on('app:pending', (_e, count) => cb(Number(count) || 0));
    },
    // Whether the assistant is mid-turn: the titlebar pill goes inert while
    // true (the pending set is incomplete until the turn ends). get for mount,
    // on for live pushes.
    getBusy: () => ipcRenderer.invoke('review:busy-get'),
    onBusy: (cb) => {
      ipcRenderer.on('app:busy', (_e, busy) => cb(!!busy));
    },
    // Open the assistant AND its Review-changes panel (the review UI lives in
    // the assistant).
    open: () => ipcRenderer.invoke('review:open'),
  },
  // The titlebar's Assistant button: main.cjs relays this to the Tweakable
  // core, which shows the assistant window over the app. NEVER remove the
  // button that calls this.
  assistant: {
    // Optional `draft`: text to pre-fill in the assistant's message box (e.g. a
    // suggested request the user clicked). It is only placed there - the user
    // reviews it and presses Send.
    summon: (draft) =>
      ipcRenderer.invoke('assistant:summon', typeof draft === 'string' ? draft : undefined),
    // The titlebar's trial pill: show the assistant AND open its Settings >
    // License section (where a serial is entered), so registering is one click
    // away rather than two.
    // Show the assistant ON ITS CHAT: it closes its Settings and conversation
    // history, so what the app points at there (the camera button) is in view.
    summonChat: () => ipcRenderer.invoke('assistant:summon-chat'),
    summonLicense: () => ipcRenderer.invoke('assistant:summon-license'),
    // Show the assistant AND open its own Settings, on `section` when given
    // (e.g. 'ai' = the AI provider / sign-in; omit it for the first section).
    // For links such as the app's help.
    openSettings: (section) =>
      ipcRenderer.invoke(
        'assistant:open-settings',
        typeof section === 'string' ? section : undefined,
      ),
    // Tell the Assistant what the user is looking at right now, as a short
    // plain sentence (e.g. 'The player is in room 3, "The high ledge"'). The
    // core adds it to each request the user sends, so one that does not say
    // where ("change this one") is understood. Call it whenever it changes; ''
    // clears it.
    setContext: (text) =>
      ipcRenderer.send('assistant:context', typeof text === 'string' ? text : ''),
  },
  // Recovery: the app's error boundary (its recovery card) reports a fatal
  // render error here so the main process prints it on the output the core
  // watches. The card does Reload + assistant summon directly (location.reload
  // / assistant.summon above).
  recovery: {
    report: (info) => ipcRenderer.invoke('app:report-error', info),
    // Signal that the app has mounted/hydrated, so the main process's Layer 2
    // "never became ready" watchdog (electron/main.cjs) knows the page actually
    // came up. Fire-and-forget.
    ready: () => ipcRenderer.send('app:ready'),
  },
  // Fire an OS desktop notification from the app's own main process.
  notify: (opts) => ipcRenderer.invoke('notify:show', opts),
});
