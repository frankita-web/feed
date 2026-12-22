"use client";

import { useSyncExternalStore } from "react";
import {
  CANCINO_DATES_V29,
  CANCINO_HISTORY_POSTS,
  CANCINO_HOUSE_RULES,
  CANCINO_TEAM_ORDERS,
  CANCINO_TSHIRT_IDEA,
  CANCINO_NOTES,
  CANCINO_PINNED,
  CANCINO_PERSONALITIES_IDEA,
  CANCINO_PLANNED_IMAGES,
  BRAND_COLORS,
  CANCINO_IDEAS_V23,
  CANCINO_MAPLE_IDEA,
  CANCINO_MENU,
  CANCINO_PLANT_MENU,
  CANCINO_PUBLISHED,
  CANCINO_VIDEOS,
  CANCINO_VIDEOS_SINCE,
  CRISSIS_POSTS,
  ISSI_POSTS,
  CRISSIS_VOICE,
  ISSI_PILLARS,
  ISSI_VOICE,
  CANCINO_VOICE,
  SEED_VERSION,
  seedState,
} from "./seed";
import { CANCINO_DRINKS, CANCINO_DRINK_PLAN } from "./drinks";
import { isPinterestPhoto, pinterestPhotos } from "./pinterest";
import type {
  BankItem,
  Deliverable,
  Idea,
  Post,
  Project,
  Scene,
  Script,
  Shoot,
  State,
} from "./types";

// Vive en internet (api/estado, ver sync.ts) y este navegador guarda una copia en localStorage para
// abrir al tiro y no perder nada sin conexión. Las fotos nuevas entran primero a IndexedDB y
// sync.ts las pasa a internet. El banco tiene su propio archivo: ver bank.ts.
const KEY = "feed-planner:v1";
// Versión de internet que tiene este navegador y si hay cambios sin subir.
const META = "feed-planner:sync";
// Archivos del navegador que ya se subieron: id local → dirección en internet.
const MOVED = "feed-planner:movidos";

let state: State | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

export type SyncMeta = { rev: number | null; dirty: boolean };

export function syncMeta(): SyncMeta {
  try {
    const raw = localStorage.getItem(META);
    if (raw) return JSON.parse(raw) as SyncMeta;
    // Lo guardado antes de que existiera la sincronización nunca se subió a internet.
    return { rev: null, dirty: localStorage.getItem(KEY) !== null };
  } catch {
    return { rev: null, dirty: false };
  }
}

export function setSyncMeta(meta: SyncMeta) {
  try {
    localStorage.setItem(META, JSON.stringify(meta));
  } catch (error) {
    console.error(error);
  }
}

// En un navegador sin copia, no se muestra nada hasta traer lo de internet (y no el contenido de ejemplo).
let waiting = (() => {
  try {
    return typeof window !== "undefined" && localStorage.getItem(KEY) === null;
  } catch {
    return false;
  }
})();

export function firstPullDone() {
  if (!waiting) return;
  waiting = false;
  notify();
}

function read(): State {
  if (state) return state;
  try {
    const raw = localStorage.getItem(KEY);
    state = migrate(raw ? (JSON.parse(raw) as State) : seedState());
  } catch {
    state = seedState();
  }
  return state;
}

// Colores originales de Crissis e Issi → paleta pastel actual.
const OLD_COLORS: Record<string, { bg: string; accent: string }> = {
  "#f4e4c4": { bg: "#f6e7d6", accent: "#c2876a" },
  "#cfe1f4": { bg: "#dfe8f6", accent: "#7f99c9" },
};

// Instagram de proyectos que se crearon sin usuario.
const HANDLES: Record<string, string> = {
  crissis: "crissis.crissisbistro",
  issi: "issi_rest",
};

