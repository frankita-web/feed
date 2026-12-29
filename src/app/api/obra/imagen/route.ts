import { NextResponse, type NextRequest } from "next/server";

// Trae una imagen de otra página (un resultado de «Buscar la obra» o una imagen arrastrada desde
// Google) para guardarla en la ficha. Solo imágenes, hasta 15 MB.
const MAX = 15 * 1024 * 1024;

export async function GET(request: NextRequest) {
  const raw = request.nextUrl.searchParams.get("url") ?? "";
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return NextResponse.json({ error: "Dirección no válida." }, { status: 400 });
  }
  if (url.protocol !== "https:" && url.protocol !== "http:")
    return NextResponse.json({ error: "Dirección no válida." }, { status: 400 });
  // Nada de direcciones internas.
  if (/^(localhost|127\.|10\.|192\.168\.|169\.254\.|0\.|\[)/.test(url.hostname))
    return NextResponse.json({ error: "Dirección no válida." }, { status: 400 });

  const response = await fetch(url, {
    headers: { "User-Agent": "Mozilla/5.0 (feed-planner)" },
    redirect: "follow",
  }).catch(() => null);
  const type = response?.headers.get("content-type") ?? "";
  if (!response?.ok || !type.startsWith("image/"))
    return NextResponse.json({ error: "Esa dirección no es una imagen." }, { status: 400 });
  const bytes = await response.arrayBuffer();
  if (bytes.byteLength > MAX)
    return NextResponse.json({ error: "La imagen pesa demasiado." }, { status: 400 });
  return new NextResponse(bytes, {
    headers: { "Content-Type": type, "Cache-Control": "private, no-store" },
  });
}
