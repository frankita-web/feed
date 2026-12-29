"use client";

import { useEffect, useRef, useState, type DragEvent } from "react";
import { takeFromBank, useBank } from "@/lib/bank";
import { FRAMES, downloadFramed, frameOf, type Frame } from "@/lib/frames";
import { notify } from "@/lib/toast";
import {
  isMissing,
  removeImage,
  reportMissing,
  storeFile,
  storeImage,
  useImageUrl,
  useIsMissing,
} from "@/lib/images";
import { linkUrl, storeMedia } from "@/lib/media";
import { droppedImageUrl, fetchWebImage } from "@/lib/web-image";
import { deletePost, savePost, usedByShoots } from "@/lib/store";
import {
  FORMATS,
  STATUSES,
  STATUS_LABEL,
  type Attachment,
  type BankItem,
  type Post,
  type Project,
} from "@/lib/types";
import { Chips, Field, Modal, buttonClass, darkButtonClass, inputClass } from "./Modal";
import { FramedImage } from "./FeedTile";
import { StatusDot } from "./Status";

const NO_PILLAR = "Sin categoría";
const CAPTION_LIMIT = 2200; // máximo de Instagram

const isVideo = (f: Attachment) => f.type.startsWith("video/");

/** Imágenes y archivos guardados en el navegador que pertenecen a un post. */
const ownedIds = (p: Post) =>
  [p.image, ...(p.slides ?? []), ...(p.files ?? []).map((f) => f.id)].filter(
    (id): id is string => !!id,
  );