function migrate(s: State): State {
  // "Listo" ya no existe: esas publicaciones vuelven a pendiente.
  let posts = s.posts.map((p) => (p.status === "listo" ? { ...p, status: "pendiente" as const } : p));
  // v2: fotos del Instagram actual de Cancino en los posts de octubre ya subidos.
  if ((s.version ?? 1) < 2) {
    posts = posts.map((p) => {
      const i = /^seed-cancino-(\d+)$/.exec(p.id)?.[1];
      const patch = i !== undefined ? CANCINO_PUBLISHED[Number(i)] : undefined;
      return patch && !p.image ? { ...p, ...patch } : p;
    });
    if (!posts.some((p) => p.id === CANCINO_PINNED.id)) posts = [...posts, CANCINO_PINNED];
  }
  let notes = s.notes;
  // v3: julio–septiembre y fotos del feed armado en Canva.
  if ((s.version ?? 1) < 3) {
    posts = posts.map((p) => {
      const i = /^seed-cancino-(\d+)$/.exec(p.id)?.[1];
      const image = i !== undefined ? CANCINO_PLANNED_IMAGES[Number(i)] : undefined;
      return image && !p.image ? { ...p, image } : p;
    });
    const ids = new Set(posts.map((p) => p.id));
    posts = [...posts, ...CANCINO_HISTORY_POSTS.filter((p) => !ids.has(p.id))];
    notes = { ...notes };
    for (const [date, text] of Object.entries(CANCINO_NOTES))
      if (date < "2026-10") notes[`cancino:${date}`] ??= text;
  }
  // v4: feed actual de Crissis.
  if ((s.version ?? 1) < 4) {
    const ids = new Set(posts.map((p) => p.id));
    posts = [...posts, ...CRISSIS_POSTS.filter((p) => !ids.has(p.id))];
  }
  // v21: lo último ya publicado en Issi.
  if ((s.version ?? 1) < 21) {
    const ids = new Set(posts.map((p) => p.id));
    posts = [...posts, ...ISSI_POSTS.filter((p) => !ids.has(p.id))];
  }
  let projects = s.projects;
  // v5: categoría Postre en Cancino, con el crumble.
  if ((s.version ?? 1) < 5) {
    projects = projects.map((p) =>
      p.slug === "cancino" && !p.pillars.some((x) => x.name === "Postre")
        ? { ...p, pillars: [...p.pillars, { name: "Postre", target: 1 }] }
        : p,
    );
    posts = posts.map((p) =>
      p.id === "seed-cancino-1" && !p.pillar ? { ...p, pillar: "Postre" } : p,
    );
  }
  // v6: paletas de Cancino y Crissis; v7: Issi.
  const brandFrom = (slug: string) => (slug === "issi" ? 7 : 6);
  projects = projects.map((p) =>
    (s.version ?? 1) < brandFrom(p.slug) && !p.palette?.length && BRAND_COLORS[p.slug]
      ? { ...p, ...BRAND_COLORS[p.slug] }
      : p,
  );
  // v9/v11: videos de los reels de Cancino (sin pisar archivos ya agregados).
  posts = posts.map((p) => {
    const i = Number(/^seed-cancino-(\d+)$/.exec(p.id)?.[1] ?? -1);
    const video = CANCINO_VIDEOS[i];
    if (!video || (s.version ?? 1) >= CANCINO_VIDEOS_SINCE[i] || p.files?.length) return p;
    const keepCover = p.image && !p.image.startsWith("/feed/");
    return { ...p, ...video, ...(keepCover && { image: p.image }) };
  });
  // v10: carta de drinks y plan anual de Cancino.
  if ((s.version ?? 1) < 10) {
    projects = projects.map((p) =>
      p.slug === "cancino" && !p.drinks
        ? { ...p, drinks: CANCINO_DRINKS, drinkPlan: CANCINO_DRINK_PLAN }
        : p,
    );
  }
  // v13: menú impreso de Cancino.
  if ((s.version ?? 1) < 13) {
    projects = projects.map((p) =>
      p.slug === "cancino" && !p.menu ? { ...p, menu: CANCINO_MENU } : p,
    );
  }
  // v12: logo de Cancino.
  if ((s.version ?? 1) < 12) {
    projects = projects.map((p) =>
      p.slug === "cancino" && !p.logo ? { ...p, logo: "/logos/cancino.svg" } : p,
    );
  }
  // v14: lo publicado no se acomoda a mano (vuelve a su orden real).
  if ((s.version ?? 1) < 14) {
    posts = posts.map((p) =>
      p.status === "publicado" && p.order !== undefined ? { ...p, order: undefined } : p,
    );
  }
  // v16: en Cancino, "A base de plantas" ya no va fijada y lo nuevo vuelve a ir por fecha.
  if ((s.version ?? 1) < 16) {
    posts = posts.map((p) => {
      if (p.id === CANCINO_PINNED.id) return { ...p, pinned: false };
      return p.project === "cancino" && p.status !== "publicado" && p.date
        ? { ...p, order: undefined }
        : p;
    });
  }
  // v22: tono y categorías de Issi (presentación de marca, 13 nov 2026).
  if ((s.version ?? 1) < 22) {
    projects = projects.map((p) =>
      p.slug === "issi"
        ? { ...p, voice: p.voice || ISSI_VOICE, pillars: p.pillars.length ? p.pillars : ISSI_PILLARS }
        : p,
    );
  }
  // v23: menú a base de plantas en Cancino y dos ideas nuevas (made of del betabel, funghi en el
  // bosque), sin pisar lo que ya esté.
  let ideas = s.ideas;
  if ((s.version ?? 1) < 23) {
    projects = projects.map((p) =>
      p.slug === "cancino" &&
      p.menu &&
      !p.menu.booklets.some((b) => b.name === CANCINO_PLANT_MENU.name)
        ? { ...p, menu: { ...p.menu, booklets: [...p.menu.booklets, CANCINO_PLANT_MENU] } }
        : p,
    );
    const ids = new Set((ideas ?? []).map((i) => i.id));
    const fresh = CANCINO_IDEAS_V23.filter((i) => !ids.has(i.id));
    if (fresh.length) ideas = [...fresh, ...(ideas ?? [])];
  }
  // v29: Cancino vuelve a las fechas de antes de «Reordenar» (lo publicado no se movió) y quedan
  // como publicados los que Franca confirmó que ya subió.
  if ((s.version ?? 1) < 29) {
    // Sin mayúsculas, tildes ni espacios de más, por si el título cambió un poco.
    const key = (t: string) =>
      t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim().toLowerCase();
    const fixes = new Map(CANCINO_DATES_V29.map((f) => [key(f.title), f]));
    posts = posts.map((p) => {
      const fix = p.project === "cancino" && p.status !== "publicado" && fixes.get(key(p.title));
      return fix
        ? { ...p, date: fix.date, order: undefined, ...(fix.status && { status: fix.status }) }
        : p;
    });
  }
  // v28: idea nueva de la maple tocino para invierno, con las fotos del carrusel de Franca.
  if ((s.version ?? 1) < 28 && !ideas?.some((i) => i.id === CANCINO_MAPLE_IDEA.id))
    ideas = [CANCINO_MAPLE_IDEA, ...(ideas ?? [])];
  // v27: idea nueva «Personalidades de una pizza», de la presentación de Franca.
  if ((s.version ?? 1) < 27 && !ideas?.some((i) => i.id === CANCINO_PERSONALITIES_IDEA.id))
    ideas = [
      {
        ...CANCINO_PERSONALITIES_IDEA,
        images: pinterestPhotos(CANCINO_PERSONALITIES_IDEA.notes),
      },
      ...(ideas ?? []),
    ];
  // v26: se borra «Este queso no es queso», idea nueva de la playera «PIZZA SIEMPRE», y «Lo que pide
  // el equipo» como la referencia de Franca (fotos a color con su pedido encima), solo si sigue
  // como se escribió. Se quedan las fotos que Franca haya subido.
  if ((s.version ?? 1) < 26) {
    // Franca pidió borrar «Este queso no es queso»: en su lugar va el «made of» del betabel.
    ideas = ideas?.filter((i) => i.title.trim().toLowerCase() !== "este queso no es queso");
    if (!ideas?.some((i) => i.id === CANCINO_TSHIRT_IDEA.id))
      ideas = [
        { ...CANCINO_TSHIRT_IDEA, images: pinterestPhotos(CANCINO_TSHIRT_IDEA.notes) },
        ...(ideas ?? []),
      ];
    ideas = ideas.map((i) =>
      i.notes.includes("CUANDO NO ESTÁ TRABAJANDO")
        ? {
            ...i,
            notes: CANCINO_TEAM_ORDERS.notes,
            images: [
              ...CANCINO_TEAM_ORDERS.images,
              ...(i.images ?? []).filter((id) => !isPinterestPhoto(id)),
            ],
          }
        : i,
    );
  }
  // v25: «Reglas de la casa» más amigable y la funghi sin queso (es a base de plantas), solo si
  // siguen como se escribieron (si Franca las editó, no se tocan).
  if ((s.version ?? 1) < 25) {
    ideas = ideas?.map((i) => {
      if (i.notes.includes("COMIENDO MAL LA PIZZA")) {
        const images = i.images?.every(isPinterestPhoto)
          ? pinterestPhotos(CANCINO_HOUSE_RULES.notes)
          : i.images;
        return { ...i, ...CANCINO_HOUSE_RULES, images };
      }
      if (i.notes.includes("con el queso estirándose"))
        return {
          ...i,
          notes: i.notes.replace(
            "con el queso estirándose",
            "con los hongos doraditos bien a la vista",
          ),
        };
      return i;
    });
  }
  // v24: las ideas sin fotos toman 5 o 6 de las búsquedas de Pinterest de sus referencias.
  if ((s.version ?? 1) < 24) {
    ideas = ideas?.map((i) => {
      if (i.images?.length) return i;
      const photos = pinterestPhotos(`${i.notes}\n${i.link}`);
      return photos.length ? { ...i, images: photos } : i;
    });
  }
  // v17: tono de los copys de Crissis.
  if ((s.version ?? 1) < 17) {
    projects = projects.map((p) =>
      p.slug === "crissis" && !p.voice ? { ...p, voice: CRISSIS_VOICE } : p,
    );
  }
  // v20: Crissis siempre 2 por semana (Franca, 11 nov 2026).
  if ((s.version ?? 1) < 20) {
    projects = projects.map((p) =>
      p.slug === "crissis" && (p.postsPerWeek ?? 0) < 2 ? { ...p, postsPerWeek: 2, monthlyGoal: 9 } : p,
    );
  }
  // v19: tono de los copys de Cancino (venta y llamado a la acción).
  if ((s.version ?? 1) < 19) {
    projects = projects.map((p) =>
      p.slug === "cancino" && !p.voice ? { ...p, voice: CANCINO_VOICE } : p,
    );
  }
  // v18: Crissis publica 2 veces por semana.
  if ((s.version ?? 1) < 18) {
    projects = projects.map((p) =>
      p.slug === "crissis" && !p.postsPerWeek ? { ...p, postsPerWeek: 2, monthlyGoal: 9 } : p,
    );
  }
  // v8: colores de pendiente / listo / publicado desde la paleta.
  if ((s.version ?? 1) < 8) {
    projects = projects.map((p) =>
      !p.statusColors && BRAND_COLORS[p.slug]
        ? { ...p, statusColors: BRAND_COLORS[p.slug].statusColors }
        : p,
    );
  }
  return {
    ...s,
    version: SEED_VERSION,
    posts,
    notes,
    ideas,
    projects: projects.map((p) => ({
      ...p,
      ...OLD_COLORS[p.bg],
      instagram: p.instagram || HANDLES[p.slug] || "",
    })),
  };
}

