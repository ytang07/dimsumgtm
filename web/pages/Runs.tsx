import type { Run } from "../api";
import { PageHead } from "../components/common";
import { useApi } from "../hooks";
import { RunTable } from "./Dashboard";

export function Runs() {
  const runs = useApi<Run[]>("/api/runs");
  return (
    <>
      <PageHead title="Runs">Every collection and report, with each step the agent took.</PageHead>
      <RunTable runs={runs.data ?? []} />
    </>
  );
}
