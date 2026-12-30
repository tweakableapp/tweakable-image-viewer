# Tweakable Image Viewer

A fast image viewer, built as a **Tweakable app** on the **Tweakable Desktop** Kit (major 1): the user
reshapes it by asking the Tweakable Assistant.

- **Open an image from the file manager** (Open with, or the viewer as the default app for a type):
  JPEG, PNG, GIF, WebP, AVIF, BMP, ICO and SVG.
- **Always ready**: the window is kept hidden between images, so the next one shows at once, full
  screen on a plain background. Esc or a click of the mouse wheel closes the picture (or only leaves
  full screen: Settings > General > Esc key and wheel click).
- **Fit, never enlarge**: an image bigger than the window is scaled down so all of it is visible; a
  smaller one is shown at its real size.
- **Zoom and move**: the mouse wheel zooms around the pointer (always stopping on 100%), Ctrl +
  click shows the real size; drag a picture bigger than the window.
- **Previous / next** in the picture's folder: ← / →, or the arrows that show near the side
  edges. The Sort menu sets the order (name, date modified, size or type).
- **Convert** the picture to PNG, JPEG, GIF or WebP (the Convert menu): saved where you say,
  beside the picture by default, with settings that suit most pictures (JPEG quality 92%, WebP
  lossless from a lossless picture); the new image opens.
- **Resize** the picture from 25% to 200% (the Resize menu), with Lanczos-3 resampling: edges stay
  sharp when enlarging, no jagged lines when shrinking. Saved beside it in its own format; the new
  image opens.
- **Annotate** the picture (the Annotate button): outlined rectangles and arrows in any color and
  four thicknesses, and blurred rectangles that hide what is under them for good (nothing of it
  stays in the saved file). Every shape can be moved, reshaped, restyled or deleted until saved;
  Ctrl + Z / Ctrl + Y undo and redo. Save writes over the picture (after a question), Save as... a
  new file.
- **Print** the picture (File > Print..., Ctrl + P): alone on the page, fitted to it, the paper
  turned to the picture's shape, through your system's print dialog. With no printer installed, the
  picture is saved as a PDF instead.
- **Full screen or a window**: a double-click anywhere (or F11) switches between them.
- **Bars at the top and bottom edges** in full screen, shown together when the pointer comes near
  either edge: the File (Open..., Ctrl + O; Print..., Ctrl + P), Convert, Resize and Sort menus, Annotate, the
  Assistant, Settings, the zoom and the window buttons at the top (a double-click on it leaves full
  screen); the picture's name, its size in pixels and its file's size at the bottom (in a regular
  window, that small bar is always under the picture).
- **Starts at login, in the background** (on by default, a switch in Settings > General): the first
  image of the day opens as fast as the next ones. Tweakable Desktop keeps the login entry
  (`"startAtLogin": true` in `tweakable.json`, core 1.5.1 or later).
- **Your background color** around the picture (Settings > Appearance): six presets or any color.
- **English, French, German, Spanish and Japanese**, light + dark theme.

A paid app: a 14-day trial, then Tweakable Pro.

This README describes the app as shipped. The app is malleable: once its user reshapes it, the code
is the truth and this README can differ from it (the Assistant keeps `AGENTS.md` in step, not this
file).

## Layout

A full-stack SvelteKit (adapter-node) app in TypeScript, with its own Node backend, its own SQLite
database (`data.db`, on `node:sqlite`) and its own Electron main process.

- `tweakable.json` - the manifest (identity `tweakable-image-viewer`, target Kit, build / run
  contract, the declared image types, paid).
- `electron/` - the main process (`main.cjs`: window, backend supervision, tray; `tray-linux.cjs`: the
  Linux tray icon, kept under the tray's chevron), and the viewer's part (`viewer.cjs`: the
  `twk-image:` protocol that serves the opened images to the page).
- `src/routes/` - the viewer page and the API (`api/settings/`).
- `src/lib/` - `server/` (database, settings), `common/` (the language context), `client/` (UI
  components, the viewer's helpers).
- `AGENTS.md` - the guide the Tweakable Assistant reads; read it before changing the app.

## Development

Run it from source on a checkout of the
[Tweakable Desktop](https://github.com/tweakableapp/tweakable-desktop) core (an unpackaged core), from the
core's folder:

```sh
KIT_APP_DIR=<this folder> npm start
```

Without a core, `npm install` then `npm run dev` serves the app in a browser - without the Electron
side: no titlebar actions, tray, opened files or Assistant.

An app installer for an installed Kit is built and signed with the core's tools:
`npm run app:linux -- --app <this folder>` (also `app:win`), then `npm run app:sign`.

Checks:

```sh
npm run check        # svelte-check
npm run lint         # prettier + eslint
npm test             # unit tests (vitest)
npm run test:e2e     # end-to-end (Playwright; once: npx playwright install chromium)
```

## Contributing

Bug reports and ideas are welcome as issues; questions go to Discussions. Pull requests are not accepted
yet. See [CONTRIBUTING.md](CONTRIBUTING.md), and [SECURITY.md](SECURITY.md) for a security problem.

The code was developed privately: this repository's history starts at the version it was first published
at.

## License

Source-available under the Tweakable License - see [LICENSE](LICENSE) ([LICENSE.fr](LICENSE.fr)).