function commit(next: State) {
  state = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch (error) {
    // Sin espacio o almacenamiento bloqueado: que se note en vez de perder cambios en silencio.
    console.error(error);
    alert("No se pudo guardar en este navegador. Copia tu texto antes de cerrar la página.");
  }
  notify();
  import("./agenda").then(({ scheduleAgenda }) => scheduleAgenda(next));
}

function movedFiles(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(MOVED) ?? "{}") as Record<string, string>;
  } catch {
    return {};
  }
}

/** Cambia los archivos que ya se subieron por su dirección en internet (aunque llegue una copia vieja). */
function withMovedFiles(next: State): State {
  const moved = Object.entries(movedFiles());
  if (!moved.length) return next;
  let json = JSON.stringify(next);
  let changed = false;
  for (const [id, url] of moved) {
    if (!json.includes(`"${id}"`)) continue;
    json = json.split(`"${id}"`).join(JSON.stringify(url));
    changed = true;
  }
  return changed ? (JSON.parse(json) as State) : next;
}

// Deshacer y rehacer: los cambios hechos en este navegador mientras la página está abierta.
// Si llega un cambio de otro computador, se empieza de nuevo (para no pisar lo de allá).
const past: State[] = [];
const future: State[] = [];
const historyListeners = new Set<() => void>();
let historyTick = 0;
const historyChanged = () => {
  historyTick += 1;
  historyListeners.forEach((l) => l());
};

