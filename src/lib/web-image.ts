"use client";

// Imágenes que vienen de internet (Buscar la obra, o arrastradas desde Google u otra página).

/** Dirección de la imagen dentro de lo que se arrastró desde otra página, si hay. */
export function droppedImageUrl(data: DataTransfer) {
  const html = data.getData("text/html");
  const fromHtml = /<img[^>]+src=["']([^"']+)["']/i.exec(html)?.[1]?.replace(/&amp;/g, "&");
  const uri =
    data
      .getData("text/uri-list")
      .split("\n")
      .find((line) => line && !line.startsWith("#")) || data.getData("text/plain");
  for (const candidate of [fromHtml, uri]) {
    if (!candidate) continue;
    if (candidate.startsWith("data:image/")) return candidate;
    try {
      const url = new URL(candidate.trim());
      // Los resultados de Google Imágenes traen la imagen original en ?imgurl=
      const original = url.searchParams.get("imgurl");
      if (original) return original;
      if (url.protocol === "https:" || url.protocol === "http:") return url.toString();
    } catch {
      // no era una dirección
    }
  }
  return null;
}

/** Trae la imagen (pasando por la página, para que no la bloquee el otro sitio). */
export async function fetchWebImage(url: string, name = "obra") {
  const response = url.startsWith("data:")
    ? await fetch(url)
    : await fetch(`/api/obra/imagen?url=${encodeURIComponent(url)}`);
  if (!response.ok) {
    const answer = (await response.json().catch(() => null)) as { error?: string } | null;
    throw new Error(answer?.error ?? "No se pudo traer la imagen.");
  }
  const blob = await response.blob();
  if (!blob.type.startsWith("image/")) throw new Error("Eso no es una imagen.");
  return new File([blob], `${name}.${blob.type.split("/")[1] ?? "jpg"}`, { type: blob.type });
}
