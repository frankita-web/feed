"use client";

import { useState } from "react";
import { todayKey } from "@/lib/dates";
import { newDeliverable, newShoot, saveShoot, updateDeliverable } from "@/lib/store";
import type { Deliverable, Project, Shoot } from "@/lib/types";
import { buttonClass, darkButtonClass } from "./Modal";

/*
 * "Nos deben": la lista rápida, como en las Notas.
 *
 *   Lunes
 *   Pizza funghi foto vídeo 3 seg
 *   Reel Drinks
 *   Martes
 *   Tuktuk Reel
 *
 * Cada día es un shoot y cada línea, un entregable (los mismos de abajo), así que todo lo
 * demás (subir lo que llega, mandarlo al feed) sigue funcionando igual.
 */

const DAY = /^(lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo)\b/i;
const DATE = /^\d{1,2}\s*[/.-]\s*\d{1,2}/;

/** Una línea es un día si empieza con un día de la semana o una fecha, o termina en ":". */
const isHeader = (line: string) => DAY.test(line) || DATE.test(line) || /:$/.test(line);

/** Qué es, adivinado por las palabras de la línea. */
function kindOf(text: string): Deliverable["kind"] {
  if (/carrusel/i.test(text)) return "Carrusel";
  if (/\b(reel|v[ií]deo|video)\b/i.test(text)) return "Video";
  if (/\bfotos?\b/i.test(text)) return "Fotos";
  return "Otro";
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Separa el texto en días con sus líneas. Lo que va antes del primer día queda en "Sin día". */
function parse(text: string) {
  const groups: { day: string; lines: string[] }[] = [];
  for (const raw of text.split("\n")) {
    const line = raw.trim().replace(/^[-•*·]\s*/, "");
    if (!line || /^nos deben:?$/i.test(line)) continue;
    if (isHeader(line)) groups.push({ day: cap(line.replace(/:$/, "")), lines: [] });
    else {
      if (!groups.length) groups.push({ day: "Sin día", lines: [] });
      groups[groups.length - 1].lines.push(line);
    }
  }
  return groups.filter((g) => g.lines.length);
}

export function OwedList({
  project,
  shoots,
  onToFeed,
}: {
  project: Project;
  shoots: Shoot[];
  onToFeed: (shoot: Shoot, item: Deliverable) => void;
}) {
  const [text, setText] = useState("");
  const [showDone, setShowDone] = useState(false);

  // Días con algo pendiente primero; dentro, por orden de creación.
  const days = shoots
    .filter((s) => s.items.length)
    .sort((a, b) => {
      const pa = a.items.some((i) => i.status === "pendiente") ? 0 : 1;
      const pb = b.items.some((i) => i.status === "pendiente") ? 0 : 1;
      return pa - pb || a.createdAt - b.createdAt;
    });
  const pending = shoots.flatMap((s) => s.items).filter((i) => i.status === "pendiente").length;
  const done = shoots.flatMap((s) => s.items).filter((i) => i.status === "entregado").length;

  const add = () => {
    for (const { day, lines } of parse(text)) {
      const items = lines.map((title) => newDeliverable({ title, kind: kindOf(title) }));
      // Si ya hay un día con ese nombre que todavía tiene pendientes, se suma ahí.
      const existing = shoots.find(
        (s) =>
          s.title.trim().toLowerCase() === day.toLowerCase() &&
          s.items.some((i) => i.status === "pendiente"),
      );
      if (existing) saveShoot({ ...existing, items: [...existing.items, ...items] });
      else saveShoot(newShoot(project.slug, { title: day, date: todayKey(), items }));
    }
    setText("");
  };

  return (
    <section className="silver mb-8 rounded-[24px] p-5 sm:p-6">
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-3">
        <h2 className="text-2xl font-semibold tracking-[-0.04em]">Nos deben</h2>
        <p className="text-[13px] text-graphite">
          {pending ? `${pending} ${pending === 1 ? "cosa" : "cosas"} por llegar` : "No nos deben nada 🎉"}
        </p>
      </div>

      <div className="grid gap-6 md:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
        {/* Escribir como en las Notas */}
        <div>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && text.trim()) {
                e.preventDefault();
                add();
              }
            }}
            rows={8}
            placeholder={"Lunes\nPizza funghi foto vídeo 3 seg\nReel Drinks\n\nMartes\nTuktuk Reel"}
            className="w-full resize-y rounded-2xl border border-black/10 bg-white/80 px-4 py-3 text-[14px] leading-relaxed outline-none placeholder:text-graphite/50 focus:border-black/40"
          />
          <div className="mt-2 flex items-center justify-between gap-2">
            <span className="text-[12px] text-graphite">
              Un día por línea (Lunes, Martes…) y abajo lo que deben. ⌘ + Enter para agregar.
            </span>
            <button onClick={add} disabled={!text.trim()} className={darkButtonClass}>
              Agregar
            </button>
          </div>
        </div>

        {/* La lista */}
        <div className="space-y-5">
          {days.map((shoot) => (
            <Day
              key={shoot.id}
              shoot={shoot}
              showDone={showDone}
              onToFeed={(item) => onToFeed(shoot, item)}
            />
          ))}
          {!days.length && (
            <p className="text-[13px] text-graphite">
              Escribe a la izquierda lo que te deben, tal como lo anotas.
            </p>
          )}
          {done > 0 && (
            <button onClick={() => setShowDone((v) => !v)} className={buttonClass}>
              {showDone ? "Ocultar lo que llegó" : `Ver lo que ya llegó (${done})`}
            </button>
          )}
        </div>
      </div>
    </section>
  );
}