/** Cambio hecho en este navegador: se guarda aquí y se sube a internet a los pocos segundos. */
function write(next: State, remember = true) {
  const before = read();
  commit(withMovedFiles(next));
  if (remember && before !== state) {
    past.push(before);
    if (past.length > 50) past.shift();
    future.length = 0;
    historyChanged();
  }
  setSyncMeta({ ...syncMeta(), dirty: true });
  import("./sync").then(({ scheduleSync }) => scheduleSync());
}

/** Vuelve al estado anterior al último cambio. La fila local del banco no se toca. */
export function undo() {
  const previous = past.pop();
  if (!previous) return false;
  future.push(read());
  write({ ...previous, bank: read().bank }, false);
  historyChanged();
  return true;
}

/** Rehace lo último que se deshizo. */
export function redo() {
  const next = future.pop();
  if (!next) return false;
  past.push(read());
  write({ ...next, bank: read().bank }, false);
  historyChanged();
  return true;
}

export function useHistory() {
  useSyncExternalStore(
    (listener) => {
      historyListeners.add(listener);
      return () => historyListeners.delete(listener);
    },
    () => historyTick,
    () => 0,
  );
  return { canUndo: past.length > 0, canRedo: future.length > 0 };
}

/** Lo que hay en este navegador ahora. */
export const currentState = () => read();

