"use client";

import { pushFile, weight } from "./bank";
import { localFileIds, readLocal, removeImage } from "./images";
import {
  adoptState,
  afterRescue,
  currentState,
  firstPullDone,
  replaceFileId,
  setSyncMeta,
  shared,
  syncMeta,
} from "./store";
import type { State } from "./types";

// El contenido vive en internet (api/estado), así se ve igual en cualquier computador o celular.
// Cada cambio se sube a los pocos segundos; al volver a la página se baja lo cambiado en otro lado.
// Nunca se pisa nada sin respaldo: si este navegador y internet tienen versiones distintas, Franca
// elige cuál usar y la otra queda guardada en respaldos/.

type Saved = { rev: number; savedAt: number; state: State };

let started = false;
let timer: ReturnType<typeof setTimeout> | undefined;
let running: Promise<void> | null = null;
let again = false;
// "Después" en el aviso de dos versiones: no se sincroniza hasta recargar la página.
let paused = false;

let firstSync: Promise<void> | null = null;

/** Espera a que llegue lo último de internet (la primera sincronización al abrir la página). */
export const afterFirstSync = () => firstSync ?? Promise.resolve();

export function startSync() {
  if (started) return;
  started = true;
  setTimeout(firstPullDone, 6000); // sin conexión, que igual se pueda usar lo de este navegador
  firstSync = sync().finally(firstPullDone);
  window.addEventListener("focus", () => sync());
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") sync();
  });
  // Sin revisar cada minuto: cada lectura y cada guardado cuentan en el límite mensual del
  // almacenamiento de Vercel, y pasarse lo suspendió (dic 2026). Se revisa al volver a la página.
}

/** Después de un cambio: espera un momento por si vienen más y lo sube. */
export function scheduleSync() {
  clearTimeout(timer);
  timer = setTimeout(sync, 8000); // junta varios cambios en un solo guardado
}

function sync(): Promise<void> {
  if (paused) return Promise.resolve();
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    let failed = false;
    try {
      // Con varias pestañas abiertas, solo una a la vez.
      if (navigator.locks) await navigator.locks.request("feed-estado", step);
      else await step();
      offline(null);
    } catch (error) {
      console.error("sync", error);
      failed = true;
      offline((error as Error).message);
    } finally {
      running = null;
      if (again && !failed) {
        again = false;
        sync();
      } else if (!failed) afterRescue().then(moveFiles);
    }
  })();
  return running;
}

async function step() {
  const response = await fetch("/api/estado", { cache: "no-store" });
  if (response.status === 401) return; // sin clave: la página ya manda a escribirla
  if (!response.ok) throw new Error(await reasonOf(response));
  const { saved } = (await response.json()) as { saved: Saved | null };
  const meta = syncMeta();
  const local = currentState();

  if (!saved) {
    // Primera vez: lo de este navegador pasa a internet.
    if (meta.dirty) await push(local, null);
    return;
  }
  if (meta.rev === saved.rev) {
    if (meta.dirty) await push(local, saved.rev);
    return;
  }
  // En internet hay una versión más nueva, guardada desde otro computador.
  if (!meta.dirty || JSON.stringify(shared(local)) === JSON.stringify(saved.state)) {
    if (adoptState(saved.state, saved.rev)) scheduleSync();
    firstPullDone();
    return;
  }
  // Los dos lados cambiaron: que Franca elija.
  firstPullDone();
  const choice = await ask(local, saved);
  if (choice === "internet") {
    await backup(currentState());
    adoptState(saved.state, saved.rev);
  } else if (choice === "aqui") {
    // Reemplaza lo de internet; el servidor lo respalda antes.
    await push(currentState(), meta.rev, true);
  } else paused = true;
}

async function push(state: State, baseRev: number | null, force = false) {
  const response = await fetch("/api/estado", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ state: shared(state), baseRev, force }),
  });
  if (response.status === 409) {
    // Otro computador guardó recién: se vuelve a revisar.
    again = true;
    return;
  }
  if (!response.ok) throw new Error(await reasonOf(response));
  const { rev } = (await response.json()) as { rev: number };
  // Si hubo cambios mientras se subía, quedan pendientes para la próxima.
  const changedMeanwhile = currentState() !== state;
  setSyncMeta({ rev, dirty: changedMeanwhile });
  if (changedMeanwhile) scheduleSync();
}