function Day({
  shoot,
  showDone,
  onToFeed,
}: {
  shoot: Shoot;
  showDone: boolean;
  onToFeed: (item: Deliverable) => void;
}) {
  const [draft, setDraft] = useState("");
  const visible = shoot.items.filter((i) => showDone || i.status === "pendiente");
  const pending = shoot.items.filter((i) => i.status === "pendiente").length;
  if (!visible.length && !pending) return null;

  const addOne = () => {
    const title = draft.trim();
    if (!title) return;
    saveShoot({ ...shoot, items: [...shoot.items, newDeliverable({ title, kind: kindOf(title) })] });
    setDraft("");
  };

  return (
    <div>
      <div className="mb-1.5 flex items-baseline gap-2">
        <h3 className="text-[17px] font-semibold tracking-[-0.02em]">{shoot.title || "Sin día"}</h3>
        {pending > 0 && <span className="text-[12px] text-graphite">{pending} por llegar</span>}
      </div>
      <ul className="space-y-0.5">
        {visible.map((item) => {
          const arrived = item.status === "entregado";
          return (
            <li key={item.id} className="group flex items-center gap-2.5 rounded-lg px-1 py-1 hover:bg-white/60">
              <input
                type="checkbox"
                checked={arrived}
                onChange={() =>
                  updateDeliverable(shoot.id, item.id, (i) => ({
                    ...i,
                    status: arrived ? "pendiente" : "entregado",
                  }))
                }
                className="h-4 w-4 shrink-0 accent-[#1d1818]"
                aria-label={arrived ? `Marcar ${item.title} como pendiente` : `Marcar ${item.title} como recibido`}
              />
              <span className={`flex-1 text-[14px] ${arrived ? "text-graphite line-through" : ""}`}>
                {item.title}
              </span>
              {item.kind !== "Otro" && (
                <span className="rounded-full bg-black/[0.05] px-2 py-0.5 text-[11px] text-graphite">
                  {item.kind}
                </span>
              )}
              {arrived && !item.postId && (
                <button onClick={() => onToFeed(item)} className="text-[12px] font-medium underline">
                  Al feed
                </button>
              )}
              <button
                onClick={() =>
                  saveShoot({ ...shoot, items: shoot.items.filter((i) => i.id !== item.id) })
                }
                className="px-1 text-[15px] leading-none text-graphite opacity-0 transition group-hover:opacity-100 hover:text-ink"
                aria-label={`Borrar ${item.title}`}
                title="Borrar"
              >
                ×
              </button>
            </li>
          );
        })}
      </ul>
      <input
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && addOne()}
        placeholder="+ otra cosa para este día"
        className="mt-1 w-full rounded-lg bg-transparent px-1 py-1 text-[14px] outline-none placeholder:text-graphite/60 focus:bg-white/60"
      />
    </div>
  );
}
