import type { ProjectState } from "../../api";

// The pipeline's order: diagrams are planned before the carousel (it carries one), and the posts, videos and infographic come after it.
const STAGES = ["Reading", "Angles", "Script", "Planning diagrams", "Carousel", "Posts and videos", "Review"] as const;
// Where each state sits on the tracker, and whether it's the studio working or waiting on you.
const AT: Record<Exclude<ProjectState, "failed">, { i: number; working: boolean }> = {
  reading: { i: 0, working: true },
  angles: { i: 1, working: false },
  scripting: { i: 2, working: true },
  script: { i: 2, working: false },
  deriving: { i: 3, working: true },
  rendering: { i: 4, working: true },
  carousel: { i: 4, working: false },
  producing: { i: 5, working: true },
  review: { i: 6, working: false },
  done: { i: 7, working: false },
};

export function StageTracker({ state, failedFrom }: { state: ProjectState; failedFrom: ProjectState | null }) {
  const failed = state === "failed";
  const at = AT[failed ? ((failedFrom ?? "reading") as keyof typeof AT) : state] ?? AT.reading;
  return (
    <ol className="stages" aria-label="Progress">
      {STAGES.map((name, i) => {
        const kind = i < at.i ? "done" : i > at.i ? "todo" : failed ? "failed" : at.working ? "working" : "waiting";
        const note = { done: "done", todo: "not started", failed: "failed", working: "working", waiting: "waiting for you" }[kind];
        return (
          <li key={name} className={kind} aria-current={i === at.i ? "step" : undefined}>
            <span className="marker" aria-hidden="true">{kind === "done" ? "✓" : kind === "failed" ? "!" : i + 1}</span>
            <span>{name}</span>
            <span className="visually-hidden">({note})</span>
          </li>
        );
      })}
    </ol>
  );
}