/**
 * Reemplaza todo por lo que llegó de internet, salvo `bank`: esa es la fila de fotos de este
 * navegador que todavía no llegan al banco (ver bank.ts) y no se comparte.
 * Devuelve si hubo que ponerlo al día (y entonces hay que subirlo).
 */
export function adoptState(next: State, rev: number) {
  past.length = 0;
  future.length = 0;
  historyChanged();
  const migrated = withMovedFiles(migrate(next));
  const changed = JSON.stringify(migrated) !== JSON.stringify(next);
  commit({ ...migrated, bank: read().bank });
  setSyncMeta({ rev, dirty: changed });
  return changed;
}

/** Lo que se comparte entre computadores: todo menos la fila local del banco. */
export const shared = (s: State): State => ({ ...s, bank: undefined });

/** Un archivo del navegador ya está en internet: se usa su dirección en todas partes. */
export function replaceFileId(id: string, url: string) {
  try {
    localStorage.setItem(MOVED, JSON.stringify({ ...movedFiles(), [id]: url }));
  } catch (error) {
    console.error(error);
    return;
  }
  // No es un cambio de Franca: no cuenta para deshacer.
  write(read(), false);
}

let rescueStarted = false;
let rescued: Promise<void> = Promise.resolve();

/** Espera a que termine el rescate de archivos (para no mover lo que está revisando). */
export const afterRescue = () => rescued;

