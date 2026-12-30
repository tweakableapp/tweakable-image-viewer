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

import type { Label as Text } from '$lib/common/i18n';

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
      de: 'Der Viewer startet bei der Anmeldung ausgeblendet und bleibt im Hintergrund bereit, sodass sich ein Bild sofort öffnet. Während er wartet, belegt er etwas Arbeitsspeicher.',
      es: 'El visor se inicia oculto al iniciar sesión y queda listo en segundo plano, para que una imagen se abra al instante. Usa algo de memoria mientras espera.',
      ja: 'ログイン時にビューアーが非表示で起動し、バックグラウンドで待機するため、画像がすぐに開きます。待機中は多少のメモリを使用します。',
    };
  }
  if (s.reason === 'core-too-old') {
    return {
      en: 'Needs Tweakable Desktop 1.5 or newer: download it again from tweakable.app and install it over this one - your apps and their data are kept.',
      fr: 'Nécessite Tweakable Desktop 1.5 ou plus récent : téléchargez-le de nouveau sur tweakable.app et installez-le par-dessus celui-ci - vos applications et leurs données sont conservées.',
      de: 'Benötigt Tweakable Desktop 1.5 oder neuer: Lade es erneut von tweakable.app herunter und installiere es über diese Version - deine Apps und ihre Daten bleiben erhalten.',
      es: 'Necesita Tweakable Desktop 1.5 o posterior: descárgalo de nuevo desde tweakable.app e instálalo sobre esta versión (tus apps y sus datos se conservan).',
      ja: 'Tweakable Desktop 1.5以降が必要です：tweakable.appからもう一度ダウンロードして、今のものに上書きインストールしてください（アプリとそのデータはそのまま残ります）。',
    };
  }
  if (s.reason === 'not-installed') {
    return {
      en: 'Available in the installed app (this is a test copy).',
      fr: "Disponible dans l'application installée (ceci est une copie de test).",
      de: 'In der installierten App verfügbar (dies ist eine Testkopie).',
      es: 'Disponible en la app instalada (esta es una copia de prueba).',
      ja: 'インストールされたアプリで使用できます（これはテスト用のコピーです）。',
    };
  }
  return {
    en: 'Not available here.',
    fr: 'Pas disponible ici.',
    de: 'Hier nicht verfügbar.',
    es: 'No disponible aquí.',
    ja: 'ここでは使用できません。',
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
        de: 'Windows hat es deaktiviert: Öffne den Task-Manager (Ctrl+Shift+Esc) > Autostart-Apps und aktiviere den Tweakable-Eintrag - oder schalte diese Einstellung aus und wieder ein.',
        es: 'Windows lo tiene desactivado: abre el Administrador de tareas (Ctrl+Shift+Esc) > Aplicaciones de arranque y habilita la entrada de Tweakable, o desactiva este ajuste y vuelve a activarlo.',
        ja: 'Windowsでオフになっています：タスクマネージャー（Ctrl+Shift+Esc）の「スタートアップアプリ」を開いてTweakableの項目を有効にするか、この設定をいったんオフにしてからもう一度オンにしてください。',
      },
    ];
  }
  if (platform === 'darwin') {
    return [
      {
        en: 'macOS may show a “Background Items Added” notice: that is this setting. If the viewer does not start at login, check System Settings > General > Login Items and allow it under “Allow in the Background”.',
        fr: "macOS peut afficher une notification « Éléments d'arrière-plan ajoutés » : c'est ce réglage. Si la visionneuse ne démarre pas à l'ouverture de session, vérifiez Réglages Système > Général > Ouverture et autorisez-la sous « Autoriser en arrière-plan ».",
        de: 'macOS zeigt eventuell den Hinweis „Hintergrundobjekte hinzugefügt“: Das ist diese Einstellung. Startet der Viewer bei der Anmeldung nicht, sieh unter Systemeinstellungen > Allgemein > Anmeldeobjekte nach und erlaube ihn unter „Im Hintergrund erlauben“.',
        es: 'macOS puede mostrar el aviso “Ítems en segundo plano añadidos”: es este ajuste. Si el visor no se abre al iniciar sesión, revisa Ajustes del Sistema > General > Ítems de inicio y permítelo en “Permitir en segundo plano”.',
        ja: 'macOSで「バックグラウンド項目が追加されました」という通知が表示されることがあります：これはこの設定によるものです。ログイン時にビューアーが起動しない場合は、システム設定 > 一般 > ログイン項目を確認し、「バックグラウンドでの実行を許可」で許可してください。',
      },
    ];
  }
  return [];
}
