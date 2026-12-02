import { BlobPreconditionFailedError, get, put } from "@vercel/blob";
import { NextResponse, connection } from "next/server";
import type { BankItem } from "@/lib/types";

// Un solo archivo con la lista del banco: leerlo y escribirlo gasta mucho menos que listar.
const LIST = "banco.json";

async function readList() {
  const result = await get(LIST, { access: "private", useCache: false });
  if (result?.statusCode !== 200) return { items: [] as BankItem[], etag: undefined };
  const items = (await new Response(result.stream).json()) as BankItem[];
  // Los archivos grandes llegan con la marca "W/", que el almacenamiento no acepta al guardar.
  return { items, etag: result.blob.etag.replace(/^W\//, "") };
}

/** Cambia la lista sin pisar lo que otro dispositivo haya guardado al mismo tiempo. */
async function change(apply: (items: BankItem[]) => BankItem[]) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const { items, etag } = await readList();
    const next = apply(items);
    try {
      await put(LIST, JSON.stringify(next), {
        access: "private",
        contentType: "application/json",
        addRandomSuffix: false,
        cacheControlMaxAge: 60,
        // Sin etag (no se pudo leer la lista), se reemplaza igual en vez de fallar para siempre.
        ...(etag ? { ifMatch: etag } : { allowOverwrite: true }),
      });
      return next;
    } catch (error) {
      if (!(error instanceof BlobPreconditionFailedError)) throw error;
    }
  }
  // Siempre choca con otra versión: Franca usa un solo computador, así que se guarda igual.
  const { items } = await readList();
  const next = apply(items);
  await put(LIST, JSON.stringify(next), {
    access: "private",
    contentType: "application/json",
    addRandomSuffix: false,
    allowOverwrite: true,
    cacheControlMaxAge: 60,
  });
  return next;
}

/** El motivo real del error, para mostrarlo en la página en vez de un «500» en blanco. */
const failure = (where: string, error: unknown) => {
  console.error(where, error);
  return NextResponse.json(
    { error: error instanceof Error ? `${error.name}: ${error.message}` : String(error) },
    { status: 500 },
  );
};

export async function GET() {
  await connection();
  try {
    const { items } = await readList();
    return NextResponse.json({ items });
  } catch (error) {
    return failure("banco GET", error);
  }
}

export async function POST(request: Request) {
  const { add = [], remove = [] } = (await request.json()) as {
    add?: BankItem[];
    remove?: string[];
  };
  const incoming = new Set(add.map((x) => x.id));
  const gone = new Set(remove);
  try {
    const items = await change((list) => [
      ...add,
      ...list.filter((x) => !incoming.has(x.id) && !gone.has(x.id)),
    ]);
    return NextResponse.json({ items });
  } catch (error) {
    return failure("banco POST", error);
  }
}
