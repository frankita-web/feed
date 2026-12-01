import { NextResponse, connection, type NextRequest } from "next/server";

// «Buscar la obra»: imágenes de Wikimedia Commons (obras antiguas o libres de derechos) a partir
// del texto del copy, por ejemplo «Henri Matisse, The Red Room, 1908».

type Page = {
  title: string;
  imageinfo?: { thumburl?: string; mime?: string }[];
};

export async function GET(request: NextRequest) {
  await connection();
  const q = request.nextUrl.searchParams.get("q")?.trim().slice(0, 200);
  if (!q) return NextResponse.json({ results: [] });
  const url = new URL("https://commons.wikimedia.org/w/api.php");
  url.search = new URLSearchParams({
    action: "query",
    generator: "search",
    gsrsearch: `${q} filetype:bitmap`,
    gsrnamespace: "6",
    gsrlimit: "12",
    prop: "imageinfo",
    iiprop: "url|mime",
    iiurlwidth: "1080",
    format: "json",
  }).toString();
  const response = await fetch(url, { headers: { "User-Agent": "feed-planner/1.0" } });
  if (!response.ok) return NextResponse.json({ error: "No se pudo buscar." }, { status: 502 });
  const data = (await response.json()) as { query?: { pages?: Record<string, Page & { index: number }> } };
  const results = Object.values(data.query?.pages ?? {})
    .sort((a, b) => a.index - b.index)
    .flatMap((page) => {
      const info = page.imageinfo?.[0];
      if (!info?.thumburl || !/^image\/(jpeg|png|webp)$/.test(info.mime ?? "")) return [];
      return [{ title: page.title.replace(/^File:/, "").replace(/\.[^.]+$/, ""), url: info.thumburl }];
    });
  return NextResponse.json({ results });
}
