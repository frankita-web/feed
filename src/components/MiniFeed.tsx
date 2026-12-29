"use client";

import { reportMissing, useImageUrl } from "@/lib/images";
import { useDisplayUrl } from "@/lib/thumbs";
import type { Post, Project } from "@/lib/types";
import { frameOf } from "@/lib/frames";
import { FramedImage, feedPosts } from "./FeedTile";
import { Logo } from "./Logo";

/**
 * El feed chiquito al lado del calendario: se ve cómo va quedando la grilla mientras se
 * planifica el mes. Al pasar el mouse por un post se marca también en el calendario.
 */
export function MiniFeed({
  project,
  posts,
  hovered,
  onHover,
  onEdit,
}: {
  project: Project;
  posts: Post[];
  hovered: string | null;
  onHover: (id: string | null) => void;
  onEdit: (post: Post) => void;
}) {
  const feed = feedPosts(posts, project.slug);
  const handle = project.instagram.replace(/^@?/, "") || project.slug;

  return (
    <section className="silver overflow-hidden rounded-[24px]">
      <div className="flex items-center gap-3 px-4 pt-4 pb-3">
        <Logo project={project} className="h-10 w-10 shrink-0" />
        <div className="min-w-0">
          <p className="truncate text-[14px] font-semibold tracking-[-0.02em]">{handle}</p>
          <p className="text-[12px] text-graphite">{feed.length} publicaciones</p>
        </div>
      </div>
      {feed.length ? (
        <div className="grid max-h-[70vh] grid-cols-3 gap-px overflow-y-auto">
          {feed.map((post) => (
            <MiniTile
              key={post.id}
              post={post}
              active={hovered === post.id}
              onHover={onHover}
              onClick={() => onEdit(post)}
            />
          ))}
        </div>
      ) : (
        <p className="px-4 pb-4 text-[12px] text-graphite">Todavía no hay posts en el feed.</p>
      )}
    </section>
  );
}

function MiniTile({
  post,
  active,
  onHover,
  onClick,
}: {
  post: Post;
  active: boolean;
  onHover: (id: string | null) => void;
  onClick: () => void;
}) {
  const url = useDisplayUrl(useImageUrl(post.image), post.image);
  const pending = post.status !== "publicado";

  return (
    <button
      onClick={onClick}
      onMouseEnter={() => onHover(post.id)}
      onMouseLeave={() => onHover(null)}
      title={post.title}
      className={`relative aspect-[3/4] overflow-hidden bg-[#dedede] text-left transition ${
        active ? "z-10 outline outline-2 outline-ink" : ""
      }`}
    >
      {url && frameOf(post.frame) ? (
        // Con el marco elegido, igual que en la pestaña Feed.
        <div className={`absolute inset-0 ${pending ? "opacity-80" : ""}`}>
          <FramedImage
            src={url}
            alt=""
            frame={frameOf(post.frame)!}
            onError={() => reportMissing(url)}
          />
        </div>
      ) : url ? (
        // eslint-disable-next-line @next/next/no-img-element -- blob: URL local
        <img
          src={url}
          alt=""
          onError={() => reportMissing(url)}
          className={`h-full w-full object-cover ${pending ? "opacity-80" : ""}`}
        />
      ) : (
        <span className="absolute inset-0 flex items-center justify-center p-1.5 text-center text-[10px] leading-tight text-graphite">
          {post.title}
        </span>
      )}
      {pending && (
        <span className="absolute top-1 right-1 h-1.5 w-1.5 rounded-full bg-white shadow-[0_0_0_1px_rgba(0,0,0,0.25)]" />
      )}
    </button>
  );
}