function subscribe(listener: () => void) {
  if (!rescueStarted) {
    rescueStarted = true;
    import("./agenda").then(({ scheduleAgenda }) => scheduleAgenda(read()));
    // El rescate revisa cada archivo en internet: una vez al día basta (cada revisión cuenta en el
    // límite mensual del almacenamiento).
    const RESCUE = "feed-planner:rescate";
    const today = new Date().toISOString().slice(0, 10);
    if (localStorage.getItem(RESCUE) !== today) {
      localStorage.setItem(RESCUE, today);
      rescued = import("./rescate").then(({ rescue }) => rescue()).catch(console.error);
    }
    import("./sync").then(({ startSync }) => startSync()).catch(console.error);
    import("./limpieza").then(({ cleanup }) => cleanup()).catch(console.error);
  }
  listeners.add(listener);
  const onStorage = (e: StorageEvent) => {
    if (e.key !== KEY) return;
    state = null;
    listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

/** `null` durante el render en servidor, antes de leer localStorage o mientras llega lo de internet. */
export function useStore(): State | null {
  return useSyncExternalStore(subscribe, () => (waiting ? null : read()), () => null);
}

export function saveProject(project: Project, previousSlug?: string) {
  const s = read();
  const exists = s.projects.some((p) => p.slug === (previousSlug ?? project.slug));
  write({
    ...s,
    projects: exists
      ? s.projects.map((p) => (p.slug === (previousSlug ?? project.slug) ? project : p))
      : [...s.projects, project],
  });
}

export function savePost(post: Post) {
  const s = read();
  const exists = s.posts.some((p) => p.id === post.id);
  write({
    ...s,
    posts: exists ? s.posts.map((p) => (p.id === post.id ? post : p)) : [...s.posts, post],
  });
}

/** Guarda varias publicaciones de una vez (p. ej. al intercambiar su orden). */
export function savePosts(changed: Post[]) {
  const s = read();
  const byId = new Map(changed.map((p) => [p.id, p]));
  write({ ...s, posts: s.posts.map((p) => byId.get(p.id) ?? p) });
}

/** Guarda varias publicaciones: cambia las que existen y agrega las nuevas. */
export function upsertPosts(changed: Post[]) {
  const s = read();
  const byId = new Map(changed.map((p) => [p.id, p]));
  const kept = s.posts.map((p) => byId.get(p.id) ?? p);
  const ids = new Set(s.posts.map((p) => p.id));
  write({ ...s, posts: [...kept, ...changed.filter((p) => !ids.has(p.id))] });
}

export function addToBank(items: BankItem[]) {
  const s = read();
  write({ ...s, bank: [...items, ...(s.bank ?? [])] });
}

export function removeFromBank(id: string) {
  const s = read();
  write({ ...s, bank: (s.bank ?? []).filter((x) => x.id !== id) });
}

/** Lo del banco que todavía no llega a internet. */
export const localBank = () => read().bank ?? [];
export const dropLocalBankItem = removeFromBank;

export function updateLocalBankItem(item: BankItem) {
  const s = read();
  write({ ...s, bank: (s.bank ?? []).map((x) => (x.id === item.id ? item : x)) });
}

/** Archivo del navegador que sigue en uso por una publicación o un entregable. */
export function usedLocally(fileId: string) {
  return (
    usedByShoots(fileId) ||
    read().posts.some(
      (p) =>
        p.image === fileId || p.slides?.includes(fileId) || p.files?.some((f) => f.id === fileId),
    )
  );
}

/** Pasa una foto del banco al feed (en una sola escritura). */
export function bankToFeed(id: string, posts: Post[]) {
  const s = read();
  const byId = new Map(posts.map((p) => [p.id, p]));
  const ids = new Set(s.posts.map((p) => p.id));
  write({
    ...s,
    bank: (s.bank ?? []).filter((x) => x.id !== id),
    posts: [...s.posts.map((p) => byId.get(p.id) ?? p), ...posts.filter((p) => !ids.has(p.id))],
  });
}

/** Saca un post nuevo del feed y devuelve su foto al banco. */
export function feedToBank(post: Post) {
  const s = read();
  const item: BankItem = {
    id: crypto.randomUUID(),
    project: post.project,
    name: post.title,
    image: post.image,
    files: post.files ?? [],
    createdAt: Date.now(),
  };
  write({
    ...s,
    posts: s.posts.filter((p) => p.id !== post.id),
    bank: post.image || post.files?.length ? [item, ...(s.bank ?? [])] : s.bank,
  });
}

export function addPosts(posts: Post[]) {
  const s = read();
  write({ ...s, posts: [...s.posts, ...posts] });
}

export function saveScript(script: Script) {
  const s = read();
  const list = s.scripts ?? [];
  const next = { ...script, updatedAt: Date.now() };
  write({
    ...s,
    scripts: list.some((x) => x.id === script.id)
      ? list.map((x) => (x.id === script.id ? next : x))
      : [next, ...list],
  });
}

/** Cambia un guion a partir de su versión más reciente (evita pisar cambios simultáneos). */
export function updateScript(id: string, change: (script: Script) => Script) {
  const current = (read().scripts ?? []).find((x) => x.id === id);
  if (current) saveScript(change(current));
}

export function deleteScript(id: string) {
  const s = read();
  write({ ...s, scripts: (s.scripts ?? []).filter((x) => x.id !== id) });
}

export function saveShoot(shoot: Shoot) {
  const s = read();
  const list = s.shoots ?? [];
  write({
    ...s,
    shoots: list.some((x) => x.id === shoot.id)
      ? list.map((x) => (x.id === shoot.id ? shoot : x))
      : [shoot, ...list],
  });
}

/** Cambia un entregable a partir de la versión más reciente de su shoot. */
export function updateDeliverable(
  shootId: string,
  itemId: string,
  change: (item: Deliverable) => Deliverable,
) {
  const shoot = (read().shoots ?? []).find((x) => x.id === shootId);
  if (shoot)
    saveShoot({ ...shoot, items: shoot.items.map((i) => (i.id === itemId ? change(i) : i)) });
}

/** Al mandar un entregable al feed: guarda el post en el entregable y en su guion. */
export function linkDeliverableToPost(shootId: string, itemId: string, postId: string) {
  updateDeliverable(shootId, itemId, (i) => ({ ...i, postId }));
  const item = (read().shoots ?? [])
    .find((x) => x.id === shootId)
    ?.items.find((i) => i.id === itemId);
  if (item?.scriptId) updateScript(item.scriptId, (s) => (s.postId ? s : { ...s, postId }));
}

export function deleteShoot(id: string) {
  const s = read();
  write({
    ...s,
    shoots: (s.shoots ?? []).filter((x) => x.id !== id),
    ideas: s.ideas?.map((i) => (i.shootId === id ? { ...i, shootId: null } : i)),
  });
}

/** Archivo que usa algún entregable (no se borra aunque se quite de un post). */
export function usedByShoots(fileId: string) {
  return (read().shoots ?? []).some((sh) =>
    sh.items.some(
      (i) =>
        i.cover === fileId || i.slides.includes(fileId) || i.files.some((f) => f.id === fileId),
    ),
  );
}

export function newDeliverable(fields: Partial<Deliverable> = {}): Deliverable {
  return {
    id: crypto.randomUUID(),
    title: "",
    kind: "Video",
    status: "pendiente",
    cover: null,
    slides: [],
    files: [],
    postId: null,
    ...fields,
  };
}

export function newShoot(project: string, fields: Partial<Shoot> = {}): Shoot {
  return {
    id: crypto.randomUUID(),
    project,
    title: "",
    date: null,
    crew: "",
    due: null,
    notes: "",
    items: [],
    createdAt: Date.now(),
    ...fields,
  };
}

export function saveIdea(idea: Idea) {
  const s = read();
  const list = s.ideas ?? [];
  write({
    ...s,
    ideas: list.some((x) => x.id === idea.id)
      ? list.map((x) => (x.id === idea.id ? idea : x))
      : [idea, ...list],
  });
}

export function deleteIdea(id: string) {
  const s = read();
  write({ ...s, ideas: (s.ideas ?? []).filter((x) => x.id !== id) });
}

export function newIdea(project: string, fields: Partial<Idea> = {}): Idea {
  return {
    id: crypto.randomUUID(),
    project,
    title: "",
    notes: "",
    link: "",
    pillar: null,
    shootId: null,
    done: false,
    createdAt: Date.now(),
    ...fields,
  };
}

export function newScene(fields: Partial<Scene> = {}): Scene {
  return {
    id: crypto.randomUUID(),
    shot: "",
    action: "",
    onScreen: "",
    audio: "",
    seconds: "",
    ...fields,
  };
}

export function newScript(project: string, fields: Partial<Script> = {}): Script {
  return {
    id: crypto.randomUUID(),
    project,
    postId: null,
    title: "",
    status: "idea",
    duration: "",
    hook: "",
    scenes: [newScene()],
    closing: "",
    notes: "",
    createdAt: Date.now(),
    updatedAt: Date.now(),
    ...fields,
  };
}

/**
 * Borra todo el contenido de un cliente creado antes de `before` (posts, ideas, shoots, guiones,
 * notas y lo del banco que está en este navegador). Sus ajustes (nombre, colores, tono, menú,
 * drinks, estadísticas) se quedan. Devuelve cuántas cosas sacó.
 */
export function clearProject(slug: string, before: number) {
  const s = read();
  const old = (x: { project: string; createdAt: number }) => x.project === slug && x.createdAt < before;
  const notes = Object.fromEntries(
    Object.entries(s.notes ?? {}).filter(([key]) => !key.startsWith(`${slug}:`)),
  );
  const next: State = {
    ...s,
    posts: s.posts.filter((x) => !old(x)),
    ideas: s.ideas?.filter((x) => !old(x)),
    shoots: s.shoots?.filter((x) => !old(x)),
    scripts: s.scripts?.filter((x) => !old(x)),
    bank: s.bank?.filter((x) => !old(x)),
    notes,
  };
  const count =
    s.posts.length - next.posts.length +
    (s.ideas?.length ?? 0) - (next.ideas?.length ?? 0) +
    (s.shoots?.length ?? 0) - (next.shoots?.length ?? 0) +
    (s.scripts?.length ?? 0) - (next.scripts?.length ?? 0) +
    (s.bank?.length ?? 0) - (next.bank?.length ?? 0) +
    Object.keys(s.notes ?? {}).length - Object.keys(notes).length;
  if (count) write(next);
  return count;
}

/** Borra varias publicaciones (y notas del calendario) de una vez (se deshace con ⌘Z). */
export function deletePosts(ids: string[], noteKeys: string[] = []) {
  const s = read();
  const out = new Set(ids);
  const notes = { ...s.notes };
  for (const key of noteKeys) delete notes[key];
  write({ ...s, posts: s.posts.filter((p) => !out.has(p.id)), notes });
}

export function deletePost(id: string) {
  const s = read();
  write({ ...s, posts: s.posts.filter((p) => p.id !== id) });
}

export function saveNote(slug: string, date: string, text: string) {
  const s = read();
  const notes = { ...s.notes };
  const key = `${slug}:${date}`;
  if (text.trim()) notes[key] = text.trim();
  else delete notes[key];
  write({ ...s, notes });
}

export function newPost(project: string, fields: Partial<Post> = {}): Post {
  return {
    id: crypto.randomUUID(),
    project,
    date: null,
    title: "",
    format: "Reel vertical",
    status: "pendiente",
    pillar: null,
    caption: "",
    image: null,
    createdAt: Date.now(),
    ...fields,
  };
}

export function slugify(name: string) {
  return name
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}
