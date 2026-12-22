"use client";

import Link from "next/link";
import { useState } from "react";
import { useBank } from "@/lib/bank";
import { useStore } from "@/lib/store";
import { AnalysisView } from "./AnalysisView";
import { CalendarView } from "./CalendarView";
import { DrinksView } from "./DrinksView";
import { FeedView } from "./FeedView";
import { GuionesView } from "./GuionesView";
import { IdeasView } from "./IdeasView";
import { MenuView } from "./MenuView";
import { ShootsView } from "./ShootsView";
import { ProjectDialog } from "./ProjectDialog";
import { Sidebar, TAB_ICON, TAB_LABEL, tabsFor, type Tab } from "./Sidebar";
import { UndoButtons } from "./UndoButtons";

// Carpeta de fotos de cada cliente (va en el código para no depender del almacenamiento).
const PHOTOS: Record<string, { name: string; url: string }[]> = {
  crissis: [
    {
      name: "Dropbox",
      url: "https://www.dropbox.com/scl/fo/2z2asqyp6f47wu386hjmm/AGIQ183BPZcc8a-WoFx9Jls?rlkey=f1mela2ncv6g8q2etn0dljbod&e=1&st=erati8q4&dl=0",
    },
  ],
  issi: [
    {
      name: "Dropbox",
      url: "https://www.dropbox.com/scl/fo/26si3z0exwmw79tn57ux1/AKqMdwfHgGLfpWBciHTkWrE?rlkey=pgy3f82b27zh5teq0hn4fzsis&st=29gmq9l0&dl=0",
    },
    { name: "Pixieset", url: "https://josemiguelramirez.pixieset.com/issi/20242025/" },
  ],
};

export type { Tab };

export function ProjectPage({ slug, tab }: { slug: string; tab: Tab }) {
  const store = useStore();
  const [settings, setSettings] = useState(false);
  const bank = useBank(store?.bank);

  if (!store) return <div className="flex-1" />;

  const project = store.projects.find((p) => p.slug === slug);
  if (!project)
    return (
      <main className="flex flex-1 flex-col items-center justify-center gap-4 p-8 text-center">
        <p>este proyecto no existe</p>
        <Link href="/" className="text-xs underline">
          volver a mis proyectos
        </Link>
      </main>
    );

  // Sección que este proyecto no tiene (p. ej. Drinks en Issi): vuelve al calendario.
  if (!tabsFor(project).includes(tab)) tab = "calendario";
  const posts = store.posts.filter((p) => p.project === slug);

  return (
    <div className="flex flex-1 flex-col md:flex-row">
      <Sidebar
        projects={store.projects}
        project={project}
        posts={posts}
        tab={tab}
        onSettings={() => setSettings(true)}
      />

      <main className="min-w-0 flex-1">
        <header className="mx-auto flex max-w-7xl flex-wrap items-center gap-2.5 px-4 pt-7 text-[clamp(20px,2.2vw,26px)] tracking-[-0.03em] sm:px-8">
          <h1 className="text-graphite">{project.name}</h1>
          <span className="text-graphite/50">/</span>
          <span className="flex items-center gap-2 font-semibold [&_svg]:h-[1em] [&_svg]:w-[1em]">
            {TAB_ICON[tab]}
            {TAB_LABEL[tab]}
          </span>
          <span className="ml-auto flex items-center gap-4">
            <UndoButtons />
            {project.instagram && (
              <a
                href={`https://www.instagram.com/${project.instagram}/`}
                target="_blank"
                rel="noreferrer"
                className="text-[13px] tracking-normal text-graphite hover:text-ink"
              >
                @{project.instagram} ↗
              </a>
            )}
            {PHOTOS[project.slug]?.map((link) => (
              <a
                key={link.url}
                href={link.url}
                target="_blank"
                rel="noreferrer"
                className="text-[13px] tracking-normal text-graphite hover:text-ink"
              >
                Fotos en {link.name} ↗
              </a>
            ))}
          </span>
        </header>

        {tab === "calendario" ? (
          <CalendarView project={project} posts={posts} notes={store.notes} />
        ) : tab === "feed" ? (
          <FeedView project={project} posts={posts} shoots={store.shoots} bank={bank.items} />
        ) : tab === "guiones" ? (
          <GuionesView project={project} posts={posts} scripts={store.scripts ?? []} />
        ) : tab === "ideas" ? (
          <IdeasView project={project} ideas={store.ideas ?? []} shoots={store.shoots ?? []} />
        ) : tab === "entregables" ? (
          <ShootsView
            project={project}
            posts={posts}
            shoots={store.shoots ?? []}
            ideas={store.ideas ?? []}
            scripts={store.scripts ?? []}
          />
        ) : tab === "analisis" ? (
          <AnalysisView project={project} posts={posts} />
        ) : tab === "menu" ? (
          <MenuView project={project} />
        ) : (
          <DrinksView project={project} posts={posts} />
        )}
      </main>

      {settings && <ProjectDialog project={project} onClose={() => setSettings(false)} />}
    </div>
  );
}
