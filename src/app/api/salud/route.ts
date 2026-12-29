import { get, head, put } from "@vercel/blob";
import { NextResponse, connection } from "next/server";

// Revisión rápida del almacenamiento en internet: abre /api/salud en el navegador (con la clave
// ya puesta) y dice si se puede leer y guardar, y si no, el motivo exacto.

async function check(run: () => Promise<string>) {
  try {
    return { ok: true, detalle: await run() };
  } catch (error) {
    return {
      ok: false,
      detalle: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
    };
  }
}

export async function GET() {
  await connection();
  const leerContenido = await check(async () => {
    const blob = await head("estado.json");
    return `${Math.round(blob.size / 1024)} KB, guardado ${blob.uploadedAt.toISOString()}`;
  });
  const leerBanco = await check(async () => {
    const result = await get("banco.json", { access: "private", useCache: false });
    if (result?.statusCode !== 200) return "no existe todavía";
    const items = (await new Response(result.stream).json()) as unknown[];
    return `${items.length} fotos en la lista`;
  });
  const guardar = await check(async () => {
    await put("salud.txt", new Date().toISOString(), {
      access: "private",
      contentType: "text/plain",
      addRandomSuffix: false,
      allowOverwrite: true,
    });
    return "se pudo guardar un archivo de prueba";
  });
  return NextResponse.json({ leerContenido, leerBanco, guardar });
}
