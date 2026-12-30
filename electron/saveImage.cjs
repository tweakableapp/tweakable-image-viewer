// SPDX-License-Identifier: LicenseRef-Tweakable
// Copyright (c) Tweakable - https://tweakable.app/license
//==============================================================================
// electron/saveImage.cjs - the main-process side of saving a picture the page
// made (Convert, Resize, Annotate): the bytes of a picture on screen for the
// page to decode again, the save dialog of a new file, Annotate > Save over
// the picture's own file, and File > Save as... (a copy of the picture).
//
// Every write goes through writeImageFile: written beside its target, then put
// in its place, so a failure never leaves half a file; a link keeps pointing at
// its file, and the file keeps its permissions.
//==============================================================================

'use strict';

const fs = require('node:fs');
const path = require('node:path');

/**
 * The formats a new picture is saved in, by the extension the page gives
 * (convert.ts CONVERT_FORMATS): the name and the extensions the save dialog
 * shows.
 */
const SAVED_FORMATS = {
  png: { name: 'PNG', extensions: ['png'] },
  jpg: { name: 'JPEG', extensions: ['jpg', 'jpeg'] },
  gif: { name: 'GIF', extensions: ['gif'] },
  webp: { name: 'WebP', extensions: ['webp'] },
};

/**
 * The format a copy of `filePath` is saved in (File > Save as...): its own,
 * by its extension - a name + the extensions for the save dialog's filter
 * (SAVED_FORMATS' when it is one of them, else the extension in capitals:
 * "SVG"), and the `extension` a name typed without one gets. A file with no
 * extension gets no filter and none added.
 */
function copyFormatOf(filePath) {
  const extension = path.extname(filePath).slice(1).toLowerCase();
  if (!extension) return { format: { name: '', extensions: [] }, extension: '' };
  const known = Object.values(SAVED_FORMATS).find((f) => f.extensions.includes(extension));
  return {
    format: known ?? { name: extension.toUpperCase(), extensions: [extension] },
    extension,
  };
}

/**
 * Write `bytes` as the file `target`: beside it first, then put in its place.
 * A link is followed (its file gets the picture, the link stays), and a file
 * replaced keeps its permissions.
 */
async function writeImageFile(target, bytes) {
  let real = target;
  try {
    real = await fs.promises.realpath(target);
  } catch {
    // A new file: written where it was asked.
  }
  let mode;
  try {
    mode = (await fs.promises.stat(real)).mode & 0o777;
  } catch {
    // A new file: the usual permissions.
  }
  const temp = `${real}.tweakable-saving`;
  try {
    await fs.promises.writeFile(temp, bytes);
    if (mode !== undefined) await fs.promises.chmod(temp, mode);
    await fs.promises.rename(temp, real);
  } catch (err) {
    fs.promises.rm(temp, { force: true }).catch(() => {});
    throw err;
  }
}

/**
 * The saving side of the viewer window `getWindow()`. `t(en, fr, de, es, ja)`
 * = the app's language; `viewer` = viewer.cjs (which files the page may show);
 * `startDir()` = where the file picker starts (a new picture with no source
 * folder is saved there).
 */
