import { generateText, Output } from "ai";
import { NextResponse } from "next/server";
import { z } from "zod";
import { FREE_MODELS } from "@/lib/free-ai";

// «Reponer fotos»: la IA mira cada foto y sugiere a qué post va, según su título y copy.
// Franca confirma antes de que se guarde.

export type MatchRequest = {
  photos: { id: string; name: string; image: string }[];
  posts: { id: string; title: string; detail: string; caption: string }[];
};

const schema = z.object({
  pairs: z.array(
    z.object({
      photo: z.string().describe("id de la foto, tal cual"),
      post: z.string().describe("id del post, tal cual"),
    }),
  ),
});

const SYSTEM = `Te pasan fotos de un restaurante y una lista de posts de Instagram que perdieron su foto.
Cada post tiene título, fecha y el comienzo de su copy, que describen lo que mostraba la foto.
Di qué foto va en cada post. Solo empareja cuando la foto calza claramente con el título o el copy
(por ejemplo, un espresso martini con «Espresso Martini»). Cada foto y cada post, una sola vez.
Si no estás segura, deja esa foto fuera.`;

export async function POST(request: Request) {
  const body = (await request.json()) as MatchRequest;
  if (!body.photos?.length || body.photos.length > 12 || !body.posts?.length)
    return NextResponse.json({ error: "Entre 1 y 12 fotos." }, { status: 400 });

  const list = body.posts
    .map((p) => `Post id=${p.id} · «${p.title}» · ${p.detail}${p.caption ? ` · copy: ${p.caption}` : ""}`)
    .join("\n");
  const errors: string[] = [];
  for (const { id: model, vision } of FREE_MODELS) {
    if (!vision) continue;
    try {
      const { output } = await generateText({
        model,
        system: SYSTEM,
        output: Output.object({ schema }),
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: `Posts sin foto:\n${list}` },
              ...body.photos.flatMap((photo) => [
                { type: "text" as const, text: `Foto id=${photo.id} · archivo "${photo.name}"` },
                { type: "file" as const, mediaType: "image/jpeg", data: photo.image },
              ]),
            ],
          },
        ],
      });
      const photos = new Set(body.photos.map((p) => p.id));
      const posts = new Set(body.posts.map((p) => p.id));
      const seen = new Set<string>();
      const pairs = (output?.pairs ?? []).filter((pair) => {
        if (!photos.has(pair.photo) || !posts.has(pair.post)) return false;
        if (seen.has(pair.photo) || seen.has(pair.post)) return false;
        seen.add(pair.photo).add(pair.post);
        return true;
      });
      return NextResponse.json({ pairs, model });
    } catch (error) {
      console.error(model, error);
      errors.push(`${model}: ${String(error).slice(0, 200)}`);
    }
  }
  const error = errors.join(" | ");
  return NextResponse.json(
    {
      error: /credit card|Free tier/.test(error)
        ? "La IA todavía no está activada en Vercel (AI Gateway)."
        : "La IA no pudo sugerir. Arrastra las fotos a mano.",
      detail: error.slice(0, 900),
    },
    { status: 502 },
  );
}
