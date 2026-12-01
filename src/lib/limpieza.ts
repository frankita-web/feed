"use client";

import { readLocal } from "./images";
import { afterRescue, currentState, deletePosts } from "./store";
import { afterFirstSync, saveBackup } from "./sync";
import { notify } from "./toast";
import type { Post } from "./types";

// Pedido de Franca (1 dic 2026): empezar de nuevo en Issi y Crissis borrando del feed y del
// calendario los posts que quedaron sin foto (Cancino no se toca). Una sola vez por navegador y
// solo con lo creado antes de este pedido, así nunca borra posts nuevos. Antes se guarda un
// respaldo de todo en internet.
const PROJECTS = new Set(["issi", "crissis"]);
const BEFORE = Date.UTC(2026, 11, 1, 19, 0); // 1 dic 2026, 13:00 en Ciudad de México
const DONE = "feed-planner:limpieza-sin-foto-1dic";

/** Si el archivo se puede ver. Ante la duda (sin conexión, error), cuenta como que sí. */
async function works(id: string) {
  if (id.startsWith("/api/media/")) {
    const check = await fetch(id, { method: "HEAD", cache: "no-store" }).catch(() => null);
    return check?.status !== 404;
  }
  if (id.startsWith("/") || /^https?:\/\//.test(id)) return true;
  return (await readLocal(id).catch(() => null)) !== null;
}

async function hasPhoto(post: Post) {
  const ids = [post.image, ...(post.slides ?? []), ...(post.files ?? []).map((f) => f.id)].filter(
    (id): id is string => !!id,
  );
  for (const id of ids) if (await works(id)) return true;
  return false;
}

/** Issi y Crissis: los posts que quedaron sin foto. */
async function withoutPhotos() {
  if (localStorage.getItem(DONE)) return;
  const candidates = currentState().posts.filter(
    (p) => PROJECTS.has(p.project) && (p.createdAt ?? 0) < BEFORE,
  );
  const out: Post[] = [];
  for (const post of candidates) if (!(await hasPhoto(post))) out.push(post);
  localStorage.setItem(DONE, new Date().toISOString());
  if (!out.length) return;
  await saveBackup("antes de borrar los posts sin foto de Issi y Crissis");
  // Por si algo cambió mientras se revisaba: solo los que siguen igual.
  const now = new Map(currentState().posts.map((p) => [p.id, p]));
  const ids = out.filter((p) => now.get(p.id) === p).map((p) => p.id);
  if (!ids.length) return;
  deletePosts(ids);
  notify(
    `Se borraron ${ids.length} posts sin foto de Issi y Crissis (feed y calendario). Cancino no se tocó. Quedó una copia guardada.`,
    "ok",
    "limpieza",
  );
}

// Pedido de Franca (1 dic 2026): en Cancino queda solo lo de noviembre 2026 en adelante, en el feed
// y en el calendario. Lo nuevo sin fecha se queda; lo publicado sin fecha es de antes y se va.
const CANCINO_DONE = "feed-planner:limpieza-cancino-nov";
const FROM = "2026-11-01";

async function cancinoBeforeNovember() {
  if (localStorage.getItem(CANCINO_DONE)) return;
  const s = currentState();
  const ids = s.posts
    .filter(
      (p) =>
        p.project === "cancino" &&
        (p.createdAt ?? 0) < BEFORE &&
        (p.date ? p.date < FROM : p.status === "publicado"),
    )
    .map((p) => p.id);
  const notes = Object.keys(s.notes ?? {}).filter((key) => {
    const [project, date] = key.split(":");
    return project === "cancino" && !!date && date < FROM;
  });
  localStorage.setItem(CANCINO_DONE, new Date().toISOString());
  if (!ids.length && !notes.length) return;
  await saveBackup("antes de dejar Cancino desde noviembre");
  deletePosts(ids, notes);
  notify(
    `Cancino: quedó solo lo de noviembre en adelante (se sacaron ${ids.length} posts anteriores${
      notes.length ? ` y ${notes.length} notas del calendario` : ""
    }). Quedó una copia guardada.`,
    "ok",
    "limpieza-cancino",
  );
}

export async function cleanup() {
  await afterFirstSync();
  await afterRescue();
  await withoutPhotos();
  await cancinoBeforeNovember();
}
