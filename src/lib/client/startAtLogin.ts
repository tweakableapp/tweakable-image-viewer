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
   * 'unsupported' (this system), 'core-too-old' (a Tweakable Desktop older than
   * CORE_FOR_START_AT_LOGIN, which would never answer), 'failed'.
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
 * The first Tweakable Desktop core that owns the login entry. tweakable.json's
 * `targetKit.minVersion` keeps the viewer off an older Kit, but only a core
 * 1.6.0 or newer reads it: on an older one the viewer still installs, so it
 * says what to update instead of waiting for an answer that never comes.
 */
export const CORE_FOR_START_AT_LOGIN = [1, 5, 1];

/**
 * Whether the running core (its "MAJOR.MINOR.PATCH", from
 * window.tweakable.info) is older than CORE_FOR_START_AT_LOGIN. Unknown (a
 * standalone run) = no.
 */
export function coreTooOldForStartAtLogin(coreVersion: string | null | undefined): boolean {
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(coreVersion ?? '');
  if (!m) return false;
  const have = [Number(m[1]), Number(m[2]), Number(m[3])];
  for (let i = 0; i < 3; i++) {
    if (have[i] !== CORE_FOR_START_AT_LOGIN[i]) return have[i] < CORE_FOR_START_AT_LOGIN[i];
  }
  return false;
}

/**
 * Ask the core (no answer = unavailable).
 */
export async function askStartAtLogin(
  action: 'status' | 'on' | 'off',
  coreVersion?: string | null,
): Promise<StartAtLoginState> {
  if (coreTooOldForStartAtLogin(coreVersion))
    return { state: 'unavailable', reason: 'core-too-old' };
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
  if (s.reason === 'core-too-old') {
    return {
      en: 'Needs Tweakable Desktop 1.5 or newer: download it again from tweakable.app and install it over this one - your apps and their data are kept.',
      fr: 'Nécessite Tweakable Desktop 1.5 ou plus récent : téléchargez-le de nouveau sur tweakable.app et installez-le par-dessus celui-ci - vos applications et leurs données sont conservées.',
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