function createImageSaving({ getWindow, t, viewer, startDir }) {
  // Here, not at the top: writeImageFile also loads outside Electron (tests).
  const { dialog } = require('electron');

  /**
   * True while a save asks or writes: a second one is refused, not queued.
   */
  let saving = false;

  /**
   * Ask "Replace?" in the window; true when the user said yes.
   */
  async function confirmReplace(win, { message, detail, replaceFirst }) {
    const { response } = await dialog.showMessageBox(win, {
      type: 'question',
      buttons: [
        t('Replace', 'Remplacer', 'Ersetzen', 'Reemplazar', '置き換え'),
        t('Cancel', 'Annuler', 'Abbrechen', 'Cancelar', 'キャンセル'),
      ],
      defaultId: replaceFirst ? 0 : 1,
      cancelId: 1,
      message,
      ...(detail ? { detail } : {}),
    });
    return response === 0;
  }

  /**
   * The window when no other save is under way, else null.
   */
  function windowToSave() {
    const win = getWindow();
    return !saving && win && !win.isDestroyed() ? win : null;
  }

  /**
   * The bytes of a picture on screen (Convert, Resize and Annotate decode them
   * again): only a file the page may show (viewer.isAllowedImageFile), null
   * otherwise.
   */
  async function imageBytes(filePath) {
    if (!viewer.isAllowedImageFile(filePath)) return null;
    try {
      return await fs.promises.readFile(path.resolve(filePath));
    } catch (err) {
      console.error('[app] viewer: could not read the picture:', err && err.message);
      return null;
    }
  }

  /**
   * Show the save dialog (`title`, starting at `defaultPath`, filtered on
   * `format`: { name, extensions } - an image format, or with a `label` the
   * filter's whole name) and give the file the user picked, or null when
   * canceled. `message` = a line shown in the dialog itself (macOS shows no
   * title). A name typed without an extension gets `extension` (the Linux
   * dialog adds none); that other name was not the one confirmed, so the user
   * is asked before it is replaced.
   */
  async function askSaveTarget(win, { title, message, defaultPath, format, extension }) {
    const result = await dialog.showSaveDialog(win, {
      title,
      ...(message ? { message } : {}),
      defaultPath,
      ...(format.extensions.length
        ? {
            filters: [
              {
                name:
                  format.label ??
                  t(
                    `${format.name} image`,
                    `Image ${format.name}`,
                    `${format.name}-Bild`,
                    `Imagen ${format.name}`,
                    `${format.name}画像`,
                  ),
                extensions: format.extensions,
              },
            ],
          }
        : {}),
      properties: ['createDirectory', 'showOverwriteConfirmation'],
    });
    if (result.canceled || !result.filePath) return null;
    let target = result.filePath;
    if (extension && !path.extname(target)) {
      target = `${target}.${extension}`;
      if (
        fs.existsSync(target) &&
        !(await confirmReplace(win, {
          message: t(
            `${path.basename(target)} already exists. Replace it?`,
            `${path.basename(target)} existe déjà. Le remplacer ?`,
            `${path.basename(target)} ist bereits vorhanden. Ersetzen?`,
            `${path.basename(target)} ya existe. ¿Reemplazarlo?`,
            `${path.basename(target)}はすでに存在します。置き換えますか？`,
          ),
        }))
      ) {
        return null;
      }
    }
    return target;
  }

  /**
   * Convert, Resize, Annotate > Save as: show the save dialog for the new
   * picture (in the source picture's folder, under `fileName`; `purpose` =
   * 'convert', 'resize' or 'annotate' names it in the title), then write its
   * bytes there; the page then shows the saved file in place of its source.
   * Resolves to { path } once saved, { canceled: true } when the user
   * canceled, { error } when it could not be written.
   */
  async function saveNewImage(request) {
    const { purpose, sourcePath, fileName, extension, bytes } = request || {};
    const win = windowToSave();
    if (
      !win ||
      typeof fileName !== 'string' ||
      !fileName ||
      !Object.hasOwn(SAVED_FORMATS, extension) ||
      !(bytes instanceof Uint8Array)
    ) {
      return { canceled: true };
    }
    saving = true;
    try {
      // Beside the source picture (the one on screen), else where the file
      // picker starts.
      const dir = viewer.isAllowedImageFile(sourcePath)
        ? path.dirname(path.resolve(sourcePath))
        : await startDir();
      const target = await askSaveTarget(win, {
        title:
          purpose === 'resize'
            ? t(
                'Save the resized image',
                "Enregistrer l'image redimensionnée",
                'Das Bild mit geänderter Größe speichern',
                'Guardar la imagen redimensionada',
                'サイズを変更した画像を保存',
              )
            : purpose === 'annotate'
              ? t(
                  'Save the annotated image',
                  "Enregistrer l'image annotée",
                  'Das beschriftete Bild speichern',
                  'Guardar la imagen anotada',
                  '注釈付きの画像を保存',
                )
              : t(
                  'Save the converted image',
                  "Enregistrer l'image convertie",
                  'Das konvertierte Bild speichern',
                  'Guardar la imagen convertida',
                  '変換した画像を保存',
                ),
        defaultPath: path.join(dir, path.basename(fileName)),
        format: SAVED_FORMATS[extension],
        extension,
      });
      if (!target) return { canceled: true };
      await writeImageFile(target, bytes);
      // The page opens it next: it may show it.
      viewer.allowImageFiles([target]);
      console.log(`[app] viewer: new image saved (${purpose}, ${extension})`);
      return { path: target };
    } catch (err) {
      console.error('[app] viewer: the new image could not be saved:', err && err.message);
      return { error: String((err && err.message) || err) };
    } finally {
      saving = false;
    }
  }

  /**
   * File > Save as...: save a copy of the picture on screen (only a file the
   * page may show), its bytes as they are, through the save dialog: in its
   * folder, under its own name, filtered on its own format (copyFormatOf).
   * The page then shows the copy. The same answers as saveNewImage.
   */
  async function saveImageCopy(sourcePath) {
    const win = windowToSave();
    if (!win || !viewer.isAllowedImageFile(sourcePath)) return { canceled: true };
    saving = true;
    const source = path.resolve(sourcePath);
    try {
      const { format, extension } = copyFormatOf(source);
      const target = await askSaveTarget(win, {
        title: t(
          'Save a copy of the image',
          "Enregistrer une copie de l'image",
          'Eine Kopie des Bildes speichern',
          'Guardar una copia de la imagen',
          '画像のコピーを保存',
        ),
        defaultPath: source,
        format,
        extension,
      });
      if (!target) return { canceled: true };
      // Read before writing: the copy may be saved over the picture itself.
      await writeImageFile(target, await fs.promises.readFile(source));
      viewer.allowImageFiles([target]);
      console.log(`[app] viewer: a copy of the image saved (${extension || 'no extension'})`);
      return { path: target };
    } catch (err) {
      console.error('[app] viewer: the copy could not be saved:', err && err.message);
      return { error: String((err && err.message) || err) };
    } finally {
      saving = false;
    }
  }

  /**
   * File > Print... with no printer installed (print.cjs): the picture's
   * print sheet saved as a PDF instead. The save dialog says why it opened and
   * starts beside the picture, under its name; `makePdf()` then gives the
   * PDF's bytes. Resolves to { saved: <the file's name> } once saved,
   * { canceled: true } or { error }.
   */
  async function savePrintPdf({ sourcePath, makePdf }) {
    const win = windowToSave();
    if (!win || typeof makePdf !== 'function') return { canceled: true };
    saving = true;
    try {
      const known = viewer.isAllowedImageFile(sourcePath);
      const source = known ? path.resolve(sourcePath) : '';
      const why = t(
        'No printer is installed: save the image as a PDF',
        "Aucune imprimante n'est installée : enregistrer l'image en PDF",
        'Kein Drucker installiert: Bild als PDF speichern',
        'No hay ninguna impresora instalada: guarda la imagen como PDF',
        'プリンターがインストールされていません：画像をPDFとして保存してください',
      );
      const target = await askSaveTarget(win, {
        title: why,
        message: why,
        defaultPath: path.join(
          known ? path.dirname(source) : await startDir(),
          `${known ? path.basename(source, path.extname(source)) : 'image'}.pdf`,
        ),
        format: {
          name: 'PDF',
          extensions: ['pdf'],
          label: t(
            'PDF document',
            'Document PDF',
            'PDF-Dokument',
            'Documento PDF',
            'PDFドキュメント',
          ),
        },
        extension: 'pdf',
      });
      if (!target) return { canceled: true };
      await writeImageFile(target, await makePdf());
      console.log('[app] viewer: no printer installed, the image saved as a PDF');
      return { saved: path.basename(target) };
    } catch (err) {
      console.error('[app] viewer: the PDF could not be saved:', err && err.message);
      return { error: String((err && err.message) || err) };
    } finally {
      saving = false;
    }
  }

  /**
   * Annotate > Save: write the annotated picture over its own file (only a
   * file the page may show, in the format of its extension), once the user
   * confirmed. Resolves to { path } once saved, { canceled: true } or
   * { error }.
   */
  async function saveOverImage(request) {
    const { sourcePath, extension, bytes } = request || {};
    const win = windowToSave();
    if (
      !win ||
      !viewer.isAllowedImageFile(sourcePath) ||
      !Object.hasOwn(SAVED_FORMATS, extension) ||
      !SAVED_FORMATS[extension].extensions.includes(
        path.extname(sourcePath).slice(1).toLowerCase(),
      ) ||
      !(bytes instanceof Uint8Array)
    ) {
      return { canceled: true };
    }
    saving = true;
    const target = path.resolve(sourcePath);
    try {
      const replace = await confirmReplace(win, {
        message: t(
          `Save the annotations into ${path.basename(target)}?`,
          `Enregistrer les annotations dans ${path.basename(target)} ?`,
          `Die Beschriftungen in ${path.basename(target)} speichern?`,
          `¿Guardar las anotaciones en ${path.basename(target)}?`,
          `注釈を${path.basename(target)}に保存しますか？`,
        ),
        detail: t(
          'The picture as it is now will be replaced: it cannot be brought back.',
          "L'image telle qu'elle est maintenant sera remplacée : elle ne pourra pas être récupérée.",
          'Das Bild in seinem jetzigen Zustand wird ersetzt: Es lässt sich nicht wiederherstellen.',
          'La imagen tal como está ahora se reemplazará: no se podrá recuperar.',
          '現在の画像は置き換えられます：元に戻すことはできません。',
        ),
        replaceFirst: true,
      });
      if (!replace) return { canceled: true };
      await writeImageFile(target, bytes);
      console.log(`[app] viewer: annotated image saved over its file (${extension})`);
      return { path: target };
    } catch (err) {
      console.error('[app] viewer: the annotated image could not be saved:', err && err.message);
      return { error: String((err && err.message) || err) };
    } finally {
      saving = false;
    }
  }

  return { imageBytes, saveNewImage, saveImageCopy, saveOverImage, savePrintPdf };
}

module.exports = { copyFormatOf, createImageSaving, writeImageFile };
