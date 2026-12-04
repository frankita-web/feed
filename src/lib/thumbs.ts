"use client";

import { useEffect, useSyncExternalStore } from "react";

/*
 * Miniaturas livianas de las fotos y videos guardados en internet (/api/media/…).
 *
 * Cada foto o video se descarga UNA vez por navegador: se achica a una miniatura JPEG
 * (lado largo 1200 px, suficiente para la grilla y el PDF) y se guarda aquí, en IndexedDB.
 * Después la grilla y el PDF usan la miniatura y no vuelven a pedir el original a Vercel,
 * que es lo que gastaba la transferencia de datos de Blob.
 */

const DB_NAME = "feed-thumbs";
const STORE = "thumbs";
const MAX_SIDE = 1200;
const QUALITY = 0.8;

let dbPromise: Promise<IDBDatabase> | null = null;

function db() {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

async function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>) {
  const d = await db();
  return new Promise<T>((resolve, reject) => {
    const req = fn(d.transaction(STORE, mode).objectStore(STORE));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

// Como en images.ts: bytes + tipo, porque Safari no siempre guarda Blobs en IndexedDB.
type Stored = { type: string; data: ArrayBuffer };

/** Solo lo guardado en internet usa miniatura; lo local y lo de public/ ya es gratis. */
export const isRemoteMedia = (id: string | null | undefined): boolean =>
  !!id && id.startsWith("/api/media/");

const isVideo = (id: string, kind?: "video") => kind === "video" || /\.(mp4|mov|webm|m4v)$/i.test(id);

function toJpeg(source: CanvasImageSource, width: number, height: number) {
  const scale = Math.min(1, MAX_SIDE / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  canvas.getContext("2d")!.drawImage(source, 0, 0, canvas.width, canvas.height);
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("sin miniatura"))), "image/jpeg", QUALITY),
  );
}

/** Error con el código HTTP, para distinguir "se borró" (404) de "internet no responde". */
class FetchError extends Error {
  constructor(public status: number) {
    super(`estado ${status}`);
  }
}

async function photoThumb(url: string) {
  const response = await fetch(url);
  if (!response.ok) throw new FetchError(response.status);
  const bitmap = await createImageBitmap(await response.blob());
  try {
    return await toJpeg(bitmap, bitmap.width, bitmap.height);
  } finally {
    bitmap.close();
  }
}

/** Primer cuadro del video. El navegador baja solo lo necesario para mostrarlo. */
async function videoThumb(url: string) {
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "metadata";
  video.src = url;
  try {
    await new Promise((ok, fail) => {
      video.onloadeddata = ok;
      video.onerror = () => fail(new FetchError(0));
      setTimeout(() => fail(new FetchError(0)), 20_000);
    });
    video.currentTime = Math.min(0.1, video.duration / 2 || 0);
    await new Promise((ok) => {
      video.onseeked = ok;
      setTimeout(ok, 5000);
    });
    return await toJpeg(video, video.videoWidth, video.videoHeight);
  } finally {
    video.removeAttribute("src");
    video.load();
  }
}

// Object URLs compartidas por todos los cuadros.
const urls = new Map<string, string | null>();
const gone = new Set<string>();
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

// Una sola descarga por archivo aunque lo pidan varios cuadros a la vez.
const pending = new Map<string, Promise<Blob | null>>();

/**
 * La miniatura de un archivo guardado en internet. La primera vez descarga el original y la
 * guarda; después sale de este navegador. Null si no se pudo (sin internet, suspendido…).
 */
export function thumbBlob(id: string, kind?: "video"): Promise<Blob | null> {
  let job = pending.get(id);
  if (!job) {
    job = (async () => {
      const saved = await run<Stored | undefined>("readonly", (s) => s.get(id)).catch(() => undefined);
      if (saved) return new Blob([saved.data], { type: saved.type });
      try {
        const blob = isVideo(id, kind) ? await videoThumb(id) : await photoThumb(id);
        const value: Stored = { type: blob.type, data: await blob.arrayBuffer() };
        await run("readwrite", (s) => s.put(value, id)).catch(() => {});
        return blob;
      } catch (error) {
        // Se puede volver a intentar más tarde (por ejemplo, cuando vuelva el almacenamiento).
        pending.delete(id);
        if (error instanceof FetchError && error.status === 404) gone.add(id);
        return null;
      }
    })();
    pending.set(id, job);
  }
  return job;
}

/**
 * Dirección para mostrar la miniatura. `undefined` mientras se arma, `null` si no se pudo
 * (entonces quien la usa puede caer al original).
 */
export function useThumbUrl(id: string | null | undefined, kind?: "video") {
  const remote = id && isRemoteMedia(id) ? id : null;
  const url = useSyncExternalStore(
    subscribe,
    () => (remote ? urls.get(remote) : undefined),
    () => undefined,
  );
  useEffect(() => {
    if (!remote || urls.has(remote)) return;
    thumbBlob(remote, kind).then((blob) => {
      urls.set(remote, blob ? URL.createObjectURL(blob) : null);
      notify();
    });
  }, [remote, kind]);
  return url;
}

/**
 * Para cuadros chicos (grilla, calendario, banco): la miniatura si está guardado en internet,
 * o el original si es local o si la miniatura no se pudo armar.
 */
export function useDisplayUrl(original: string | null, id: string | null | undefined) {
  const thumb = useThumbUrl(id);
  if (!isRemoteMedia(id)) return original;
  return thumb === null ? original : (thumb ?? null);
}