/** Ficha de una publicación: carrusel, archivos, fecha y hora, formato, estado y copy. */
export function PostDialog({
  project,
  post,
  isNew,
  onClose,
  onSaved,
}: {
  project: Project;
  post: Post;
  isNew: boolean;
  onClose: () => void;
  /** Se llama al guardar (p. ej. para vincular el entregable con el post). */
  onSaved?: (post: Post) => void;
}) {
  const [draft, setDraft] = useState(post);
  const [uploading, setUploading] = useState(0);
  const [view, setView] = useState(0);
  // Lo ya guardado de esta publicación: la portada elegida se guarda en el momento.
  const committed = useRef(post);
  const frameId = useRef<string | null>(null);
  const set = (fields: Partial<Post>) => setDraft((d) => ({ ...d, ...fields }));

  const media = [draft.image, ...(draft.slides ?? [])].filter((id): id is string => !!id);
  const files = draft.files ?? [];
  const videos = files.filter(isVideo);
  const setMedia = (list: string[]) => set({ image: list[0] ?? null, slides: list.slice(1) });

  const bank = useBank();
  const [picked, setPicked] = useState<BankItem[]>([]);
  const available = bank.items.filter(
    (b) => b.project === project.slug && !picked.some((p) => p.id === b.id),
  );
  const borrowed = new Set(picked.flatMap((b) => [b.image, ...b.files.map((f) => f.id)]));

  /** Lo del banco entra a la ficha; sale del banco recién al guardar. */
  const pickFromBank = (item: BankItem) => {
    setPicked((list) => [...list, item]);
    setDraft((d) => {
      const current = [d.image, ...(d.slides ?? [])].filter((id): id is string => !!id);
      const next = item.image ? [...current, item.image] : current;
      return {
        ...d,
        image: next[0] ?? null,
        slides: next.slice(1),
        files: [...(d.files ?? []), ...item.files],
        title: d.title || item.name,
      };
    });
  };

  const removeAll = (ids: string[]) =>
    ids
      .filter((id) => !usedByShoots(id) && !borrowed.has(id))
      .forEach((id) => removeImage(id));
  const without = (a: Post, b: Post) => ownedIds(a).filter((id) => !ownedIds(b).includes(id));

  const cancel = () => {
    removeAll(without(draft, committed.current));
    onClose();
  };

  const save = () => {
    removeAll(without(committed.current, draft));
    const saved = {
      ...draft,
      title: draft.title.trim(),
      // Con fecha nueva, el post vuelve a su lugar según la fecha.
      ...(draft.date !== post.date && { order: undefined }),
    };
    savePost(saved);
    picked
      .filter((b) => [b.image, ...b.files.map((f) => f.id)].some((id) => id && ownedIds(saved).includes(id)))
      .forEach((b) => takeFromBank(b.id));
    onSaved?.(saved);
    onClose();
  };

  const remove = () => {
    if (!confirm("¿Borrar esta publicación?")) return;
    removeAll([...new Set([...ownedIds(committed.current), ...ownedIds(draft)])]);
    deletePost(post.id);
    onClose();
  };

  /** Fotos y videos desde la compu. Un video sin portada usa uno de sus cuadros. */
  const addMedia = async (list: File[]) => {
    const chosen = list.filter((f) => /^(image|video)\//.test(f.type));
    if (!chosen.length) return;
    setUploading(chosen.length);
    try {
      // Las fotos que se borraron de internet se reemplazan por las nuevas (se confirma que ya no
      // están, por si solo fue un corte de conexión).
      // Solo se quita lo que internet dice que ya no existe (404). Si el almacenamiento está
      // bloqueado, las fotos siguen ahí y vuelven cuando se desbloquee: no se sueltan.
      const gone = new Set<string>();
      for (const id of media.filter(isMissing)) {
        if (!id.startsWith("/api/media/")) continue;
        const check = await fetch(id, { method: "HEAD", cache: "no-store" }).catch(() => null);
        if (check?.status === 404) gone.add(id);
      }
      const added = await storeMedia(chosen, media.some((id) => !gone.has(id) && !isMissing(id)));
      const ids = [added.cover, ...added.slides].filter((id): id is string => !!id);
      setDraft((d) => {
        const kept = [d.image, ...(d.slides ?? [])].filter((id): id is string => !!id && !gone.has(id));
        // Si la portada no se ve (o no había), la foto que se sube pasa a ser la portada.
        const coverLost = !d.image || isMissing(d.image);
        const next = coverLost ? [...ids, ...kept] : [...kept, ...ids];
        return {
          ...d,
          image: next[0] ?? null,
          slides: next.slice(1),
          files: [...(d.files ?? []), ...added.files],
        };
      });
    } catch (error) {
      console.error(error);
      alert("No se pudo agregar ese archivo.");
    }
    setUploading(0);
  };

  /** Un cuadro del video pasa a ser la portada. */
  const useFrame = async (frame: File) => {
    setUploading(1);
    try {
      const id = await storeImage(frame);
      const swap = (p: Post) => {
        const current = [p.image, ...(p.slides ?? [])].filter((x): x is string => !!x);
        // Volver a elegir reemplaza el cuadro anterior; en un carrusel no se pierden las fotos.
        const others = current.filter((x) => x !== frameId.current);
        const next = others.length > 1 ? [id, ...others] : [id];
        return { ...p, image: next[0], slides: next.slice(1) };
      };
      const before = committed.current;
      frameId.current = id;
      setDraft((d) => swap(d));
      setView(0);
      if (!isNew) {
        const saved = swap(before);
        committed.current = saved;
        savePost(saved);
        removeAll(without(before, saved));
      }
    } catch (error) {
      console.error(error);
      alert("No se pudo guardar la portada. Inténtalo de nuevo.");
    }
    setUploading(0);
  };

  const addFiles = async (list: File[]) => {
    if (!list.length) return;
    setUploading(list.length);
    const added: Attachment[] = [];
    for (const file of list) {
      added.push({ id: await storeFile(file), name: file.name, type: file.type, size: file.size });
      setUploading((n) => n - 1);
    }
    setDraft((d) => ({ ...d, files: [...(d.files ?? []), ...added] }));
  };

  const removeMedia = (i: number) => {
    if (i < media.length) setMedia(media.filter((_, j) => j !== i));
    else set({ files: files.filter((f) => f.id !== videos[i - media.length].id) });
    setView((v) => Math.max(0, Math.min(v, media.length + videos.length - 2)));
  };

  /** La foto recortada reemplaza a la original en el mismo lugar. */
  const cropMedia = async (i: number, file: File) => {
    setUploading(1);
    try {
      const id = await storeImage(file);
      setMedia(media.map((m, j) => (j === i ? id : m)));
    } catch {
      alert("No se pudo guardar el recorte.");
    }
    setUploading(0);
  };

  const moveMedia = (from: number, to: number) => {
    if (to < 0 || to >= media.length || from === to) return;
    const next = [...media];
    next.splice(to, 0, ...next.splice(from, 1));
    setMedia(next);
    setView(to);
  };

  /** Otra foto pasa a ser la portada. En una foto sola la reemplaza; en un carrusel, la anterior queda segunda. */
  const replaceCover = async (file: File) => {
    if (!file.type.startsWith("image/")) return;
    setUploading(1);
    try {
      const id = await storeImage(file);
      setMedia(media.length > 1 ? [id, ...media] : [id]);
      setView(0);
    } catch {
      alert("No se pudo usar esa foto.");
    }
    setUploading(0);
  };

  const makeCover = (i: number) => {
    setMedia([media[i], ...media.filter((_, j) => j !== i)]);
    setView(0);
  };

  return (
    <Modal title={isNew ? "Nueva publicación" : "Ficha de publicación"} onClose={cancel} wide>
      <form
        className="grid gap-8 md:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        {/* Columna izquierda: carrusel y archivos */}
        <div className="space-y-6">
          <Carousel
            media={media}
            videos={videos}
            view={Math.min(view, Math.max(0, media.length + videos.length - 1))}
            onView={setView}
            onRemove={removeMedia}
            onCover={makeCover}
            onReplaceCover={replaceCover}
            onCrop={cropMedia}
            onMove={moveMedia}
            onFrame={useFrame}
            frame={frameOf(draft.frame)}
            onAdd={addMedia}
            uploading={uploading > 0}
          />
          <ArtSearch
            query={draft.caption.split("\n")[0]?.trim() || draft.title}
            onPick={(file) => addMedia([file])}
          />
          {available.length > 0 && (
            <Field label="Elegir del banco">
              <div className="flex gap-2 overflow-x-auto pb-1">
                {available.map((item) => (
                  <BankChoice key={item.id} item={item} onPick={() => pickFromBank(item)} />
                ))}
              </div>
            </Field>
          )}
          <Files
            files={files.filter((f) => !isVideo(f))}
            onAdd={addFiles}
            onRemove={(id) => set({ files: files.filter((f) => f.id !== id) })}
          />
        </div>

        {/* Columna derecha: datos */}
        <div className="space-y-5">
          <Field label="Título">
            <input
              autoFocus
              className={inputClass}
              value={draft.title}
              placeholder="Ej. PDM Ximena"
              onChange={(e) => set({ title: e.target.value })}
            />
          </Field>

          <div className="grid grid-cols-[1fr_120px] gap-3">
            <Field label="Fecha">
              <input
                type="date"
                className={inputClass}
                value={draft.date ?? ""}
                onChange={(e) => set({ date: e.target.value || null })}
              />
            </Field>
            <Field label="Hora">
              <input
                type="time"
                className={inputClass}
                value={draft.time ?? ""}
                onChange={(e) => set({ time: e.target.value || undefined })}
              />
            </Field>
          </div>
          {!draft.date && (
            <p className="-mt-3 text-xs text-graphite">
              Sin fecha: solo aparece en el feed, abajo de lo programado (para lo que ya estaba
              publicado).
            </p>
          )}

          <Field label="Formato">
            <Chips options={FORMATS} value={draft.format} onChange={(format) => set({ format })} />
          </Field>

          {draft.image && (
            <FramePicker
              cover={draft.image}
              value={draft.frame}
              onChange={(frame) => set({ frame })}
              onDownload={async () => {
                const frame = frameOf(draft.frame);
                if (!frame) return;
                notify("Preparando las fotos con marco…", "loading", "frame");
                const n = await downloadFramed(media, frame, draft.title);
                notify(
                  n ? `Listo: ${n} ${n === 1 ? "foto descargada" : "fotos descargadas"} con marco.` : "No se pudieron abrir las fotos.",
                  n ? "ok" : "error",
                  "frame",
                );
              }}
            />
          )}

          {project.pillars.length > 0 && (
            <Field label="Categoría">
              <Chips
                options={[...project.pillars.map((p) => p.name), NO_PILLAR]}
                value={draft.pillar ?? NO_PILLAR}
                onChange={(v) => set({ pillar: v === NO_PILLAR ? null : v })}
              />
            </Field>
          )}

          <Field label="Estado">
            <div className="flex flex-wrap gap-1.5">
              {STATUSES.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => set({ status: s })}
                  className={`flex items-center gap-1.5 rounded-full border px-3 py-1 text-[13px] ${
                    draft.status === s
                      ? "border-ink bg-ink text-white"
                      : "border-black/10 bg-white/80"
                  }`}
                >
                  <StatusDot status={s} project={project} className="h-2 w-2" />
                  {STATUS_LABEL[s]}
                </button>
              ))}
            </div>
          </Field>

          <Field label="Link del video">
            <div className="flex items-center gap-2">
              <input
                type="url"
                className={inputClass}
                value={draft.videoLink ?? ""}
                placeholder="Pega aquí el link de Dropbox"
                onChange={(e) => set({ videoLink: e.target.value.trim() || undefined })}
              />
              {linkUrl(draft.videoLink) && (
                <a
                  href={linkUrl(draft.videoLink)}
                  target="_blank"
                  rel="noreferrer"
                  className="shrink-0 text-[13px] text-graphite hover:text-ink"
                >
                  Abrir ↗
                </a>
              )}
            </div>
            <span className="mt-1 block text-[11px] text-graphite">
              En el PDF aparece un botón “Ver video” para apretarlo.
            </span>
          </Field>

          <label className="flex cursor-pointer items-center gap-2 text-[13px]">
            <input
              type="checkbox"
              checked={!!draft.pinned}
              onChange={(e) => set({ pinned: e.target.checked })}
              className="accent-ink"
            />
            Fijado en el perfil (va primero en el feed)
          </label>

          <Field label="Copy">
            <textarea
              rows={7}
              className={inputClass}
              value={draft.caption}
              maxLength={CAPTION_LIMIT}
              placeholder="Texto del post, menciones…"
              onChange={(e) => set({ caption: e.target.value })}
            />
            <span className="mt-1 block text-right text-[11px] text-graphite">
              {draft.caption.length}/{CAPTION_LIMIT}
            </span>
          </Field>

          <div className="flex items-center justify-between pt-1">
            {isNew ? (
              <span />
            ) : (
              <button
                type="button"
                onClick={remove}
                className="text-[13px] text-graphite hover:text-ink hover:underline"
              >
                Borrar
              </button>
            )}
            <div className="flex gap-2">
              <button
                type="button"
                onClick={cancel}
                className="rounded-full px-4 py-1.5 text-[13px] text-graphite"
              >
                Cancelar
              </button>
              <button type="submit" disabled={uploading > 0} className={darkButtonClass}>
                {uploading ? "Subiendo…" : "Guardar"}
              </button>
            </div>
          </div>
        </div>
      </form>
    </Modal>
  );
}

