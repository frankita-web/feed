"use client";

import { readLocal } from "./images";
import { CANCINO_PINNED } from "./seed";
import { afterRescue, clearProject, currentState, deletePosts, localBank, upsertPosts } from "./store";
import { afterFirstSync, saveBackup } from "./sync";
import { notify } from "./toast";
import type { BankItem, Post } from "./types";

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
  const saved = await saveBackup("antes de borrar los posts sin foto de Issi y Crissis");
  // Por si algo cambió mientras se revisaba: solo los que siguen igual.
  const now = new Map(currentState().posts.map((p) => [p.id, p]));
  const ids = out.filter((p) => now.get(p.id) === p).map((p) => p.id);
  if (!ids.length) return;
  deletePosts(ids);
  notify(
    `Se borraron ${ids.length} posts sin foto de Issi y Crissis (feed y calendario). Cancino no se tocó.${saved ? " Quedó una copia guardada." : ""}`,
    "ok",
    "limpieza",
  );
}

// Pedido de Franca (1 dic 2026): en Cancino queda solo lo de noviembre 2026 en adelante, en el feed
// y en el calendario. Lo que no tiene fecha se queda (por ejemplo «A base de plantas»).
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
        !!p.date &&
        p.date < FROM,
    )
    .map((p) => p.id);
  const notes = Object.keys(s.notes ?? {}).filter((key) => {
    const [project, date] = key.split(":");
    return project === "cancino" && !!date && date < FROM;
  });
  localStorage.setItem(CANCINO_DONE, new Date().toISOString());
  if (!ids.length && !notes.length) return;
  const saved = await saveBackup("antes de dejar Cancino desde noviembre");
  deletePosts(ids, notes);
  notify(
    `Cancino: quedó solo lo de noviembre en adelante (se sacaron ${ids.length} posts anteriores${
      notes.length ? ` y ${notes.length} notas del calendario` : ""
    }).${saved ? " Quedó una copia guardada." : ""}`,
    "ok",
    "limpieza-cancino",
  );
}

/**
 * La primera versión de la limpieza de Cancino también sacaba lo publicado sin fecha, y con eso
 * «A base de plantas», que Franca usa. Si ya se había sacado en este navegador, vuelve.
 */
function bringBackPlants() {
  const key = "feed-planner:vuelve-a-base-de-plantas";
  if (localStorage.getItem(key)) return;
  localStorage.setItem(key, "1");
  if (!localStorage.getItem(CANCINO_DONE)) return;
  if (currentState().posts.some((p) => p.id === CANCINO_PINNED.id)) return;
  upsertPosts([CANCINO_PINNED]);
}

// Pedido de Franca (2 dic 2026): borrar del banco de Crissis todas las fotos que quedaron vacías
// (su archivo ya no está ni en este navegador ni en internet).
const CRISSIS_BANK_DONE = "feed-planner:limpieza-banco-crissis";

async function crissisEmptyBank() {
  if (localStorage.getItem(CRISSIS_BANK_DONE)) return;
  const { forgetBankItems } = await import("./bank");
  const response = await fetch("/api/banco", { cache: "no-store" }).catch(() => null);
  if (!response?.ok) return; // sin conexión: se intenta la próxima vez
  const { items: remote } = (await response.json()) as { items: BankItem[] };
  const all = [...localBank(), ...remote].filter((item) => item.project === "crissis");
  const empty: string[] = [];
  for (const item of all) {
    const ids = [item.image, ...item.files.map((f) => f.id)].filter((id): id is string => !!id);
    let ok = false;
    for (const id of ids) if (await works(id)) ok = true;
    if (!ok) empty.push(item.id);
  }
  localStorage.setItem(CRISSIS_BANK_DONE, new Date().toISOString());
  if (!empty.length) return;
  await forgetBankItems([...new Set(empty)]).catch(console.error);
  notify(`Se borraron ${empty.length} fotos vacías del banco de Crissis.`, "ok", "limpieza-banco");
}

// Pedido de Franca (2 dic 2026): borrar todo lo de Crissis para empezar de nuevo. Solo lo creado
// antes del pedido, así lo nuevo que suba nunca se borra. Los ajustes del cliente se quedan.
const CRISSIS_ALL_DONE = "feed-planner:crissis-desde-cero";
const CRISSIS_BEFORE = Date.UTC(2026, 11, 2, 18, 30); // 2 dic 2026, 12:30 en Ciudad de México

async function crissisFromScratch() {
  if (localStorage.getItem(CRISSIS_ALL_DONE)) return;
  // Lo de este navegador se borra siempre (aunque internet no responda).
  if (!localStorage.getItem(`${CRISSIS_ALL_DONE}:local`)) {
    const saved = await saveBackup("antes de borrar todo lo de Crissis");
    const count = clearProject("crissis", CRISSIS_BEFORE);
    localStorage.setItem(`${CRISSIS_ALL_DONE}:local`, new Date().toISOString());
    if (count)
      notify(
        "Crissis quedó vacío para empezar de nuevo: feed, calendario, banco, ideas y shoots. Sus colores, tono y ajustes se quedan." +
          (saved ? " Quedó una copia guardada." : ""),
        "ok",
        "crissis-desde-cero",
      );
  }
  // Lo del banco que está en internet: si el almacenamiento no responde, se intenta la próxima vez.
  try {
    const { forgetBankItems } = await import("./bank");
    const response = await fetch("/api/banco", { cache: "no-store" });
    if (!response.ok) return;
    const { items } = (await response.json()) as { items: BankItem[] };
    const remote = items
      .filter((item) => item.project === "crissis" && item.createdAt < CRISSIS_BEFORE)
      .map((item) => item.id);
    if (remote.length) await forgetBankItems(remote);
    localStorage.setItem(CRISSIS_ALL_DONE, new Date().toISOString());
  } catch (error) {
    console.error(error);
  }
}

export async function cleanup() {
  await afterFirstSync();
  await afterRescue();
  await withoutPhotos();
  bringBackPlants();
  await cancinoBeforeNovember();
  await crissisFromScratch();
  await crissisEmptyBank();
}
