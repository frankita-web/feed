"use client";

import { useEffect, useSyncExternalStore } from "react";

const DB_NAME = "feed-planner";
const STORE = "images";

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

// Cache de object URLs compartida por todos los componentes.
const urls = new Map<string, string | null>();
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// Se guarda como bytes + tipo: Safari no siempre acepta guardar Blobs en IndexedDB.
type Stored = Blob | { type: string; data: ArrayBuffer };

const toBlob = (v: Stored) => (v instanceof Blob ? v : new Blob([v.data], { type: v.type }));

async function put(blob: Blob) {
  const id = crypto.randomUUID();
  const value: Stored = { type: blob.type, data: await blob.arrayBuffer() };
  await run("readwrite", (s) => s.put(value, id));
  urls.set(id, URL.createObjectURL(blob));
  notify();
  return id;
}

function load(id: string) {
  if (urls.has(id)) return;
  urls.set(id, null);
  run<Stored | undefined>("readonly", (s) => s.get(id)).then((value) => {
    if (value) urls.set(id, URL.createObjectURL(toBlob(value)));
    notify();
  });
}

// Las imágenes del sitio (public/), las guardadas en internet (/api/media/…) y las de otra página
// (una referencia de Pinterest, por ejemplo) se usan por su dirección.
const isStatic = (id: string) => id.startsWith("/") || /^https?:\/\//.test(id);

/** Archivo guardado solo en este navegador. */
export const isLocal = (id: string) => !isStatic(id);

/** Todos los archivos guardados en este navegador. */
export const localFileIds = async () =>
  (await run<IDBValidKey[]>("readonly", (s) => s.getAllKeys())).map(String);

export async function readLocal(id: string) {
  const value = await run<Stored | undefined>("readonly", (s) => s.get(id));
  return value ? toBlob(value) : null;
}

// Fotos guardadas en internet que no cargaron (se borraron). Desde ese momento se tratan como
// si no hubiera foto en toda la página, en vez de mostrar el "?" del navegador.
const missing = new Set<string>();

export function reportMissing(url: string) {
  if (missing.has(url)) return;
  missing.add(url);
  notify();
}

/** Si esa foto no cargó. */
export const isMissing = (id: string | null | undefined) => !!id && missing.has(id);

export function useIsMissing(id: string | null | undefined) {
  return useSyncExternalStore(subscribe, () => isMissing(id), () => false);
}

/** Cuántas fotos no cargaron en esta página. */
export function useMissingCount() {
  return useSyncExternalStore(subscribe, () => missing.size, () => 0);
}

export function useImageUrl(id: string | null) {
  const url = useSyncExternalStore(
    subscribe,
    () => (!id || missing.has(id) ? null : isStatic(id) ? id : (urls.get(id) ?? null)),
    () => null,
  );
  useEffect(() => {
    if (id && !isStatic(id)) load(id);
  }, [id]);
  return url;
}

/** Reduce la imagen a 1080px de ancho máx. (lo que usa Instagram) y la guarda. */
export async function storeImage(file: File): Promise<string> {
  return put(await shrinkImage(file));
}

/** La imagen a 1080px de ancho máx., en JPEG. */
export async function shrinkImage(file: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1080 / bitmap.width);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("toBlob"))), "image/jpeg", 0.85),
  );
  bitmap.close();
  return blob;
}

/** Guarda cualquier archivo tal cual (videos, PDFs, diseños). */
export async function storeFile(file: File): Promise<string> {
  return put(file);
}

/**
 * Libera una copia guardada solo en este navegador. Lo que ya está en internet nunca se borra: la
 * misma foto puede estar en el banco y en el feed a la vez, en otro computador, en un respaldo o
 * volver con «deshacer», y borrarla dejaba esas publicaciones sin foto.
 */
export async function removeImage(id: string) {
  if (isStatic(id)) return;
  await run("readwrite", (s) => s.delete(id));
  urls.delete(id);
  notify();
}