function Carousel({
  media,
  videos,
  view,
  onView,
  onRemove,
  onCover,
  onMove,
  onFrame,
  onAdd,
  uploading,
  frame,
  onReplaceCover,
  onCrop,
}: {
  onReplaceCover: (file: File) => void;
  onCrop: (i: number, file: File) => void;
  /** Marco elegido: la vista grande lo muestra igual que en el feed. */
  frame?: Frame;
  media: string[];
  videos: Attachment[];
  view: number;
  onView: (i: number) => void;
  onRemove: (i: number) => void;
  onCover: (i: number) => void;
  onMove: (from: number, to: number) => void;
  onFrame: (frame: File) => void;
  onAdd: (files: File[]) => void;
  uploading: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const coverRef = useRef<HTMLInputElement>(null);
  // Video elegido para sacar la portada (no se guarda: solo el cuadro elegido).
  const [picking, setPicking] = useState<File | null>(null);
  // Foto que se está recortando (su posición en el carrusel).
  const [cropping, setCropping] = useState<number | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [dragged, setDragged] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const [broken, setBroken] = useState<string | null>(null);
  const total = media.length + videos.length;
  const video = view >= media.length ? videos[view - media.length] : undefined;
  const url = useImageUrl(video ? video.id : (media[view] ?? null));
  const missingHere = useIsMissing(video ? null : media[view]);
  const pick = () => inputRef.current?.click();

  /** Archivos desde la compu, o una imagen arrastrada desde Google u otra página. */
  const addDropped = async (data: DataTransfer) => {
    const files = Array.from(data.files);
    if (files.length) return onAdd(files);
    const url = droppedImageUrl(data);
    if (!url) return;
    try {
      onAdd([await fetchWebImage(url)]);
    } catch (error) {
      alert((error as Error).message);
    }
  };

  // Como en Illustrator o Canva: con una foto elegida, Delete la quita.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Delete" && e.key !== "Backspace") return;
      const target = e.target as HTMLElement | null;
      if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)))
        return;
      if (!total) return;
      e.preventDefault();
      onRemove(view);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onRemove, total, view]);

  const captureFrame = async () => {
    const el = videoRef.current;
    if (!el?.videoWidth) {
      alert("El video todavía no carga. Espera un momento e inténtalo de nuevo.");
      return;
    }
    el.pause();
    const canvas = document.createElement("canvas");
    canvas.width = el.videoWidth;
    canvas.height = el.videoHeight;
    canvas.getContext("2d")!.drawImage(el, 0, 0);
    const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, "image/jpeg", 0.92));
    if (blob) onFrame(new File([blob], "portada.jpg", { type: "image/jpeg" }));
  };

  const dropOnThumb = (e: DragEvent, i: number) => {
    e.preventDefault();
    e.stopPropagation();
    if (dragged !== null) onMove(dragged, i);
    else addDropped(e.dataTransfer);
    setDragged(null);
    setOver(null);
  };

  return (
    <div>
      <div
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          addDropped(e.dataTransfer);
        }}
        className="relative aspect-[3/4] w-full overflow-hidden rounded-2xl border-[3px] border-white bg-[#dedede] shadow-md"
      >
        {video && url ? (
          <video
            key={video.id}
            ref={videoRef}
            src={url}
            controls
            playsInline
            onError={() => setBroken(video.id)}
            className="absolute inset-0 h-full w-full bg-black object-contain"
          />
        ) : url && frame ? (
          <FramedImage src={url} alt="" frame={frame} onError={() => reportMissing(url)} />
        ) : url ? (
          // eslint-disable-next-line @next/next/no-img-element -- blob: URL local
          <img
            src={url}
            alt=""
            onError={() => reportMissing(url)}
            className="absolute inset-0 h-full w-full object-cover"
          />
        ) : (
          <button
            type="button"
            onClick={pick}
            className="absolute inset-0 flex flex-col items-center justify-center gap-1 text-[13px] text-graphite hover:text-ink"
          >
            <span className="text-2xl">+</span>
            {uploading
              ? "Subiendo…"
              : missingHere
                ? "Esta foto se perdió: sube o arrastra la nueva y la reemplaza"
                : "Sube o arrastra fotos o videos"}
          </button>
        )}
        {total > 1 && (
          <>
            <span className="absolute top-3 right-3 rounded-full bg-ink/70 px-2 py-0.5 text-[11px] text-white">
              {view + 1}/{total}
            </span>
            {view > 0 && (
              <button
                type="button"
                onClick={() => onView(view - 1)}
                className="absolute top-1/2 left-2 h-8 w-8 -translate-y-1/2 rounded-full bg-white/90 shadow"
                aria-label="Anterior"
              >
                ‹
              </button>
            )}
            {view < total - 1 && (
              <button
                type="button"
                onClick={() => onView(view + 1)}
                className="absolute top-1/2 right-2 h-8 w-8 -translate-y-1/2 rounded-full bg-white/90 shadow"
                aria-label="Siguiente"
              >
                ›
              </button>
            )}
          </>
        )}
        {total > 0 && !video && (
          <div className="absolute inset-x-3 bottom-3 flex justify-between gap-2">
            <div className="flex gap-1.5">
              {view === 0 ? (
                <>
                  <button
                    type="button"
                    onClick={() => coverRef.current?.click()}
                    className="rounded-full bg-white/90 px-2.5 py-1 text-[11px] font-medium hover:bg-white"
                    title="Elegir otra foto, o un cuadro de un video, como portada"
                  >
                    Cambiar portada
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => onCover(view)}
                  className="rounded-full bg-white/90 px-2.5 py-1 text-[11px] font-medium hover:bg-white"
                >
                  Hacer portada
                </button>
              )}
              {url && !missingHere && (
                <button
                  type="button"
                  onClick={() => setCropping(view)}
                  className="rounded-full bg-white/90 px-2.5 py-1 text-[11px] font-medium hover:bg-white"
                  title="Recortar esta foto"
                >
                  Recortar
                </button>
              )}
              {media.length > 1 && (
                <>
                  <button
                    type="button"
                    disabled={view === 0}
                    onClick={() => onMove(view, view - 1)}
                    className="h-6 w-6 rounded-full bg-white/90 text-[12px] hover:bg-white disabled:opacity-40"
                    aria-label="Mover antes"
                    title="Mover antes"
                  >
                    ←
                  </button>
                  <button
                    type="button"
                    disabled={view === media.length - 1}
                    onClick={() => onMove(view, view + 1)}
                    className="h-6 w-6 rounded-full bg-white/90 text-[12px] hover:bg-white disabled:opacity-40"
                    aria-label="Mover después"
                    title="Mover después"
                  >
                    →
                  </button>
                </>
              )}
            </div>
            <button
              type="button"
              onClick={() => onRemove(view)}
              className="rounded-full bg-white/90 px-2.5 py-1 text-[11px] hover:bg-white"
            >
              Quitar
            </button>
          </div>
        )}
      </div>

      <input
        ref={coverRef}
        type="file"
        accept="image/*,video/*"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          // Un video abre el selector de cuadro (como en Instagram); una foto se usa tal cual.
          if (file?.type.startsWith("video/")) setPicking(file);
          else if (file) onReplaceCover(file);
          e.target.value = "";
        }}
      />
      {cropping !== null && media[cropping] && (
        <CropTool
          id={media[cropping]}
          onCancel={() => setCropping(null)}
          onDone={(file) => {
            const i = cropping;
            setCropping(null);
            onCrop(i, file);
          }}
        />
      )}
      {picking && (
        <CoverFromVideo
          file={picking}
          onCancel={() => setPicking(null)}
          onPick={(frame) => {
            setPicking(null);
            onReplaceCover(frame);
          }}
        />
      )}

      {video && (
        <div className="mt-3 rounded-xl border border-black/10 bg-white/80 p-3">
          <p className="text-[12px] text-graphite">
            {broken === video.id
              ? "Este video no se puede abrir: ya no está guardado o el archivo falló. Quítalo y elige otro del banco o súbelo de nuevo."
              : "Pausa el video en el momento que te guste y úsalo de portada, o sube una foto o un video."}
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {broken !== video.id && (
              <button type="button" onClick={captureFrame} className={darkButtonClass}>
                Usar este cuadro de portada
              </button>
            )}
            {/* O una foto cualquiera como portada del video */}
            <button type="button" onClick={() => coverRef.current?.click()} className={buttonClass}>
              Subir foto o video de portada
            </button>
            {url && (
              <a
                href={url}
                download={video.name}
                className="text-[13px] text-graphite hover:text-ink"
              >
                Bajar
              </a>
            )}
            <button
              type="button"
              onClick={() => onRemove(view)}
              className="ml-auto text-[13px] text-graphite hover:text-ink"
            >
              Quitar video
            </button>
          </div>
        </div>
      )}

      <div className="mt-3 flex flex-wrap gap-2">
        {media.map((id, i) => (
          <Thumb
            key={id}
            id={id}
            active={i === view}
            cover={i === 0}
            target={over === i && dragged !== null && dragged !== i}
            onClick={() => onView(i)}
            onDragStart={() => setDragged(i)}
            onDragEnd={() => {
              setDragged(null);
              setOver(null);
            }}
            onDragOver={(e) => {
              e.preventDefault();
              setOver(i);
            }}
            onDrop={(e) => dropOnThumb(e, i)}
          />
        ))}
        {videos.map((file, i) => (
          <VideoThumb
            key={file.id}
            id={file.id}
            active={media.length + i === view}
            onClick={() => onView(media.length + i)}
          />
        ))}
        <button
          type="button"
          onClick={pick}
          className="flex h-16 w-12 items-center justify-center rounded-lg border border-dashed border-ink/30 text-lg text-graphite hover:border-ink hover:text-ink"
          aria-label="Agregar fotos o videos"
        >
          +
        </button>
      </div>
      <p className="mt-1.5 text-[11px] text-graphite">
        {media.length > 1
          ? "Arrastra las miniaturas para cambiar el orden. La primera es la portada del feed."
          : "Agrega fotos o videos con el +. La primera foto es la portada del feed."}
      </p>
      <input
        ref={inputRef}
        type="file"
        accept="image/*,video/*"
        multiple
        className="hidden"
        onChange={(e) => {
          onAdd(Array.from(e.target.files ?? []));
          e.target.value = "";
        }}
      />
    </div>
  );
}

