"use client";

import { useEffect, useRef, useState, type DragEvent, type ReactNode } from "react";
import { addDays, shortDate, todayKey } from "@/lib/dates";
import { datesFollowOrder, outOfOrder, placeAt, weeklySlots } from "@/lib/feed-order";
import { storeImage, useMissingCount } from "@/lib/images";
import { reorderFeed, rewriteCaptions } from "@/lib/organize";
import { saveBackup } from "@/lib/sync";
import { notify } from "@/lib/toast";
import { feedPdf } from "@/lib/pdf";
import { postFromDeliverable, storeMedia } from "@/lib/media";
import { takeFromBank } from "@/lib/bank";
import {
  bankToFeed,
  deletePost,
  feedToBank,
  linkDeliverableToPost,
  newPost,
  savePost,
  upsertPosts,
} from "@/lib/store";
import { perWeekOf, type BankItem, type Post, type Project, type Shoot } from "@/lib/types";
import { BankPanel } from "./BankPanel";
import { FeedTile, feedPosts } from "./FeedTile";
import { buttonClass, darkButtonClass } from "./Modal";
import { Logo } from "./Logo";
import { PdfButton } from "./PdfButton";
import { PostDialog } from "./PostDialog";
import { ReplacePhotos } from "./ReplacePhotos";
import { RestoreDates } from "./RestoreDates";

