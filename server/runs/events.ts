export interface StepRow {
  id: number;
  workerId: number;
  n: number;
  kind: "model" | "tool_call" | "tool_result" | "refusal" | "log";
  payload: unknown;
  screenshotPath: string | null;
  at: number;
}

export type RunEvent =
  | { type: "step"; workerId: number; step: StepRow }
  | { type: "worker"; workerId: number; label: string; status: string; error?: string }
  | { type: "run"; status: string; error?: string };

type Listener = (e: RunEvent) => void;

export class EventBus {
  private listeners = new Map<number, Set<Listener>>();

  subscribe(runId: number, fn: Listener): () => void {
    const set = this.listeners.get(runId) ?? new Set();
    set.add(fn);
    this.listeners.set(runId, set);
    return () => set.delete(fn);
  }

  publish(runId: number, e: RunEvent) {
    for (const fn of this.listeners.get(runId) ?? []) {
      try {
        fn(e);
      } catch {
        // a broken listener must not break the run
      }
    }
  }
}