function Thumb({
  id,
  active,
  cover,
  target,
  onClick,
  onDragStart,
  onDragEnd,
  onDragOver,
  onDrop,
}: {
  id: string;
  active: boolean;
  cover: boolean;
  target: boolean;
  onClick: () => void;
  onDragStart: () => void;
  onDragEnd: () => void;
  onDragOver: (e: DragEvent) => void;
  onDrop: (e: DragEvent) => void;
}) {
  const url = useImageUrl(id);
  const missing = useIsMissing(id);
  return (
    <button
      type="button"
      draggable
      onClick={onClick}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onDragOver={onDragOver}
      onDrop={onDrop}
      title="Arrastra para cambiar el orden"
      className={`relative h-16 w-12 cursor-grab overflow-hidden rounded-lg bg-[#dedede] transition active:cursor-grabbing ${
        target
          ? "ring-2 ring-ink ring-offset-2 scale-105"
          : active
            ? "ring-2 ring-ink ring-offset-2"
            : "opacity-70 hover:opacity-100"
      }`}
    >
      {url && (
        // eslint-disable-next-line @next/next/no-img-element -- blob: URL local
        <img
          src={url}
          alt=""
          draggable={false}
          onError={() => reportMissing(url)}
          className="h-full w-full object-cover"
        />
      )}
      {missing && (
        <span className="absolute inset-0 flex items-center justify-center text-[9px] text-graphite">
          Falta
        </span>
      )}
      {cover && (
        <span className="absolute inset-x-0 bottom-0 bg-ink/70 text-center text-[8px] text-white">
          Portada
        </span>
      )}
    </button>
  );
}

