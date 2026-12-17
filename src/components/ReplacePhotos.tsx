"use client";

import { useEffect, useRef, useState, type DragEvent } from "react";
import { useBank } from "@/lib/bank";
import { matchByName, missingSlots, refill, suggest, type Slot } from "@/lib/reponer";
import type { Post, Project } from "@/lib/types";
import { Modal, buttonClass, darkButtonClass } from "./Modal";

type Loose = { id: string; file: File; preview: string };

/**
 * Las fotos que se borraron de internet se vuelven a subir: las que se llaman igual que antes vuelven
 * solas a su lugar; las demás se arrastran a su post. Vuelven al feed, al calendario y a la ficha.
 */
export function ReplacePhotos({
  project,
  posts,
  onClose,
}: {
  project: Project;
  posts: Post[];
  onClose: () => void;
}) {
  const bank = useBank();
  const [slots, setSlots] = useState<Slot[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [problems, setProblems] = useState<Record<string, string>>({});
  const [loose, setLoose] = useState<Loose[]>([]);
  const [summary, setSummary] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  // Sugerencias de la IA: dirección del lugar → foto sin reconocer.
  const [ideas, setIdeas] = useState<Record<string, string>>({});
  const [thinking, setThinking] = useState(false);
  const allInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const oneInput = useRef<HTMLInputElement>(null);
  const picking = useRef<Slot | null>(null);

  useEffect(() => {
    if (!bank.loaded || slots) return;
    missingSlots(project.slug, posts, bank.items)
      .then(setSlots)
      .catch((e: Error) => setError(e.message));
  }, [bank.loaded, bank.items, posts, project.slug, slots]);

  const open = (slots ?? []).filter((s) => !done[s.url]);

  async function put(slot: Slot, file: File) {
    setBusy((b) => ({ ...b, [slot.url]: true }));
    setProblems((p) => ({ ...p, [slot.url]: "" }));
    try {
      await refill(slot, file);
      setDone((d) => ({ ...d, [slot.url]: URL.createObjectURL(file) }));
      return true;
    } catch (e) {
      setProblems((p) => ({ ...p, [slot.url]: (e as Error).message || "No se pudo subir." }));
      return false;
    } finally {
      setBusy((b) => ({ ...b, [slot.url]: false }));
    }
  }

  async function uploadAll(files: File[]) {
    const list = files.filter((f) => f.type.startsWith("image/"));
    if (!list.length) return;
    const { pairs, rest } = matchByName(list, open);
    setSummary(`Subiendo ${pairs.length} fotos que se reconocieron por su nombre…`);
    let ok = 0;
    for (const { file, slot } of pairs) if (await put(slot, file)) ok += 1;
    const added = rest.map((file) => ({ id: crypto.randomUUID(), file, preview: URL.createObjectURL(file) }));
    setLoose((l) => [...l, ...added]);
    const byName = `${ok} ${ok === 1 ? "foto volvió" : "fotos volvieron"} a su lugar por el nombre.`;
    const left = open.filter((s) => !pairs.some((p) => p.slot.url === s.url));
    if (!added.length || !left.length) {
      setSummary(byName);
      return;
    }
    // Las que no se reconocen por el nombre: la IA sugiere dónde van, mirando la foto.
    setSummary(`${byName} La IA está mirando las otras ${added.length} para sugerir dónde va cada una…`);
    setThinking(true);
    try {
      const found = await suggest(added, left);
      setIdeas((current) => {
        const next = { ...current };
        for (const [photo, slot] of found) next[slot] = photo;
        return next;
      });
      setSummary(
        `${byName} La IA sugiere dónde van ${found.size} de las otras ${added.length}: revísalas abajo y confirma.` +
          (found.size < added.length ? " Las demás, arrástralas a su post." : ""),
      );
    } catch (e) {
      setSummary(`${byName} ${(e as Error).message} Arrastra las otras ${added.length} a su post.`);
    } finally {
      setThinking(false);
    }
  }

  /** Acepta la sugerencia de la IA para ese lugar. */
  async function accept(slot: Slot) {
    const photo = loose.find((l) => l.id === ideas[slot.url]);
    if (!photo) return;
    if (await put(slot, photo.file)) {
      setLoose((l) => l.filter((x) => x.id !== photo.id));
      reject(slot);
    }
  }
  function reject(slot: Slot) {
    setIdeas((current) => {
      const next = { ...current };
      delete next[slot.url];
      return next;
    });
  }
  const pending = (slots ?? []).filter((s) => ideas[s.url] && !done[s.url]);

  async function dropOn(slot: Slot, e: DragEvent) {
    e.preventDefault();
    e.stopPropagation();
    setOver(null);
    const looseId = e.dataTransfer.getData("text/plain").replace(/^suelta:/, "");
    const fromLoose = loose.find((l) => l.id === looseId);
    const file = fromLoose?.file ?? e.dataTransfer.files[0];
    if (!file) return;
    if ((await put(slot, file)) && fromLoose) setLoose((l) => l.filter((x) => x.id !== fromLoose.id));
  }

  const count = Object.keys(done).length;
  const ideaOf = (slot: Slot) => loose.find((l) => l.id === ideas[slot.url]);

  return (
    <Modal title="Reponer fotos" onClose={onClose} size="md">
      <p className="-mt-3 mb-4 text-[13px] text-graphite">
        Sube tus fotos de nuevo y vuelven solas al mismo post, en el feed y en el calendario. El
        título, la fecha y el copy no cambian.
      </p>

      {error && (
        <p className="mb-3 text-[13px] text-[#b42318]">No se pudo revisar: {error}</p>
      )}
      {!slots && !error && <p className="text-[13px] text-graphite">Revisando qué fotos faltan…</p>}
      {slots && !slots.length && (
        <p className="rounded-2xl border border-dashed border-black/15 p-5 text-center text-[13px] text-graphite">
          No falta ninguna foto en {project.name}.
        </p>
      )}

      {slots && slots.length > 0 && (
        <>
          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              if (e.dataTransfer.files.length) uploadAll(Array.from(e.dataTransfer.files));
            }}
            className="mb-4 rounded-2xl border-[1.5px] border-dashed border-black/20 p-4 text-center"
          >
            <div className="flex flex-wrap justify-center gap-2">
              <button
                onClick={() => folderInput.current?.click()}
                disabled={thinking}
                className={darkButtonClass}
              >
                Elegir la carpeta de las fotos
              </button>
              <button onClick={() => allInput.current?.click()} disabled={thinking} className={buttonClass}>
                Elegir fotos sueltas
              </button>
            </div>
            <p className="mt-2 text-[12px] text-graphite">
              O arrástralas aquí. Las que se llamen igual que antes se ponen solas; para las demás, la
              IA mira la foto y sugiere a qué post va.
            </p>
            {summary && <p className="mt-2 text-[13px] font-medium">{summary}</p>}
          </div>

          {loose.length > 0 && (
            <div className="mb-4">
              <p className="mb-1.5 text-[12px] text-graphite">
                Sin reconocer · arrastra cada una a su post:
              </p>
              <div className="flex gap-2 overflow-x-auto pb-1">
                {loose.map((l) => (
                  <div
                    key={l.id}
                    draggable
                    onDragStart={(e) => e.dataTransfer.setData("text/plain", `suelta:${l.id}`)}
                    className="h-20 w-16 shrink-0 cursor-grab overflow-hidden rounded-lg bg-[#dedede]"
                    title={l.file.name}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element -- archivo local */}
                    <img src={l.preview} alt={l.file.name} className="h-full w-full object-cover" />
                  </div>
                ))}
              </div>
            </div>
          )}

          {pending.length > 0 && (
            <div className="mb-3 flex justify-end">
              <button
                onClick={async () => {
                  for (const slot of pending) await accept(slot);
                }}
                className={darkButtonClass}
              >
                Poner las {pending.length} sugerencias
              </button>
            </div>
          )}
          <p className="mb-2 text-[13px] font-medium">
            {open.length
              ? `Faltan ${open.length} de ${slots.length}`
              : `Listo: volvieron las ${slots.length}.`}
          </p>
          <ul className="max-h-[45vh] space-y-2 overflow-y-auto">
            {slots.map((slot) => (
              <li
                key={slot.url}
                onDragOver={(e) => {
                  e.preventDefault();
                  setOver(slot.url);
                }}
                onDragLeave={() => setOver(null)}
                onDrop={(e) => dropOn(slot, e)}
                className={`flex items-center gap-3 rounded-2xl border bg-white/80 p-2.5 text-[13px] ${
                  over === slot.url ? "border-ink" : "border-black/10"
                }`}
              >
                <div className="flex h-16 w-12 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-[#dedede] text-[10px] text-graphite">
                  {done[slot.url] || ideaOf(slot) ? (
                    // eslint-disable-next-line @next/next/no-img-element -- archivo local
                    <img
                      src={done[slot.url] ?? ideaOf(slot)!.preview}
                      alt=""
                      className={`h-full w-full object-cover ${done[slot.url] ? "" : "opacity-80"}`}
                    />
                  ) : (
                    "foto"
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{slot.title}</p>
                  <p className="text-[12px] text-graphite">{slot.detail}</p>
                  {slot.caption && <p className="truncate text-[12px] text-graphite">{slot.caption}</p>}
                  {problems[slot.url] && (
                    <p className="text-[12px] text-[#b42318]">{problems[slot.url]}</p>
                  )}
                </div>
                {done[slot.url] ? (
                  <span className="shrink-0 text-[12px] font-medium">✓ Lista</span>
                ) : ideaOf(slot) && !busy[slot.url] ? (
                  <span className="flex shrink-0 items-center gap-1.5">
                    <span className="text-[11px] text-graphite">¿Va aquí?</span>
                    <button onClick={() => accept(slot)} className={darkButtonClass}>
                      Sí
                    </button>
                    <button onClick={() => reject(slot)} className={buttonClass}>
                      No
                    </button>
                  </span>
                ) : (
                  <button
                    onClick={() => {
                      picking.current = slot;
                      oneInput.current?.click();
                    }}
                    disabled={busy[slot.url]}
                    className={`${buttonClass} shrink-0`}
                  >
                    {busy[slot.url] ? "Subiendo…" : "Elegir"}
                  </button>
                )}
              </li>
            ))}
          </ul>

          {count > 0 && (
            <div className="mt-4 flex justify-end">
              <button onClick={() => location.reload()} className={darkButtonClass}>
                Ver el feed con las fotos
              </button>
            </div>
          )}
        </>
      )}

      <input
        ref={allInput}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(e) => {
          uploadAll(Array.from(e.target.files ?? []));
          e.target.value = "";
        }}
      />
      <input
        ref={folderInput}
        type="file"
        multiple
        className="hidden"
        // Elegir una carpeta entera (Safari y Chrome lo aceptan).
        {...({ webkitdirectory: "" } as object)}
        onChange={(e) => {
          uploadAll(Array.from(e.target.files ?? []));
          e.target.value = "";
        }}
      />
      <input
        ref={oneInput}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          const slot = picking.current;
          e.target.value = "";
          if (file && slot) put(slot, file);
        }}
      />
    </Modal>
  );
}
