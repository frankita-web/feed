import type { Post, Project, Status } from "@/lib/types";

const DEFAULT: Record<Status, string> = {
  pendiente: "#e5003e",
  listo: "#3d7a5c",
  publicado: "#1d1818",
};

/** Color de cada estado, tomado de la paleta del cliente. */
export function statusColor(status: Post["status"], project: Project) {
  return project.statusColors?.[status] ?? DEFAULT[status];
}

/**
 * Puntito de estado. No depende solo del color (en algunas paletas pendiente y publicado son
 * casi iguales): pendiente es un anillo vacío, listo va relleno y publicado relleno con ✓.
 */
export function StatusDot({
  status,
  project,
  className = "h-2 w-2",
}: {
  status: Status;
  project: Project;
  className?: string;
}) {
  const color = statusColor(status, project);
  if (status === "pendiente")
    return (
      <span
        className={`inline-block shrink-0 rounded-full ${className}`}
        style={{ boxShadow: `inset 0 0 0 1.5px ${color}` }}
      />
    );
  return (
    <span
      className={`relative inline-block shrink-0 rounded-full ring-1 ring-black/15 ${className}`}
      style={{ background: color }}
    >
      {status === "publicado" && (
        <svg viewBox="0 0 10 10" className="absolute inset-0 h-full w-full" aria-hidden>
          <path
            d="M2.6 5.2 4.3 6.8 7.4 3.4"
            fill="none"
            stroke={luminance(color) > 0.6 ? "#161616" : "#fff"}
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      )}
    </span>
  );
}

const luminance = (hex: string) => {
  const n = parseInt(hex.replace("#", "").padEnd(6, "0").slice(0, 6), 16);
  return (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
};