function BankChoice({ item, onPick }: { item: BankItem; onPick: () => void }) {
  const video = item.files.find(isVideo);
  const image = useImageUrl(item.image);
  const clip = useImageUrl(item.image ? null : (video?.id ?? null));
  return (
    <button
      type="button"
      onClick={onPick}
      title={item.name}
      className="relative h-16 w-12 shrink-0 overflow-hidden rounded-lg bg-[#dedede] opacity-80 transition hover:opacity-100"
    >
      {image ? (
        // eslint-disable-next-line @next/next/no-img-element -- archivo guardado
        <img src={image} alt={item.name} className="h-full w-full object-cover" />
      ) : (
        clip && (
          <video
            src={`${clip}#t=0.1`}
            muted
            playsInline
            preload="metadata"
            className="h-full w-full object-cover"
          />
        )
      )}
      {video && (
        <span className="absolute top-1 left-1 text-[10px] text-white drop-shadow">▶</span>
      )}
    </button>
  );
}

function VideoThumb({
  id,
  active,
  onClick,
}: {
  id: string;
  active: boolean;
  onClick: () => void;
}) {
  const url = useImageUrl(id);
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label="Ver video"
      className={`relative h-16 w-12 overflow-hidden rounded-lg bg-black transition ${
        active ? "ring-2 ring-ink ring-offset-2" : "opacity-70 hover:opacity-100"
      }`}
    >
      {url && (
        <video src={url} muted playsInline preload="metadata" className="h-full w-full object-cover" />
      )}
      <span className="absolute inset-0 flex items-center justify-center text-[14px] text-white">
        ▶
      </span>
    </button>
  );
}

