import { BlobPreconditionFailedError, get, put } from "@vercel/blob";
import { NextResponse, connection } from "next/server";
import type { State } from "@/lib/types";

// Todo el contenido (proyectos, publicaciones, ideas, guiones, shoots, notas) en un solo archivo
// en internet, para que se vea igual en cualquier computador o celular. Ver lib/sync.ts.
const FILE = "estado.json";
const OLD_ENOUGH = 30 * 60 * 1000;

export type Saved = { rev: number; savedAt: number; state: State };

async function readSaved() {
  const result = await get(FILE, { access: "private", useCache: false });
  if (result?.statusCode !== 200) return { saved: null, etag: undefined };
  const saved = (await new Response(result.stream).json()) as Saved;
  // Los archivos grandes llegan con la marca "W/", que el almacenamiento no acepta al guardar.
  return { saved, etag: result.blob.etag.replace(/^W\//, "") };
}

/** Copia aparte que nunca se pisa: se guarda antes de reemplazar una versión por otra. */
async function backup(state: State, reason: string) {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  await put(`respaldos/estado-${stamp}-${reason}.json`, JSON.stringify(state), {
    access: "private",
    contentType: "application/json",
    addRandomSuffix: true,
  });
}

const valid = (state: State | undefined): state is State =>
  !!state && Array.isArray(state.posts) && Array.isArray(state.projects);

export async function GET() {
  await connection();
  try {
    const { saved } = await readSaved();
    return NextResponse.json({ saved });
  } catch (error) {
    // Que se sepa qué pasó en vez de un error en blanco.
    console.error("estado GET", error);
    return NextResponse.json(
      { error: error instanceof Error ? `${error.name}: ${error.message}` : String(error) },
      { status: 500 },
    );
  }
}

/**
 * Guarda el contenido sobre la versión `baseRev`. Si otro computador guardó entre medio, responde
 * 409 con lo que hay, en vez de pisarlo. Con `force`, reemplaza, pero respalda lo anterior.
 */
export async function PUT(request: Request) {
  try {
    return await save(request);
  } catch (error) {
    // Que se sepa qué pasó (por ejemplo, almacenamiento suspendido) en vez de un error en blanco.
    console.error("estado PUT", error);
    return NextResponse.json(
      { error: error instanceof Error ? `${error.name}: ${error.message}` : String(error) },
      { status: 500 },
    );
  }
}

async function save(request: Request) {
  const { state, baseRev, force } = (await request.json()) as {
    state?: State;
    baseRev: number | null;
    force?: boolean;
  };
  if (!valid(state)) return NextResponse.json({ error: "Contenido inválido" }, { status: 400 });

  for (let attempt = 0; attempt < 5; attempt++) {
    const { saved, etag } = await readSaved();
    if (saved && saved.rev !== baseRev && !force)
      return NextResponse.json({ saved }, { status: 409 });
    if (saved && force && saved.rev !== baseRev) await backup(saved.state, "reemplazado");
    // Si lo guardado tiene más de media hora, queda una copia antes de reemplazarlo: así siempre
    // se puede volver a como estaba antes de una sesión de cambios.
    else if (saved && Date.now() - saved.savedAt > OLD_ENOUGH && attempt === 0)
      await backup(saved.state, "anterior");

    const next: Saved = { rev: (saved?.rev ?? 0) + 1, savedAt: Date.now(), state };
    try {
      await put(FILE, JSON.stringify(next), {
        access: "private",
        contentType: "application/json",
        addRandomSuffix: false,
        cacheControlMaxAge: 60,
        // Sin etag el archivo todavía no existe: se crea solo si nadie lo creó antes.
        ...(etag ? { ifMatch: etag } : {}),
      });
      return NextResponse.json({ rev: next.rev, savedAt: next.savedAt });
    } catch (error) {
      if (error instanceof BlobPreconditionFailedError) continue;
      if (!etag && (await readSaved()).saved) continue;
      throw error;
    }
  }
  return NextResponse.json({ error: "No se pudo guardar" }, { status: 503 });
}

/** Respalda una versión que se va a dejar de usar (p. ej. la de un computador). */
export async function POST(request: Request) {
  const { state, reason } = (await request.json()) as { state?: State; reason?: string };
  if (!valid(state)) return NextResponse.json({ error: "Contenido inválido" }, { status: 400 });
  await backup(state, (reason ?? "navegador").replace(/[^a-z0-9-]/gi, "").slice(0, 30) || "navegador");
  return NextResponse.json({ ok: true });
}
