"use client";

import { useEffect, useRef, useState, type DragEvent } from "react";
import { useBank } from "@/lib/bank";
import { matchByName, missingSlots, refill, type Slot } from "@/lib/reponer";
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
  const allInput = useRef<HTMLInputElement>(null);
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
    const list = files.filter((f) => /^(image|video)\//.test(f.type));
    if (!list.length) return;
    const { pairs, rest } = matchByName(list, open);
    setSummary(`Subiendo ${pairs.length} fotos que se reconocieron por su nombre…`);
    let ok = 0;
    for (const { file, slot } of pairs) if (await put(slot, file)) ok += 1;
    setLoose((l) => [
      ...l,
      ...rest.map((file) => ({ id: crypto.randomUUID(), file, preview: URL.createObjectURL(file) })),
    ]);
    setSummary(
      `${ok} ${ok === 1 ? "foto volvió" : "fotos volvieron"} a su lugar por el nombre.` +
        (rest.length ? ` ${rest.length} no se reconocieron: arrástralas abajo a su post.` : ""),
    );
  }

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
            <button onClick={() => allInput.current?.click()} className={darkButtonClass}>
              Subir todas mis fotos
            </button>
            <p className="mt-2 text-[12px] text-graphite">
              O arrástralas aquí. Las que se llamen igual que antes se ponen solas en su lugar.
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
                    {l.file.type.startsWith("image/") ? (
                      // eslint-disable-next-line @next/next/no-img-element -- archivo local
                      <img src={l.preview} alt={l.file.name} className="h-full w-full object-cover" />
                    ) : (
                      <span className="flex h-full items-center justify-center text-[10px]">▶ video</span>
                    )}
                  </div>
                ))}
              </div>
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
                  {done[slot.url] ? (
                    // eslint-disable-next-line @next/next/no-img-element -- archivo local
                    <img src={done[slot.url]} alt="" className="h-full w-full object-cover" />
                  ) : slot.video ? (
                    "video"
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
        accept="image/*,video/*"
        multiple
        className="hidden"
        onChange={(e) => {
          uploadAll(Array.from(e.target.files ?? []));
          e.target.value = "";
        }}
      />
      <input
        ref={oneInput}
        type="file"
        accept="image/*,video/*"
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