function Files({
  files,
  onAdd,
  onRemove,
}: {
  files: Attachment[];
  onAdd: (files: File[]) => void;
  onRemove: (id: string) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <Field label="Archivos">
      <div className="space-y-2">
        {files.map((f) => (
          <FileRow key={f.id} file={f} onRemove={() => onRemove(f.id)} />
        ))}
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          className={`${buttonClass} w-full border-dashed`}
        >
          + Adjuntar PDF o diseño
        </button>
        <input
          ref={inputRef}
          type="file"
          multiple
          className="hidden"
          onChange={(e) => {
            onAdd(Array.from(e.target.files ?? []));
            e.target.value = "";
          }}
        />
      </div>
    </Field>
  );
}

function FileRow({ file, onRemove }: { file: Attachment; onRemove: () => void }) {
  const url = useImageUrl(file.id);
  const size =
    file.size > 1e6 ? `${(file.size / 1e6).toFixed(1)} MB` : `${Math.ceil(file.size / 1e3)} KB`;

  return (
    <div className="overflow-hidden rounded-xl border border-black/10 bg-white/80">
      <div className="flex items-center gap-3 px-3 py-2 text-[13px]">
        <span className="rounded bg-ink/5 px-1.5 py-0.5 text-[10px] font-medium uppercase">
          {file.name.split(".").pop()?.slice(0, 4) || "file"}
        </span>
        <span className="min-w-0 flex-1 truncate">{file.name}</span>
        <span className="text-[11px] text-graphite">{size}</span>
        {url && (
          <a href={url} download={file.name} className="text-graphite hover:text-ink">
            Bajar
          </a>
        )}
        <button type="button" onClick={onRemove} className="text-graphite hover:text-ink">
          ×
        </button>
      </div>
    </div>
  );
}

/** Elegir el marco de las fotos: cada opción muestra la portada con ese marco. */
function FramePicker({
  cover,
  value,
  onChange,
  onDownload,
}: {
  cover: string;
  value?: string;
  onChange: (frame: string | undefined) => void;
  onDownload: () => void;
}) {
  const url = useImageUrl(cover);
  const option = (id: string | undefined, name: string) => {
    const frame = frameOf(id);
    const active = (value ?? undefined) === id;
    return (
      <button
        key={name}
        type="button"
        onClick={() => onChange(id)}
        className="flex w-[64px] shrink-0 flex-col items-center gap-1"
        title={name}
      >
        <span
          className={`relative block aspect-[3/4] w-full overflow-hidden rounded-[4px] bg-[#dedede] ring-offset-2 ${
            active ? "ring-2 ring-ink" : "ring-1 ring-black/10"
          }`}
        >
          {url &&
            (frame ? (
              <FramedImage src={url} alt="" frame={frame} />
            ) : (
              // eslint-disable-next-line @next/next/no-img-element -- blob: URL local
              <img src={url} alt="" className="absolute inset-0 h-full w-full object-cover" />
            ))}
        </span>
        <span className={`text-[11px] ${active ? "font-medium" : "text-graphite"}`}>{name}</span>
      </button>
    );
  };
  return (
    <div>
      <span className="mb-1.5 block text-[11px] font-medium tracking-[0.08em] text-graphite uppercase">
        Marco
      </span>
      <div className="flex gap-2.5 overflow-x-auto pb-1">
        {option(undefined, "Sin marco")}
        {FRAMES.map((f) => option(f.id, f.name))}
      </div>
      {value && (
        <button type="button" onClick={onDownload} className={`${buttonClass} mt-2`}>
          ↓ Descargar con marco
        </button>
      )}
    </div>
  );
}

