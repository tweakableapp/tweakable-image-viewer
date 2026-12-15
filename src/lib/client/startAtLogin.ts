// SPDX-License-Identifier: LicenseRef-Tweakable
// Copyright (c) Tweakable - https://tweakable.app/license
//==============================================================================
// startAtLogin.ts - the words of "Start at login, in the background"
// (Settings > General): what the setting does, why it may be unavailable, and
// the steps only the USER can take (an OS list where they can switch it off).
//
// The state comes from the Tweakable core, which owns the login entry because
// tweakable.json declares "startAtLogin": true (window.tweakable.startAtLogin,
// electron/preload.cjs -> electron/main.cjs -> the core). The core turns it on
// at the installed app's first launch; after that it is the user's choice.
//==============================================================================

type Text = { en: string; fr: string };

/**
 * What the core answers.
 */
export interface StartAtLoginState {
  state: 'on' | 'off' | 'unavailable';
  /**
   * Why it is unavailable: 'not-installed' (a test copy, not the installed
   * app), 'not-declared' (tweakable.json lost its "startAtLogin": true),
   * 'unsupported' (this system, or a core too old), 'failed'.
   */
  reason?: string;
  /**
   * On, but switched off in the OS's own list (Windows Task Manager > Startup
   * apps): turning the setting on again lifts it.
   */
  blocked?: boolean;
}

/**
 * Before the core answered.
 */
export const START_AT_LOGIN_UNKNOWN: StartAtLoginState = { state: 'unavailable' };

/**
 * Ask the core (no answer = unavailable).
 */
export async function askStartAtLogin(action: 'status' | 'on' | 'off'): Promise<StartAtLoginState> {
  try {
    const r = await window.tweakable?.startAtLogin?.(action);
    if (r && (r.state === 'on' || r.state === 'off' || r.state === 'unavailable')) return r;
  } catch {
    // An older preload / core: unavailable.
  }
  return { state: 'unavailable', reason: 'unsupported' };
}

/**
 * The setting's description, under its name.
 */
export function startAtLoginHelp(s: StartAtLoginState): Text {
  if (s.state !== 'unavailable') {
    return {
      en: 'The viewer starts hidden when you log in and stays ready in the background, so an image opens at once. It uses some memory while it waits.',
      fr: "La visionneuse démarre masquée à l'ouverture de session et reste prête en arrière-plan : une image s'ouvre aussitôt. Elle utilise un peu de mémoire en attendant.",
    };
  }
  if (s.reason === 'not-installed') {
    return {
      en: 'Available in the installed app (this is a test copy).',
      fr: "Disponible dans l'application installée (ceci est une copie de test).",
    };
  }
  return {
    en: 'Not available here.',
    fr: 'Pas disponible ici.',
  };
}

/**
 * The step the user may have to take themselves (often none).
 */
export function startAtLoginSteps(s: StartAtLoginState, platform: string): Text[] {
  if (s.state !== 'on') return [];
  if (s.blocked && platform === 'win32') {
    return [
      {
        en: 'Windows has it switched off: open Task Manager (Ctrl+Shift+Esc) > Startup apps and enable the Tweakable entry - or turn this setting off and on again.',
        fr: "Windows l'a désactivé : ouvrez le Gestionnaire des tâches (Ctrl+Maj+Échap) > Applications de démarrage et activez l'entrée Tweakable - ou désactivez puis réactivez ce réglage.",
      },
    ];
  }
  if (platform === 'darwin') {
    return [
      {
        en: 'macOS may show a “Background Items Added” notice: that is this setting. If the viewer does not start at login, check System Settings > General > Login Items and allow it under “Allow in the Background”.',
        fr: "macOS peut afficher une notification « Éléments d'arrière-plan ajoutés » : c'est ce réglage. Si la visionneuse ne démarre pas à l'ouverture de session, vérifiez Réglages Système > Général > Ouverture et autorisez-la sous « Autoriser en arrière-plan ».",
      },
    ];
  }
  return [];
}