/**
 * Guarda en internet una copia de todo como está ahora, antes de un cambio grande (reordenar,
 * poner fechas). Si falla, no frena el cambio.
 */
export async function saveBackup(reason: string) {
  try {
    const response = await fetch("/api/estado", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ state: shared(currentState()), reason }),
    });
    if (!response.ok) throw new Error(`respaldo: ${response.status}`);
    return true;
  } catch (error) {
    console.error(error);
    return false;
  }
}

async function reasonOf(response: Response) {
  const answer = (await response.json().catch(() => null)) as { error?: string } | null;
  return `estado ${response.status}${answer?.error ? `: ${answer.error}` : ""}`;
}

/**
 * Aviso fijo mientras internet no guarda: lo de Franca queda en este navegador y no tiene que
 * borrar los datos de Safari. `null` lo quita.
 */
let offlineClosed = false;

function offline(reason: string | null) {
  const id = "sync-offline";
  let box = document.getElementById(id);
  if (!reason) {
    box?.remove();
    offlineClosed = false;
    return;
  }
  // Si Franca lo cerró, no vuelve a salir hasta recargar (el aviso de guardado sigue en el resto).
  if (offlineClosed) return;
  if (!box) {
    box = document.createElement("div");
    box.id = id;
    box.setAttribute("role", "alert");
    // Abajo, para no tapar el menú de arriba.
    box.style.cssText =
      "position:fixed;bottom:16px;left:50%;transform:translateX(-50%);z-index:9999;width:min(620px,92vw);" +
      "display:flex;gap:12px;align-items:flex-start;" +
      "background:#b42318;color:#fff;padding:12px 16px;border-radius:16px;font-size:13px;line-height:1.4;" +
      "box-shadow:0 8px 24px rgba(0,0,0,.25)";
    const text = document.createElement("span");
    text.style.flex = "1";
    const close = document.createElement("button");
    close.type = "button";
    close.textContent = "×";
    close.setAttribute("aria-label", "Cerrar aviso");
    close.style.cssText = "font-size:18px;line-height:1;color:#fff;opacity:.8;padding:0 2px;cursor:pointer";
    close.onclick = () => {
      offlineClosed = true;
      box?.remove();
    };
    box.append(text, close);
    document.body.append(box);
  }
  // Un 403 al leer también es la suspensión: Vercel deja de entregar los archivos.
  const suspended = /suspend|403/i.test(reason);
  box.firstElementChild!.textContent = suspended
    ? "Vercel suspendió el almacenamiento: nada se está guardando en internet. Tus cambios están guardados solo en este navegador: no borres los datos de Safari."
    : `No se pudo guardar en internet (${reason}). Tus cambios siguen en este navegador y se reintentan solos.`;
}

async function backup(state: State) {
  const response = await fetch("/api/estado", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ state, reason: "navegador" }),
  });
  if (!response.ok) throw new Error(`respaldo: ${response.status}`);
}

let moving = false;

/** Sube a internet las fotos y videos que el contenido usa y que estaban solo en este navegador. */
async function moveFiles() {
  if (moving || paused) return;
  moving = true;
  try {
    // Lo del banco lo sube bank.ts.
    const json = JSON.stringify(shared(currentState()));
    const used = (await localFileIds()).filter((id) => json.includes(`"${id}"`));
    // Los videos no se suben (pesan mucho): se quedan solo en este navegador.
    const ids: string[] = [];
    for (const id of used) if (!(await readLocal(id))?.type.startsWith("video/")) ids.push(id);
    let done = 0;
    let failed = 0;
    let reason = "";
    for (const id of ids) {
      try {
        // Con el peso y el avance, para ver si es lento o si está trabado.
        const { url } = await pushFile(id, (size, percent) =>
          banner(
            `Subiendo tus fotos y videos a internet… ${done + 1} de ${ids.length} (${weight(size)}, ${percent}%). No cierres esta página.`,
          ),
        );
        replaceFileId(id, url);
        await removeImage(id);
      } catch (error) {
        // Queda en el navegador y se reintenta la próxima vez.
        console.error(id, error);
        failed += 1;
        reason = (error as Error).message || String(error);
      }
      done += 1;
    }
    if (failed)
      banner(
        `No se pudieron subir ${failed} de ${ids.length} archivos. Motivo: ${reason}. Siguen guardados en este navegador y se reintentan solos.`,
        true,
        30_000,
      );
    else if (ids.length > 1) banner("Listo: tus fotos y videos ya están en internet.", true);
  } catch (error) {
    console.error(error);
  } finally {
    moving = false;
  }
}