/** Buscar la imagen de una obra en internet (con el texto del copy) y ponerla en la ficha. */
function ArtSearch({ query, onPick }: { query: string; onPick: (file: File) => void }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState(query);
  const [results, setResults] = useState<{ title: string; url: string }[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const search = async (text: string) => {
    setBusy("buscar");
    setResults(null);
    try {
      const response = await fetch(`/api/obra?q=${encodeURIComponent(text)}`);
      const answer = (await response.json()) as { results?: { title: string; url: string }[] };
      setResults(answer.results ?? []);
    } catch {
      setResults([]);
    }
    setBusy(null);
  };

  const pick = async (url: string, title: string) => {
    setBusy(url);
    try {
      onPick(await fetchWebImage(url, title.slice(0, 60)));
      setOpen(false);
    } catch (error) {
      alert((error as Error).message);
    }
    setBusy(null);
  };

  if (!open)
    return (
      <button
        type="button"
        onClick={() => {
          setOpen(true);
          setQ(query);
          if (query) search(query);
        }}
        className="text-[12px] text-graphite underline underline-offset-2 hover:text-ink"
      >
        🔎 Buscar la obra en internet
      </button>
    );

  return (
    <div className="rounded-2xl border border-black/10 bg-white/70 p-3">
      <div className="flex gap-2">
        <input
          className={`${inputClass} py-1.5 text-[13px]`}
          value={q}
          placeholder="Artista, obra, año"
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            e.preventDefault();
            search(q);
          }}
        />
        <button type="button" onClick={() => search(q)} className={buttonClass}>
          Buscar
        </button>
        <button type="button" onClick={() => setOpen(false)} className="px-1 text-graphite">
          ×
        </button>
      </div>
      {busy === "buscar" && <p className="mt-2 text-[12px] text-graphite">Buscando…</p>}
      {results && results.length > 0 && (
        <div className="mt-3 grid grid-cols-4 gap-2">
          {results.map((r) => (
            <button
              key={r.url}
              type="button"
              onClick={() => pick(r.url, r.title)}
              disabled={!!busy}
              title={r.title}
              className="relative aspect-[3/4] overflow-hidden rounded-lg bg-[#dedede] hover:ring-2 hover:ring-ink"
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- imagen de Wikimedia */}
              <img src={r.url} alt={r.title} className="h-full w-full object-cover" />
              {busy === r.url && (
                <span className="absolute inset-0 flex items-center justify-center bg-white/70 text-[11px]">
                  Poniendo…
                </span>
              )}
            </button>
          ))}
        </div>
      )}
      {results && !results.length && (
        <p className="mt-2 text-[12px] text-graphite">
          No está en el archivo libre (pasa con obras con derechos de autor). Búscala en Google.
        </p>
      )}
      <p className="mt-3 text-[12px] text-graphite">
        <a
          href={`https://www.google.com/search?tbm=isch&q=${encodeURIComponent(q)}`}
          target="_blank"
          rel="noreferrer"
          className="font-medium text-ink underline underline-offset-2"
        >
          Buscar en Google Imágenes ↗
        </a>{" "}
        y arrastra la imagen que quieras a la foto de arriba.
      </p>
    </div>
  );
}

/**
 * Elegir la portada de un video, como en Instagram: se mueve la barra hasta el cuadro que guste.
 * El video no se sube; solo se guarda el cuadro elegido como foto.
 */
function CoverFromVideo({
  file,
  onPick,
  onCancel,
}: {
  file: File;
  onPick: (frame: File) => void;
  onCancel: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [url] = useState(() => URL.createObjectURL(file));
  const [duration, setDuration] = useState(0);
  const [time, setTime] = useState(0);
  useEffect(() => () => URL.revokeObjectURL(url), [url]);

  const pick = async () => {
    const el = videoRef.current;
    if (!el?.videoWidth) return;
    const canvas = document.createElement("canvas");
    canvas.width = el.videoWidth;
    canvas.height = el.videoHeight;
    canvas.getContext("2d")!.drawImage(el, 0, 0);
    const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, "image/jpeg", 0.92));
    if (blob) onPick(new File([blob], "portada.jpg", { type: "image/jpeg" }));
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 p-4"
      onClick={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div className="w-full max-w-sm rounded-[24px] bg-white p-5 shadow-2xl">
        <p className="mb-3 text-[15px] font-semibold tracking-[-0.02em]">Elige la portada</p>
        <div className="relative aspect-[3/4] overflow-hidden rounded-xl bg-black">
          <video
            ref={videoRef}
            src={url}
            muted
            playsInline
            preload="auto"
            onLoadedMetadata={(e) => {
              const d = e.currentTarget.duration || 0;
              setDuration(d);
              const start = Math.min(0.5, d / 2);
              e.currentTarget.currentTime = start;
              setTime(start);
            }}
            className="absolute inset-0 h-full w-full object-cover"
          />
        </div>
        <input
          type="range"
          min={0}
          max={duration || 0}
          step={0.04}
          value={time}
          disabled={!duration}
          onChange={(e) => {
            const t = Number(e.target.value);
            setTime(t);
            if (videoRef.current) videoRef.current.currentTime = t;
          }}
          className="mt-4 w-full accent-[#1d1818]"
          aria-label="Momento del video para la portada"
        />
        <p className="mt-1 text-[12px] text-graphite">Mueve la barra hasta el cuadro que te guste.</p>
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" onClick={onCancel} className={buttonClass}>
            Cancelar
          </button>
          <button type="button" onClick={pick} disabled={!duration} className={darkButtonClass}>
            Usar este cuadro
          </button>
        </div>
      </div>
    </div>
  );
}

type Box = { x: number; y: number; w: number; h: number }; // en fracciones de la foto (0 a 1)

const CROP_RATIOS: { label: string; ratio: number | null }[] = [
  { label: "Libre", ratio: null },
  { label: "4:5", ratio: 4 / 5 },
  { label: "3:4", ratio: 3 / 4 },
  { label: "1:1", ratio: 1 },
  { label: "9:16", ratio: 9 / 16 },
];

