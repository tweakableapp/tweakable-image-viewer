//==============================================================================
// tweakableSite.ts - Tweakable's website, which this app links to (Settings >
// About), and how such a link opens: in the user's browser (the main process's
// shell:open-url), never inside the app window. In a plain browser (a dev run
// without Electron) the link stays a normal link.
//==============================================================================

/**
 * Tweakable's website.
 */
export const TWEAKABLE_URL = 'https://tweakable.app';

/**
 * A website link's click handler: open `url` in the user's browser instead of
 * following the link. Without the Electron bridge (a plain browser) it does
 * nothing, so the link is followed as usual.
 */
export function openInBrowser(e: { preventDefault(): void }, url: string): void {
  const openUrl = typeof window !== 'undefined' ? window.tweakable?.openUrl : undefined;
  if (!openUrl) return;
  e.preventDefault();
  void openUrl(url);
}