function banner(text: string, done = false, wait = 5000) {
  let box = document.getElementById("sync-banner");
  if (!box) {
    box = document.createElement("div");
    box.id = "sync-banner";
    box.setAttribute("role", "status");
    box.style.cssText =
      "position:fixed;bottom:16px;left:50%;transform:translateX(-50%);z-index:9999;max-width:min(560px,90vw);" +
      "background:#1d1818;color:#fff;padding:12px 16px;border-radius:16px;font-size:13px;line-height:1.4;" +
      "box-shadow:0 8px 24px rgba(0,0,0,.25)";
    document.body.append(box);
  }
  box.textContent = text;
  if (done) setTimeout(() => box.remove(), wait);
}

const date = (ms: number) =>
  new Date(ms).toLocaleString("es", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });

function summary(s: State) {
  const times = [
    ...s.posts.map((x) => x.createdAt),
    ...(s.ideas ?? []).map((x) => x.createdAt),
    ...(s.shoots ?? []).map((x) => x.createdAt),
    ...(s.scripts ?? []).map((x) => x.updatedAt),
    // Lo de ejemplo trae fechas futuras: solo cuenta lo creado hasta hoy.
  ].filter((t) => Number.isFinite(t) && t <= Date.now());
  const parts = [
    `${s.projects.length} proyectos`,
    `${s.posts.length} publicaciones`,
    `${s.ideas?.length ?? 0} ideas`,
    `${s.scripts?.length ?? 0} guiones`,
    `${s.shoots?.length ?? 0} shoots`,
  ];
  if (times.length) parts.push(`lo más nuevo: ${date(Math.max(...times))}`);
  return parts.join(" · ");
}

/** Aviso para elegir entre la versión de internet y la de este navegador. */
function ask(local: State, saved: Saved): Promise<"internet" | "aqui" | null> {
  return new Promise((resolve) => {
    const overlay = document.createElement("div");
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.style.cssText =
      "position:fixed;inset:0;z-index:10000;display:flex;align-items:center;justify-content:center;" +
      "padding:16px;background:rgba(0,0,0,.35)";
    const card = document.createElement("div");
    card.style.cssText =
      "max-width:520px;width:100%;background:#fff;color:#1d1818;border-radius:20px;padding:24px;" +
      "font-size:14px;line-height:1.45;box-shadow:0 12px 40px rgba(0,0,0,.25)";

    const title = document.createElement("h2");
    title.textContent = "Hay dos versiones de tu contenido";
    title.style.cssText = "font-size:18px;font-weight:600;margin:0 0 8px";
    const text = document.createElement("p");
    text.textContent =
      "Este navegador tiene cambios que no están en internet, y en internet hay otra versión " +
      "guardada desde otro computador. Elige cuál usar: la otra queda respaldada, no se pierde.";
    text.style.cssText = "margin:0 0 16px;color:#555";
    card.append(title, text);

    const close = (choice: "internet" | "aqui" | null) => {
      overlay.remove();
      resolve(choice);
    };
    const option = (label: string, detail: string, choice: "internet" | "aqui") => {
      const button = document.createElement("button");
      button.type = "button";
      button.style.cssText =
        "display:block;width:100%;text-align:left;margin:0 0 10px;padding:14px 16px;border-radius:14px;" +
        "border:1px solid #ddd;background:#f7f5f3;color:inherit;font:inherit;cursor:pointer";
      const strong = document.createElement("strong");
      strong.textContent = label;
      strong.style.cssText = "display:block;margin-bottom:4px";
      const small = document.createElement("span");
      small.textContent = detail;
      small.style.cssText = "font-size:12px;color:#666";
      button.append(strong, small);
      button.onclick = () => close(choice);
      return button;
    };
    card.append(
      option(
        "Usar la de internet",
        `Guardada el ${date(saved.savedAt)}. ${summary(saved.state)}`,
        "internet",
      ),
      option("Usar la de este navegador", summary(local), "aqui"),
    );
    const later = document.createElement("button");
    later.type = "button";
    later.textContent = "Decidir después";
    later.style.cssText =
      "margin-top:4px;padding:8px 0;border:0;background:none;color:#777;font:inherit;cursor:pointer";
    later.onclick = () => close(null);
    card.append(later);

    overlay.append(card);
    document.body.append(overlay);
  });
}
