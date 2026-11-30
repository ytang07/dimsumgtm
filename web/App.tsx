import { useHashRoute } from "./hooks";
import { Connectors } from "./pages/Connectors";
import { Dashboard } from "./pages/Dashboard";
import { DraftEditor } from "./pages/DraftEditor";
import { Publish } from "./pages/Publish";
import { Library } from "./pages/Library";
import { Models } from "./pages/Models";
import { ReportView } from "./pages/ReportView";
import { Reports } from "./pages/Reports";
import { Runs } from "./pages/Runs";
import { RunView } from "./pages/RunView";
import { Settings } from "./pages/Settings";
import { Studio } from "./pages/Studio";
import { StudioProject } from "./pages/StudioProject";
import { StyleGuide } from "./pages/StyleGuide";
import { Topics } from "./pages/Topics";

const NAV = [
  ["dashboard", "Dashboard"],
  ["runs", "Runs"],
  ["reports", "Reports"],
  ["publish", "Publish"],
  ["library", "Library"],
  ["studio", "Studio"],
  ["style", "Style guide"],
  ["topics", "Topics"],
  ["connectors", "Connectors"],
  ["models", "Models"],
  ["settings", "Settings"],
] as const;

export function App() {
  const [page, id] = useHashRoute();
  let body;
  if (page === "runs" && id) body = <RunView id={Number(id)} />;
  else if (page === "runs") body = <Runs />;
  else if (page === "reports" && id) body = <ReportView id={Number(id)} />;
  else if (page === "reports") body = <Reports />;
  else if (page === "publish" && id === "new") body = <DraftEditor key="new" id={null} />;
  else if (page === "publish" && id) body = <DraftEditor key={id} id={Number(id)} />;
  else if (page === "publish") body = <Publish />;
  else if (page === "library") body = <Library />;
  else if (page === "studio" && id) body = <StudioProject key={id} id={Number(id)} />;
  else if (page === "studio") body = <Studio />;
  else if (page === "style") body = <StyleGuide />;
  else if (page === "topics") body = <Topics />;
  else if (page === "connectors") body = <Connectors />;
  else if (page === "models") body = <Models />;
  else if (page === "settings") body = <Settings />;
  else body = <Dashboard />;
  return (
    <div className="shell">
      <nav className="rail" aria-label="Main">
        <div className="brand">Agent Hub</div>
        {NAV.map(([key, label]) => (
          <a key={key} href={`#/${key}`} aria-current={page === key || (page === "" && key === "dashboard") ? "page" : undefined}>
            {label}
          </a>
        ))}
        <div className="spacer" />
        <div className="foot">Runs on this Mac only</div>
      </nav>
      <main>{body}</main>
    </div>
  );
}