/** Recortar una foto: se arrastra el recuadro y sus esquinas; sale una foto nueva. */
function CropTool({
  id,
  onDone,
  onCancel,
}: {
  id: string;
  onDone: (file: File) => void;
  onCancel: () => void;
}) {
  const src = useImageUrl(id);
  const areaRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [box, setBox] = useState<Box>({ x: 0.05, y: 0.05, w: 0.9, h: 0.9 });
  const [ratio, setRatio] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const drag = useRef<{ mode: string; px: number; py: number; start: Box } | null>(null);

  const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

  /** Ajusta el recuadro a una proporción, centrado y lo más grande posible. */
  const applyRatio = (r: number | null) => {
    setRatio(r);
    if (!r || !size) return;
    const imgRatio = size.w / size.h;
    // r está en píxeles (ancho/alto); en fracciones: w/h = r / imgRatio
    let w = 1;
    let h = imgRatio / r;
    if (h > 1) {
      h = 1;
      w = r / imgRatio;
    }
    setBox({ x: (1 - w) / 2, y: (1 - h) / 2, w, h });
  };

  // El modo (mover o una esquina) va en data-mode del elemento que se agarra.
  const onDown = (e: React.PointerEvent<HTMLElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const mode = (e.target as HTMLElement).dataset.mode ?? "move";
    (e.target as Element).setPointerCapture(e.pointerId);
    drag.current = { mode, px: e.clientX, py: e.clientY, start: box };
  };

  const onMove = (e: React.PointerEvent) => {
    const d = drag.current;
    const area = areaRef.current?.getBoundingClientRect();
    if (!d || !area || !size) return;
    const dx = (e.clientX - d.px) / area.width;
    const dy = (e.clientY - d.py) / area.height;
    const s0 = d.start;
    const min = 0.05;
    if (d.mode === "move") {
      setBox({ ...s0, x: clamp(s0.x + dx, 0, 1 - s0.w), y: clamp(s0.y + dy, 0, 1 - s0.h) });
      return;
    }
    // Esquinas: n/s/e/w combinadas (por ejemplo "nw").
    let { x, y, w, h } = s0;
    if (d.mode.includes("e")) w = clamp(s0.w + dx, min, 1 - s0.x);
    if (d.mode.includes("s")) h = clamp(s0.h + dy, min, 1 - s0.y);
    if (d.mode.includes("w")) {
      x = clamp(s0.x + dx, 0, s0.x + s0.w - min);
      w = s0.w + (s0.x - x);
    }
    if (d.mode.includes("n")) {
      y = clamp(s0.y + dy, 0, s0.y + s0.h - min);
      h = s0.h + (s0.y - y);
    }
    if (ratio) {
      // Mantiene la proporción: manda el ancho.
      const k = size.w / size.h / ratio;
      h = w * k;
      if (d.mode.includes("n")) y = s0.y + s0.h - h;
      if (y < 0 || y + h > 1) return;
    }
    setBox({ x, y, w, h });
  };

  const save = async () => {
    if (!src || !size) return;
    setSaving(true);
    try {
      const img = new Image();
      img.src = src;
      await img.decode();
      const sx = Math.round(box.x * img.naturalWidth);
      const sy = Math.round(box.y * img.naturalHeight);
      const sw = Math.round(box.w * img.naturalWidth);
      const sh = Math.round(box.h * img.naturalHeight);
      const canvas = document.createElement("canvas");
      canvas.width = sw;
      canvas.height = sh;
      canvas.getContext("2d")!.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
      const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, "image/jpeg", 0.92));
      if (blob) onDone(new File([blob], "recorte.jpg", { type: "image/jpeg" }));
    } catch {
      alert("No se pudo recortar esta foto.");
      setSaving(false);
    }
  };

  const handle = "absolute h-4 w-4 rounded-full border-2 border-white bg-ink shadow";

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/60 p-4"
      onClick={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div className="flex max-h-full w-full max-w-xl flex-col rounded-[24px] bg-white p-5 shadow-2xl">
        <p className="mb-3 text-[15px] font-semibold tracking-[-0.02em]">Recortar</p>
        <div className="flex min-h-0 justify-center">
          <div
            ref={areaRef}
            className="relative touch-none select-none"
            onPointerMove={onMove}
            onPointerUp={() => (drag.current = null)}
          >
            {src && (
              // eslint-disable-next-line @next/next/no-img-element -- blob: URL local
              <img
                src={src}
                alt=""
                draggable={false}
                onLoad={(e) =>
                  setSize({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })
                }
                className="block max-h-[60vh] max-w-full"
              />
            )}
            {size && (
              <div
                className="absolute cursor-move outline outline-2 outline-white"
                style={{
                  left: `${box.x * 100}%`,
                  top: `${box.y * 100}%`,
                  width: `${box.w * 100}%`,
                  height: `${box.h * 100}%`,
                  boxShadow: "0 0 0 9999px rgba(0,0,0,0.55)",
                }}
                data-mode="move"
                onPointerDown={onDown}
              >
                {(["nw", "ne", "sw", "se"] as const).map((c) => (
                  <span
                    key={c}
                    data-mode={c}
                    onPointerDown={onDown}
                    className={`${handle} ${c.includes("n") ? "-top-2" : "-bottom-2"} ${
                      c.includes("w") ? "-left-2" : "-right-2"
                    } ${c === "nw" || c === "se" ? "cursor-nwse-resize" : "cursor-nesw-resize"}`}
                  />
                ))}
              </div>
            )}
          </div>
        </div>
        <div className="mt-4 flex flex-wrap gap-1.5">
          {CROP_RATIOS.map((r) => (
            <button
              key={r.label}
              type="button"
              onClick={() => applyRatio(r.ratio)}
              className={`rounded-full border px-3 py-1 text-[12px] ${
                ratio === r.ratio ? "border-ink bg-ink text-white" : "border-black/15 bg-white"
              }`}
            >
              {r.label}
            </button>
          ))}
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" onClick={onCancel} className={buttonClass}>
            Cancelar
          </button>
          <button type="button" onClick={save} disabled={!size || saving} className={darkButtonClass}>
            {saving ? "Recortando…" : "Recortar"}
          </button>
        </div>
      </div>
    </div>
  );
}
