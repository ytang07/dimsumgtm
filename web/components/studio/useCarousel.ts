import { useEffect, useState } from "react";
import { api, type ProjectDetail } from "../../api";

export type CarouselEntry = { kind: "slide"; n: number; outputId: number; createdAt: number } | { kind: "diagram"; diagram: number; step: number; outputId: number; createdAt: number };

// The main carousel at one size, in posting order: the script's slides with the strongest diagram's build-up in its place.
export function useCarousel(project: ProjectDetail, preset: string): CarouselEntry[] | null {
  const [entries, setEntries] = useState<CarouselEntry[] | null>(null);
  // Refetch whenever any of the carousel's files changes.
  const version = project.outputs.filter((o) => (o.kind === "png" || o.kind === "diagram-slide") && o.preset === preset).map((o) => `${o.id}:${o.createdAt}`).join(",");
  useEffect(() => {
    let live = true;
    api.get<CarouselEntry[]>(`/api/studio/projects/${project.id}/carousel/${preset}`).then((e) => live && setEntries(e), () => live && setEntries([]));
    return () => {
      live = false;
    };
  }, [project.id, preset, version]);
  return entries;
}
