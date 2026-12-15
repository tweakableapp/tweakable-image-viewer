// SPDX-License-Identifier: LicenseRef-Tweakable
// Copyright (c) Tweakable - https://tweakable.app/license

import adapter from '@sveltejs/adapter-node';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';

// Full-stack app config. adapter-node produces a real Node server
// (build/index.js) that the app's own Electron main process (electron/main.cjs)
// spawns on the core's bundled node and loads in the app window over localhost.
// The app talks to its own backend over ordinary HTTP.
/** @type {import('@sveltejs/kit').Config} */
const config = {
  preprocess: vitePreprocess(),
  kit: {
    adapter: adapter(),
    /**
     * The app window loads only the app's own backend. Everything it needs is
     * same-origin (that backend on localhost) - except the opened images, on
     * the main process's twk-image: protocol - so a tight CSP holds. Scripts
     * stay locked to 'self' (default-src fallback) with SvelteKit's automatic
     * nonces/hashes.
     *
     * style-src NEEDS 'unsafe-inline': the page sizes the image with dynamic
     * inline style attributes (style="width:{w}px"), whose values vary per
     * image and so can't be covered by a static hash - and CSP hashes never
     * apply to style ATTRIBUTES regardless. Without this, the browser refuses
     * those inline styles, so the image is never sized. 'unsafe-inline' for
     * styles is low-risk (styles can't execute JS) and scoped to a same-origin
     * local app. Keep 'unsafe-inline' the ONLY token here: adding a
     * nonce/hash would make CSP ignore 'unsafe-inline' and re-break the style
     * attributes.
     */
    csp: {
      directives: {
        'default-src': ['self'],
        'style-src': ['self', 'unsafe-inline'],
        /**
         * twk-image: = the images opened with the app, served by its main
         * process (electron/viewer.cjs); blob: = a picture decoded again to
         * be converted (src/lib/client/convert.ts).
         */
        'img-src': ['self', 'data:', 'blob:', 'twk-image:'],
        'connect-src': ['self'],
        'base-uri': ['self'],
      },
    },
  },
};

export default config;