export function FeedView({
  project,
  posts,
  shoots = [],
  bank = [],
}: {
  project: Project;
  posts: Post[];
  shoots?: Shoot[];
  bank?: BankItem[];
}) {
  const [editing, setEditing] = useState<Post | null>(null);
  const [uploading, setUploading] = useState(0);
  const [showAll, setShowAll] = useState(false);
  const [moving, setMoving] = useState<string | null>(null);
  const [target, setTarget] = useState<string | null>(null);
  const [planDrop, setPlanDrop] = useState(false);
  const [rewriting, setRewriting] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [replacing, setReplacing] = useState(false);
  // Selección como en Illustrator o Canva: clic elige, Shift/⌘ + clic suma, Delete saca del feed.
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const missingPhotos = useMissingCount();
  const planRef = useRef<HTMLInputElement>(null);

  const all = feedPosts(posts, project.slug);
  const today = todayKey();
  const isPlanned = (p: Post) => p.status !== "publicado";
  /** Lo nuevo se mueve; de lo publicado, solo lo que no tiene fecha (su lugar no sale de la fecha). */
  const canMove = (p: Post) => !p.pinned && (isPlanned(p) || !p.date);
  const plannedLabel = (p: Post) =>
    !p.date
      ? "Nuevo · sin fecha"
      : `${p.date < today ? "" : "Nuevo · "}${shortDate(p.date)}${mismatched.has(p.id) ? " ⚠" : ""}`;
  const published = all.filter((p) => !isPlanned(p));
  const plannedCount = all.length - published.length;
  const handle = project.instagram || project.name.toLowerCase();

  // Lo nuevo que no calza con su fecha de publicación (en Instagram lo más nuevo queda arriba).
  const planned = all.filter((p) => isPlanned(p) && !p.pinned);
  const mismatched = outOfOrder(planned);

  // Lo publicado es fijo: solo "Con lo nuevo" se acomoda. Lo subido entra arriba del feed actual.
  type Column = "actual" | "nuevo";
  const listOf = (column: Column) => (column === "actual" ? published : planned);

  /** Posts (nuevos o movidos) puestos justo antes de `before`, o arriba de todo. */
  const positioned = (moved: Post[], column: Column, before?: Post) => {
    const ids = new Set(moved.map((p) => p.id));
    const rest = listOf(column).filter((p) => !ids.has(p.id) && !p.pinned);
    const at = before && !ids.has(before.id) ? Math.max(0, rest.indexOf(before)) : 0;
    return placeAt(rest, moved, at);
  };
  const place = (moved: Post[], column: Column, before?: Post) =>
    upsertPosts(positioned(moved, column, before));

  /** Una foto del banco pasa al feed planeado. */
  /**
   * Mover un post nuevo sobre otro: se intercambian lugar y fecha (nada se duplica).
   * Soltado en un espacio vacío o sin fecha, solo cambia de lugar.
   */
  const movePost = (from: Post, before?: Post) => {
    if (before?.id === from.id) return;
    // Lo publicado sin fecha (por ejemplo «A base de plantas») se acomoda entre todo el feed.
    if (!isPlanned(from)) {
      const rest = all.filter((p) => p.id !== from.id && !p.pinned);
      const at = before ? Math.max(0, rest.indexOf(before)) : 0;
      upsertPosts(placeAt(rest, [from], at));
      return;
    }
    if (before && from.date && before.date) {
      upsertPosts([
        { ...from, date: before.date, time: before.time, order: undefined },
        { ...before, date: from.date, time: from.time, order: undefined },
      ]);
      return;
    }
    place([from], "nuevo", before);
  };

  // Fotos repetidas en lo nuevo (misma foto en varios posts): se deja una, la que tiene fecha.
  const repeated = (() => {
    const seen = new Map<string, Post>();
    const extra: Post[] = [];
    for (const p of [...planned].sort(
      (a, b) => Number(!a.date) - Number(!b.date) || a.createdAt - b.createdAt,
    )) {
      if (!p.image) continue;
      if (seen.has(p.image)) extra.push(p);
      else seen.set(p.image, p);
    }
    return extra;
  })();

  const fromBank = (item: BankItem, before?: Post) => {
    // Si esa foto ya está en el feed, se mueve esa publicación en vez de crear otra.
    const existing = item.inFeed && posts.find((p) => p.id === item.inFeed!.postId);
    if (existing) {
      if (isPlanned(existing)) movePost(existing, before);
      return;
    }
    const post = newPost(project.slug, {
      title: item.name,
      image: item.image,
      files: item.files,
      format: item.files.some((f) => f.type.startsWith("video/")) ? "Reel vertical" : "Foto",
    });
    bankToFeed(item.id, positioned([post], "nuevo", before));
    takeFromBank(item.id);
  };

  /** Fotos o videos desde la compu: un post por archivo, en el lugar donde se soltaron. */
  const addFiles = async (files: FileList | File[], column: Column, before?: Post) => {
    const list = Array.from(files).filter((f) => /^(image|video)\//.test(f.type));
    if (!list.length) return;
    setUploading(list.length);
    const created: Post[] = [];
    for (const file of list) {
      const media = await storeMedia([file], false).catch(() => null);
      if (!media) {
        alert(`No se pudo guardar "${file.name}" en este navegador.`);
        setUploading((n) => n - 1);
        continue;
      }
      created.push(
        newPost(project.slug, {
          title: file.name.replace(/\.[^.]+$/, ""),
          format: file.type.startsWith("video/") ? "Reel vertical" : "Foto",
          status: column === "actual" ? "publicado" : "pendiente",
          image: media.cover,
          files: media.files,
        }),
      );
      setUploading((n) => n - 1);
    }
    if (created.length) place(created, column, before);
  };

  /** Soltar algo en el feed: archivos, material de un shoot o una foto que se mueve. */
  const dropOn = async (e: DragEvent, column: Column, before?: Post) => {
    e.preventDefault();
    e.stopPropagation();
    setTarget(null);
    setPlanDrop(false);
    setMoving(null);
    // Al arrastrar una foto de la página, Chrome agrega una copia del archivo: si viene un post
    // o algo del banco, se mueve eso y la copia se ignora (si no, se duplicaba).
    const internal = e.dataTransfer.getData("text/plain");
    const isInternal =
      internal.startsWith("bank:") ||
      internal.startsWith("deliverable:") ||
      posts.some((p) => p.id === internal);
    const files = isInternal ? [] : Array.from(e.dataTransfer.files);
    if (files.length) {
      // Una foto sobre un espacio sin foto: se vuelve su portada.
      if (before && !before.image && files.length === 1 && files[0].type.startsWith("image/")) {
        upsertPosts([{ ...before, image: await storeImage(files[0]) }]);
        return;
      }
      return addFiles(files, column, before);
    }
    const data = e.dataTransfer.getData("text/plain");
    if (column === "actual") return; // lo publicado no se mueve
    if (data.startsWith("bank:")) {
      const item = bank.find((b) => b.id === data.slice(5));
      if (item) fromBank(item, before);
      return;
    }
    if (data.startsWith("deliverable:")) {
      const [, shootId, itemId] = data.split(":");
      const item = shoots.find((s) => s.id === shootId)?.items.find((i) => i.id === itemId);
      if (!item) return;
      const post = postFromDeliverable(project.slug, item);
      place([post], "nuevo", before);
      linkDeliverableToPost(shootId, itemId, post.id);
      return;
    }
    const from = all.find((p) => p.id === data && canMove(p));
    if (from) movePost(from, before);
  };

  const remove = (post: Post) => {
    if (
      confirm(
        `¿Sacar "${post.title || "esta foto"}" del feed? Se borra del calendario y la foto vuelve al banco.`,
      )
    )
      feedToBank(post);
  };

  const select = (post: Post, add: boolean) =>
    setSelected((current) => {
      if (!add) return new Set([post.id]);
      const next = new Set(current);
      if (next.has(post.id)) next.delete(post.id);
      else next.add(post.id);
      return next;
    });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Mientras se escribe o con una ventana abierta, las teclas hacen lo de siempre.
      const target = e.target as HTMLElement | null;
      if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)))
        return;
      if (document.querySelector('[role="dialog"]')) return;
      if (e.key === "Escape") setSelected(new Set());
      else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "a") {
        e.preventDefault();
        setSelected(new Set(planned.map((p) => p.id)));
      } else if ((e.key === "Delete" || e.key === "Backspace") && selected.size) {
        e.preventDefault();
        // Solo lo nuevo sale del feed; lo publicado no se toca.
        const out = planned.filter((p) => selected.has(p.id));
        if (!out.length) return;
        out.forEach(feedToBank);
        setSelected(new Set());
        notify(
          `${out.length === 1 ? "Salió 1 post" : `Salieron ${out.length} posts`} del feed (las fotos vuelven al banco). ⌘Z para deshacer.`,
          "ok",
          "feed-borrar",
        );
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [planned, selected]);

  const LIMIT = 18;
  const grid = (list: Post[], column: Column) => (
    <>
      <div className="grid grid-cols-3 gap-[2px]">
        {(showAll ? list : list.slice(0, LIMIT)).map((post) => {
          // Solo lo nuevo, en "Con lo nuevo", se mueve y se edita.
          const movable = column === "nuevo" && canMove(post);
          const isNew = column === "nuevo" && isPlanned(post);
          return (
            <div
              key={post.id}
              role="button"
              tabIndex={0}
              onClick={(e) => {
                e.stopPropagation();
                select(post, e.shiftKey || e.metaKey || e.ctrlKey);
              }}
              onDoubleClick={() => setEditing(post)}
              onKeyDown={(e) => e.key === "Enter" && setEditing(post)}
              draggable={movable}
              onDragStart={(e) => {
                e.dataTransfer.setData("text/plain", post.id);
                e.dataTransfer.effectAllowed = "move";
                setMoving(post.id);
              }}
              onDragEnd={() => {
                setMoving(null);
                setTarget(null);
              }}
              onDragOver={(e) => {
                if (!movable) return;
                e.preventDefault();
                setTarget(post.id);
              }}
              onDragLeave={() => setTarget((t) => (t === post.id ? null : t))}
              onDrop={(e) => movable && dropOn(e, column, post)}
              className={`group relative block outline-none ${movable ? "cursor-grab active:cursor-grabbing" : "cursor-pointer"} ${
                moving === post.id ? "opacity-40" : ""
              } ${target === post.id && moving !== post.id ? "z-10 shadow-[inset_4px_0_0_0_#161616] brightness-95" : ""}`}
              title={movable ? "Doble clic para editar · Delete para sacar del feed" : "Doble clic para editar"}
            >
              <FeedTile post={post} planned={isNew ? plannedLabel(post) : undefined} />
              {selected.has(post.id) && (
                <div className="pointer-events-none absolute inset-0 z-10 ring-[3px] ring-[#1473e6] ring-inset" />
              )}
              <div className="absolute right-1.5 bottom-1.5 flex gap-1 opacity-0 transition group-hover:opacity-100 group-focus-visible:opacity-100">
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    savePost({ ...post, pinned: !post.pinned });
                  }}
                  className="h-7 rounded-full bg-white/95 px-2.5 text-[11px] font-medium shadow"
                  title="Las fijadas van primero en el feed"
                  aria-label={`${post.pinned ? "Desfijar" : "Fijar"} post${post.date ? ` del ${shortDate(post.date)}` : ""}`}
                >
                  {post.pinned ? "Desfijar" : "Fijar"}
                </button>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    setEditing(post);
                  }}
                  className="h-7 rounded-full bg-white/95 px-2.5 text-[11px] font-medium shadow"
                  title="Editar: foto, fecha, copy…"
                  aria-label={`Editar post${post.date ? ` del ${shortDate(post.date)}` : ""}`}
                >
                  ✎ Editar
                </button>
                {movable && isPlanned(post) && (
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      remove(post);
                    }}
                    className="h-7 w-7 rounded-full bg-white/95 text-[13px] shadow"
                    aria-label="Sacar del feed"
                    title="Sacar del feed (vuelve al banco)"
                  >
                    ×
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
      {list.length > LIMIT && (
        <button
          onClick={() => setShowAll((v) => !v)}
          className="w-full py-4 text-[13px] text-graphite hover:text-ink"
        >
          {showAll ? "Ver menos" : `Ver todo (${list.length})`}
        </button>
      )}
    </>
  );

  return (
    // Clic en el fondo suelta la selección.
    <div className="mx-auto max-w-6xl px-4 pt-10 pb-16 sm:px-8" onClick={() => setSelected(new Set())}>
      <div className="mx-auto max-w-xl">
        {missingPhotos > 0 && (
          <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-ink px-4 py-3 text-[13px] text-white">
            <span>Hay posts sin foto. Súbelas de nuevo y vuelven solas a su lugar.</span>
            <button
              onClick={() => setReplacing(true)}
              className="rounded-full bg-white px-3.5 py-1.5 font-medium text-ink"
            >
              Reponer fotos
            </button>
          </div>
        )}
        {/* Con lo nuevo: aquí se arma el feed que viene */}
        <section
          onDragOver={(e) => {
            e.preventDefault();
            setPlanDrop(true);
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node)) setPlanDrop(false);
          }}
          onDrop={(e) => dropOn(e, "nuevo")}
        >
          <ColumnHeader
            title="Con lo nuevo"
            subtitle={`${plannedCount} ${plannedCount === 1 ? "post nuevo" : "posts nuevos"} · arrastra para acomodar`}
            action={
              <div className="flex flex-wrap gap-2">
                <button
                  onClick={() => planRef.current?.click()}
                  disabled={uploading > 0}
                  className={darkButtonClass}
                >
                  {uploading ? `Subiendo… (${uploading})` : "+ Agregar fotos"}
                </button>
                <PdfButton make={() => feedPdf(project, posts)} />
                {/* Lo que se usa menos va guardado en "Más" */}
                <details className="relative" onClick={(e) => e.stopPropagation()}>
                  <summary className={`${buttonClass} cursor-pointer list-none select-none [&::-webkit-details-marker]:hidden`}>
                    Más ▾
                  </summary>
                  <div className="absolute right-0 z-20 mt-2 flex w-60 flex-col items-stretch gap-1.5 rounded-2xl border border-black/10 bg-white/95 p-2 shadow-[0_12px_40px_rgba(0,0,0,0.14)] backdrop-blur-xl [&>button]:text-left">
                    <button
                      onClick={async () => {
                        const targets = all.filter(isPlanned);
                        if (
                          !targets.length ||
                          !confirm(
                            `Se reescriben los copys de los ${targets.length} posts nuevos con el tono de ${project.name}. Los copys actuales se reemplazan. ¿Seguir?`,
                          )
                        )
                          return;
                        setRewriting(true);
                        notify(`Escribiendo los copys de ${targets.length} posts…`, "loading", "feed-ai");
                        try {
                          const done = await rewriteCaptions(project, targets);
                          notify(`Listo: ${done} copys nuevos. Revísalos en cada ficha.`, "ok", "feed-ai");
                        } catch (error) {
                          notify((error as Error).message, "error", "feed-ai");
                        }
                        setRewriting(false);
                      }}
                      disabled={rewriting || !plannedCount}
                      className={buttonClass}
                      title="La IA reescribe los copys de lo nuevo con el tono del cliente"
                    >
                      {rewriting ? "Escribiendo…" : "✨ Rehacer copys"}
                    </button>
                    <button
                      onClick={async () => {
                        const targets = all.filter((p) => isPlanned(p) && !p.pinned && p.date);
                        if (
                          targets.length < 2 ||
                          !confirm(
                            `Se reacomodan las fechas de los ${targets.length} posts nuevos a ${perWeekOf(project)} por semana, desde mañana,: nunca dos drinks seguidos y foto de día y de noche alternadas. ¿Seguir?`,
                          )
                        )
                          return;
                        setRewriting(true);
                        notify(`Reordenando ${targets.length} posts…`, "loading", "feed-ai");
                        // Copia en internet de cómo estaba, para poder volver atrás.
                        await saveBackup("antes-de-reordenar");
                        try {
                          const { moved, total } = await reorderFeed(project, targets);
                          notify(
                            moved
                              ? `Listo: se reacomodaron ${moved} de ${total} posts. Revisa que el orden te guste.`
                              : "Ya estaba bien: no hubo que mover nada.",
                            "ok",
                            "feed-ai",
                          );
                        } catch (error) {
                          notify((error as Error).message, "error", "feed-ai");
                        }
                        setRewriting(false);
                      }}
                      disabled={rewriting || plannedCount < 2}
                      className={buttonClass}
                      title="Nunca dos drinks seguidos y día/noche alternados"
                    >
                      ✨ Reordenar
                    </button>
                    <button
                      onClick={() => {
                        // Tal como está armado: lo de más arriba se publica último (como en Instagram).
                        const ordered = [...planned];
                        if (!ordered.length) return;
                        const perWeek =
                          perWeekOf(project);
                        if (
                          !confirm(
                            `Se ponen fechas a los ${ordered.length} posts nuevos sin cambiar tu orden: ${perWeek} por semana desde mañana, en días que no van seguidos. ¿Seguir?`,
                          )
                        )
                          return;
                        const dates = weeklySlots(addDays(todayKey(), 1), perWeek, ordered.length);
                        void saveBackup("antes-de-poner-fechas");
                        upsertPosts(
                          ordered.map((post, i) => ({
                            ...post,
                            date: dates[ordered.length - 1 - i] ?? post.date,
                            order: undefined,
                          })),
                        );
                        notify(
                          `Listo: ${ordered.length} posts con fecha, del ${shortDate(dates[0])} al ${shortDate(dates[dates.length - 1])}.`,
                          "ok",
                        );
                      }}
                      disabled={!plannedCount}
                      className={buttonClass}
                      title="Respeta tu orden y solo pone las fechas"
                    >
                      📅 Poner fechas en este orden
                    </button>
                    <button
                      onClick={() => setRestoring(true)}
                      className={buttonClass}
                      title="Volver a las fechas de una copia guardada (por ejemplo, de antes de Reordenar)"
                    >
                      ↶ Recuperar fechas
                    </button>
                  </div>
                </details>
              </div>
            }
          />
          <input
            ref={planRef}
            type="file"
            accept="image/*,video/*"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files) addFiles(e.target.files, "nuevo");
              e.target.value = "";
            }}
          />
          <Phone
            project={project}
            handle={handle}
            stats={`${published.length} publicaciones · +${plannedCount} nuevas`}
            highlight={planDrop}
          >
            {all.length ? (
              grid(all, "nuevo")
            ) : (
              <p className="px-6 pb-12 text-center text-[13px] text-graphite">
                Arrastra fotos aquí o usa “+ Agregar fotos”.
              </p>
            )}
          </Phone>
          {repeated.length > 0 && (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-white/70 px-4 py-2.5 text-[12px]">
              <span>
                ⚠ {repeated.length} {repeated.length === 1 ? "foto está repetida" : "fotos están repetidas"} en lo nuevo.
              </span>
              <button
                onClick={() => {
                  if (
                    !confirm(
                      `Se quitan ${repeated.length} ${repeated.length === 1 ? "post repetido" : "posts repetidos"} (queda uno de cada foto, el que tiene fecha). ¿Seguir?`,
                    )
                  )
                    return;
                  repeated.forEach((p) => deletePost(p.id));
                  notify(`Listo: quité ${repeated.length} repetidas.`, "ok");
                }}
                className="font-medium underline"
              >
                Quitar repetidas
              </button>
            </div>
          )}
          {mismatched.size > 0 && (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-white/70 px-4 py-2.5 text-[12px]">
              <span>
                ⚠ {mismatched.size} {mismatched.size === 1 ? "post no calza" : "posts no calzan"}{" "}
                con su fecha: en Instagram lo más nuevo queda arriba.
              </span>
              <span className="flex flex-wrap gap-3">
                <button
                  onClick={() => {
                    void saveBackup("antes-de-ordenar-por-fecha");
                    upsertPosts(planned.map((p) => (p.date ? { ...p, order: undefined } : p)));
                  }}
                  className="font-medium underline"
                >
                  Ordenar por fecha
                </button>
                <button
                  onClick={() => {
                    if (
                      !confirm(
                        "Las fechas de los posts nuevos se van a reordenar según cómo los acomodaste. ¿Seguir?",
                      )
                    )
                      return;
                    void saveBackup("antes-de-ajustar-fechas");
                    upsertPosts(datesFollowOrder(planned));
                  }}
                  className="underline"
                >
                  Ajustar fechas al orden
                </button>
              </span>
            </div>
          )}
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[12px] text-graphite">
            <Legend />
            <span>
              Arrastra fotos desde tu compu o desde el banco · suelta sobre un post para
              ponerla ahí
            </span>
          </div>
        </section>
      </div>

      {/* El feed va primero; el banco de fotos queda abajo */}
      <div className="mt-12">
        <BankPanel project={project} bank={bank} posts={posts} onUse={(item) => fromBank(item)} />
      </div>

      {replacing && (
        <ReplacePhotos project={project} posts={posts} onClose={() => setReplacing(false)} />
      )}
      {restoring && (
        <RestoreDates project={project} posts={posts} onClose={() => setRestoring(false)} />
      )}
      {editing && (
        <PostDialog
          key={editing.id}
          project={project}
          post={editing}
          isNew={false}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}

function ColumnHeader({
  title,
  subtitle,
  action,
}: {
  title: string;
  subtitle: string;
  action: ReactNode;
}) {
  return (
    <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h2 className="text-2xl leading-none font-semibold tracking-[-0.04em]">{title}</h2>
        <p className="mt-1 text-[13px] text-graphite">{subtitle}</p>
      </div>
      {action}
    </div>
  );
}

function Legend() {
  return (
    <div className="flex items-center gap-3 text-[12px]">
      <span className="flex items-center gap-1.5">
        <span className="h-3 w-3 bg-[#dedede]" /> Ya subido
      </span>
      <span className="flex items-center gap-1.5">
        <span className="rounded-full bg-ink/60 px-1.5 py-px text-[8px] font-medium text-white">Nuevo</span>
      </span>
    </div>
  );
}

function Phone({
  project,
  handle,
  stats,
  highlight,
  children,
}: {
  project: Project;
  handle: string;
  stats: string;
  highlight?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className={`silver overflow-hidden rounded-[32px] transition ${highlight ? "ring-2 ring-ink ring-offset-4 ring-offset-paper" : ""}`}
    >
      <div className="flex items-center gap-4 px-5 pt-6 pb-4">
        <Logo project={project} className="h-16 w-16 shrink-0" />
        <div className="min-w-0">
          <p className="truncate text-lg font-semibold tracking-[-0.03em]">{handle}</p>
          <p className="text-[12px] text-graphite">{stats}</p>
        </div>
      </div>
      {children}
    </div>
  );
}

