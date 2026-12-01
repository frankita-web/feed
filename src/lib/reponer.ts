"use client";

import { upload } from "@vercel/blob/client";
import { shortDate } from "./dates";
import { shrinkImage } from "./images";
import { shrinkVideo } from "./media";
import type { BankItem, Post } from "./types";

// «Reponer fotos»: las fotos que se borraron de internet se vuelven a subir a la MISMA dirección,
// así vuelven solas a todos los lugares donde estaban (feed, calendario, ficha, banco) sin tocar
// el contenido.

/** Un archivo que falta en internet y dónde se usaba. */
export type Slot = {
  url: string;
  path: string;
  title: string;
  detail: string;
  caption: string;
  video: boolean;
  /** Nombres con que se puede reconocer el archivo (nombre del archivo original o título). */
  keys: string[];
};

const PATH = /^\/api\/media\/(media\/[\w.-]+)$/;
const VIDEO = /\.(mp4|mov|webm|bin)$/i;

/** Sin mayúsculas, tildes, extensión ni separadores, para comparar nombres. */
export const keyOf = (name: string) =>
  name
    .replace(/\.[a-z0-9]{2,4}$/i, "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[\s_\-.]+/g, " ")
    .trim()
    .toLowerCase();

/** Todos los archivos guardados en internet que usan los posts y el banco de este proyecto. */
function slotsOf(project: string, posts: Post[], bank: BankItem[]) {
  const slots = new Map<string, Slot>();
  const add = (
    url: string | null | undefined,
    fields: Omit<Slot, "url" | "path" | "keys" | "video">,
    key: string | null,
    video = false,
  ) => {
    const path = url && PATH.exec(url)?.[1];
    if (!url || !path) return;
    const slot = slots.get(url) ?? { ...fields, url, path, keys: [], video: video || VIDEO.test(path) };
    if (key && !slot.keys.includes(keyOf(key))) slot.keys.push(keyOf(key));
    slots.set(url, slot);
  };

  for (const post of posts) {
    if (post.project !== project) continue;
    const base = {
      title: post.title || "Publicación sin título",
      caption: post.caption.split("\n")[0]?.slice(0, 120) ?? "",
    };
    const when = post.date ? shortDate(post.date) : "sin fecha";
    const slides = post.slides ?? [];
    // El título solo sirve para la portada: así se llamaba la foto al subirla.
    add(post.image, { ...base, detail: slides.length ? `${when} · portada` : when }, post.title);
    slides.forEach((id, i) => add(id, { ...base, detail: `${when} · foto ${i + 2}` }, null));
    for (const file of post.files ?? [])
      add(file.id, { ...base, detail: `${when} · video` }, file.name, file.type.startsWith("video/"));
  }
  for (const item of bank) {
    if (item.project !== project) continue;
    const base = { title: item.name, caption: "", detail: "en el banco" };
    add(item.image, base, item.name);
    for (const file of item.files) add(file.id, base, file.name, file.type.startsWith("video/"));
  }
  return [...slots.values()];
}

/** Los archivos de este proyecto que ya no están en internet. */
export async function missingSlots(project: string, posts: Post[], bank: BankItem[]) {
  const all = slotsOf(project, posts, bank);
  const missing: Slot[] = [];
  let next = 0;
  // De a 6 a la vez, para no saturar.
  await Promise.all(
    Array.from({ length: 6 }, async () => {
      while (next < all.length) {
        const slot = all[next++];
        const check = await fetch(slot.url, { method: "HEAD", cache: "no-store" });
        if (check.status === 404) missing.push(slot);
        else if (!check.ok) throw new Error(`No se pudo revisar (${check.status})`);
      }
    }),
  );
  return all.filter((s) => missing.includes(s));
}

/** Empareja por nombre: solo cuando el nombre calza con un único lugar. */
export function matchByName(files: File[], slots: Slot[]) {
  const pairs: { file: File; slot: Slot }[] = [];
  const rest: File[] = [];
  const taken = new Set<string>();
  for (const file of files) {
    const key = keyOf(file.name);
    const found = slots.filter((s) => !taken.has(s.url) && s.keys.includes(key));
    if (found.length === 1) {
      pairs.push({ file, slot: found[0] });
      taken.add(found[0].url);
    } else rest.push(file);
  }
  return { pairs, rest };
}

/** Sube el archivo a la misma dirección que tenía el que se borró. */
export async function refill(slot: Slot, file: File) {
  const isVideo = file.type.startsWith("video/");
  if (slot.video !== isVideo)
    throw new Error(slot.video ? "Aquí va un video." : "Aquí va una foto.");
  const blob = isVideo ? await shrinkVideo(file) : await shrinkImage(file);
  await upload(slot.path, blob, {
    access: "private",
    handleUploadUrl: "/api/subir",
    contentType: blob.type,
    multipart: blob.size > 20 * 1024 * 1024,
  });
}
